import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common'
import { Prisma, StocktakeStatus, StockVarianceReason } from '@prisma/client'

import { LedgerPostingService } from '@/shared/service/ledger-posting.service'
import { PrismaService } from '@/shared/service/prisma.service'
import {
  buildAdjustmentLines,
  buildWasteLines,
  computeVarianceLine,
  roundQty,
  wasteValue,
} from '@/shared/service/stocktake-ledger'
import {
  CloseStocktakeType,
  ListStocktakeQueryType,
  ListWasteQueryType,
  OpenStocktakeType,
  parseDateRange,
  RecordCountsType,
  RecordWasteType,
  WasteReportQueryType,
} from '@/routes/stocktake/stocktake.model'

type Tx = Prisma.TransactionClient

/** dòng nguyên liệu đã khoá bằng `SELECT ... FOR UPDATE` */
type LockedIngredient = { id: number; stock: number; unitCost: Prisma.Decimal }

const DEFAULT_LIMIT = 20

/**
 * Kiểm kê kho & hao hụt (ticket #06, F3).
 *
 * Ba quyết định ở đây:
 *
 * 1. **Cho bán tiếp trong lúc kiểm kê.** `Ingredient.stock` là tồn lý thuyết (trừ theo công thức khi
 *    bán), nên khoá nó là khoá luôn việc bán hàng giữa ca. Bù lại, chênh lệch được đo tại **lúc
 *    chốt**: `bookQtyAtOpen` chỉ để đối chiếu, còn `bookQtyAtClose` đọc trong transaction chốt, đã
 *    trừ hết phần bán trong lúc kiểm kê. Nếu lấy mốc mở phiên thì mọi món bán được trong lúc đếm đều
 *    thành "mất trộm".
 * 2. **Khoá dòng trước khi đọc rồi ghi đè.** Chốt phiên là `SELECT ... FOR UPDATE` từng nguyên liệu
 *    trong cùng transaction với bút toán; một lượt bán chen giữa hoặc chờ, hoặc bị tính vào lần sau,
 *    chứ không bị ghi đè mất.
 * 3. **Điều chỉnh không sửa `unitCost`.** Bút toán định giá theo giá vốn tại lúc chốt và đi qua
 *    `INVENTORY_SHRINKAGE` / `INVENTORY`, không phải `COGS` — nên COGS của kỳ không nhảy vì kiểm kê.
 */
@Injectable()
export class StocktakeRepo {
  constructor(
    private readonly prismaService: PrismaService,
    private readonly ledgerPostingService: LedgerPostingService,
  ) {}

  private buildCode(branchId: number): string {
    // tới mili giây: mã theo giây làm hai phiên mở liền nhau (mở rồi huỷ rồi mở lại) đụng unique
    const stamp = new Date()
      .toISOString()
      .replace(/[-:T.Z]/g, '')
      .slice(0, 17)
    return `KK-${branchId}-${stamp}`
  }

  private async lockIngredients(tx: Tx, ids: number[]): Promise<Map<number, LockedIngredient>> {
    if (ids.length === 0) return new Map()
    const rows = await tx.$queryRaw<LockedIngredient[]>`
      SELECT "id", "stock", "unitCost"
      FROM "Ingredient"
      WHERE "id" IN (${Prisma.join(ids)})
      ORDER BY "id"
      FOR UPDATE
    `
    return new Map(rows.map((row) => [row.id, row]))
  }

  async findById(id: number, branchId?: number, client?: Tx) {
    const session = await (client ?? this.prismaService).stocktakeSession.findFirst({
      where: { id, ...(branchId === undefined ? {} : { branchId }) },
      include: {
        lines: {
          include: { ingredient: { select: { id: true, name: true, unitId: true } } },
          orderBy: { id: 'asc' },
        },
      },
    })
    if (!session) throw new NotFoundException('Error.StocktakeNotFound')
    return session
  }

  /** Mở phiên: chụp tồn sổ của mọi nguyên liệu đang dùng (hoặc một phần danh mục) */
  async open(input: { branchId: number; createdById: number; body: OpenStocktakeType }) {
    return await this.prismaService.$transaction(async (tx) => {
      const alreadyOpen = await tx.stocktakeSession.findFirst({
        where: { branchId: input.branchId, status: StocktakeStatus.OPEN },
        select: { id: true, code: true },
      })
      if (alreadyOpen) {
        throw new ConflictException({
          message: 'Error.StocktakeAlreadyOpen',
          sessionId: alreadyOpen.id,
          code: alreadyOpen.code,
        })
      }

      const ingredients = await (input.body.ingredientIds?.length
        ? tx.ingredient.findMany({
            where: { deletedAt: null, id: { in: input.body.ingredientIds } },
            select: { id: true, stock: true },
            orderBy: { id: 'asc' },
          })
        : tx.ingredient.findMany({
            where: { deletedAt: null, isActive: true },
            select: { id: true, stock: true },
            orderBy: { id: 'asc' },
          }))
      if (ingredients.length === 0) throw new UnprocessableEntityException('Error.StocktakeNoIngredients')

      const session = await tx.stocktakeSession.create({
        data: {
          code: this.buildCode(input.branchId),
          branchId: input.branchId,
          createdById: input.createdById,
          note: input.body.note,
          lines: {
            createMany: {
              data: ingredients.map((ingredient) => ({
                ingredientId: ingredient.id,
                bookQtyAtOpen: ingredient.stock,
              })),
            },
          },
        },
        select: { id: true },
      })

      return await this.findById(session.id, input.branchId, tx)
    })
  }

  list(branchId: number | undefined, query: ListStocktakeQueryType) {
    const page = query.page ?? 1
    const limit = query.limit ?? DEFAULT_LIMIT
    const status = query.status === undefined ? undefined : (query.status as StocktakeStatus)
    const where: Prisma.StocktakeSessionWhereInput = {
      ...(branchId === undefined ? {} : { branchId }),
      ...(status === undefined ? {} : { status }),
    }

    return this.prismaService.$transaction(async (tx) => {
      const [rows, total] = await Promise.all([
        tx.stocktakeSession.findMany({
          where,
          orderBy: { id: 'desc' },
          skip: (page - 1) * limit,
          take: limit,
          include: { lines: { select: { countedQty: true, variance: true } } },
        }),
        tx.stocktakeSession.count({ where }),
      ])

      return {
        // đừng trả nguyên mảng dòng: danh sách chỉ cần biết đã đếm bao nhiêu, còn bao nhiêu dòng lệch
        data: rows.map(({ lines, ...session }) => ({
          ...session,
          lineCount: lines.length,
          countedLines: lines.filter((line) => line.countedQty !== null).length,
          variances: lines.filter((line) => (line.variance ?? 0) !== 0).length,
        })),
        total,
        page,
        limit,
      }
    })
  }

  /** Ghi số đếm thực tế cho từng dòng — gọi nhiều lần được, lần sau ghi đè lần trước */
  async recordCounts(id: number, body: RecordCountsType, branchId?: number) {
    return await this.prismaService.$transaction(async (tx) => {
      const session = await this.findById(id, branchId, tx)
      if (session.status !== StocktakeStatus.OPEN) throw new ConflictException('Error.StocktakeAlreadyClosed')

      const known = new Set(session.lines.map((line) => line.ingredientId))
      const unknown = body.lines.map((line) => line.ingredientId).filter((ingredientId) => !known.has(ingredientId))
      if (unknown.length > 0) {
        throw new UnprocessableEntityException({
          message: 'Error.StocktakeIngredientNotInSession',
          ingredientIds: unknown,
        })
      }

      for (const line of body.lines) {
        await tx.stocktakeLine.update({
          where: { sessionId_ingredientId: { sessionId: id, ingredientId: line.ingredientId } },
          data: {
            countedQty: roundQty(line.countedQty),
            reason: line.reason ?? null,
            note: line.note ?? null,
          },
        })
      }

      return await this.findById(id, branchId, tx)
    })
  }

  /**
   * Chốt phiên: đọc tồn sổ trong transaction đã khoá dòng, tính chênh lệch, đòi lý do cho mọi dòng
   * lệch, ghi bút toán điều chỉnh, rồi mới ghi đè tồn bằng số đếm.
   */
  async close(id: number, body: CloseStocktakeType, closedById: number, branchId?: number) {
    return await this.prismaService.$transaction(async (tx) => {
      const session = await this.findById(id, branchId, tx)
      if (session.status !== StocktakeStatus.OPEN) throw new ConflictException('Error.StocktakeAlreadyClosed')

      const uncounted = session.lines.filter((line) => line.countedQty === null).map((line) => line.ingredientId)
      if (uncounted.length > 0) {
        throw new UnprocessableEntityException({ message: 'Error.StocktakeLineNotCounted', ingredientIds: uncounted })
      }

      const locked = await this.lockIngredients(
        tx,
        session.lines.map((line) => line.ingredientId),
      )

      const computed = session.lines.map((line) => {
        const ingredient = locked.get(line.ingredientId)
        if (!ingredient) {
          throw new UnprocessableEntityException({
            message: 'Error.StocktakeIngredientMissing',
            ingredientId: line.ingredientId,
          })
        }
        return computeVarianceLine({
          ingredientId: line.ingredientId,
          countedQty: line.countedQty ?? 0,
          bookQtyAtClose: ingredient.stock,
          unitCost: ingredient.unitCost,
        })
      })

      const varianceByIngredient = new Map(computed.map((line) => [line.ingredientId, line.variance]))
      const withoutReason = session.lines
        .filter((line) => (varianceByIngredient.get(line.ingredientId) ?? 0) !== 0 && !line.reason)
        .map((line) => line.ingredientId)
      if (withoutReason.length > 0) {
        throw new UnprocessableEntityException({
          message: 'Error.StocktakeVarianceReasonRequired',
          ingredientIds: withoutReason,
        })
      }

      const ledgerLines = buildAdjustmentLines(computed)
      const closedAt = new Date()
      let ledgerEntryId: number | null = null
      if (ledgerLines.length > 0) {
        const posted = await this.ledgerPostingService.postEntry(
          {
            branchId: session.branchId,
            refType: 'STOCK_ADJUSTMENT',
            refId: session.id,
            idempotencyKey: `stocktake:${session.id}`,
            occurredAt: closedAt,
            memo: `Điều chỉnh kiểm kê ${session.code}`,
            lines: ledgerLines,
          },
          tx,
        )
        ledgerEntryId = posted.id
      }

      for (const line of computed) {
        await tx.ingredient.update({ where: { id: line.ingredientId }, data: { stock: line.countedQty } })
        await tx.stocktakeLine.update({
          where: { sessionId_ingredientId: { sessionId: session.id, ingredientId: line.ingredientId } },
          data: {
            bookQtyAtClose: line.bookQtyAtClose,
            variance: line.variance,
            unitCost: line.unitCost,
            adjustmentValue: line.value,
          },
        })
      }

      await tx.stocktakeSession.update({
        where: { id: session.id },
        data: {
          status: StocktakeStatus.CLOSED,
          closedAt,
          closedById,
          ledgerEntryId,
          note: body.note ?? session.note,
        },
      })

      return await this.findById(session.id, branchId, tx)
    })
  }

  /** Huỷ phiên: không ghi đè tồn, không sinh bút toán */
  async cancel(id: number, branchId?: number) {
    return await this.prismaService.$transaction(async (tx) => {
      const session = await this.findById(id, branchId, tx)
      if (session.status !== StocktakeStatus.OPEN) throw new ConflictException('Error.StocktakeAlreadyClosed')
      await tx.stocktakeSession.update({
        where: { id: session.id },
        data: { status: StocktakeStatus.CANCELLED, closedAt: new Date() },
      })
      return await this.findById(session.id, branchId, tx)
    })
  }

  /**
   * Ghi hao hụt/huỷ ngoài phiên: trừ kho và ghi bút toán ngay, trong một transaction có khoá dòng.
   *
   * Cho phép `stockAfter` âm: tồn sổ là lý thuyết, nên "đổ vỡ 2kg trong khi sổ còn 1.5kg" là chuyện
   * có thật; chặn lại là bắt người dùng khai man để phần mềm vui. Phiên kiểm kê sau sẽ đưa sổ về đúng.
   */
  async recordWaste(input: { branchId: number; createdById: number; body: RecordWasteType }) {
    return await this.prismaService.$transaction(async (tx) => {
      const locked = await this.lockIngredients(tx, [input.body.ingredientId])
      const ingredient = locked.get(input.body.ingredientId)
      if (!ingredient) throw new NotFoundException('Error.IngredientNotFound')

      const quantity = roundQty(input.body.quantity)
      const value = wasteValue(quantity, ingredient.unitCost)
      const stockAfter = roundQty(ingredient.stock - quantity)
      const occurredAt = input.body.occurredAt ?? new Date()

      const waste = await tx.stockWaste.create({
        data: {
          branchId: input.branchId,
          ingredientId: ingredient.id,
          quantity,
          reason: input.body.reason as StockVarianceReason,
          note: input.body.note,
          occurredAt,
          unitCost: ingredient.unitCost,
          value,
          stockAfter,
          createdById: input.createdById,
        },
        select: { id: true },
      })

      const ledgerLines = buildWasteLines(quantity, ingredient.unitCost)
      let ledgerEntryId: number | null = null
      if (ledgerLines.length > 0) {
        const posted = await this.ledgerPostingService.postEntry(
          {
            branchId: input.branchId,
            refType: 'STOCK_ADJUSTMENT',
            refId: waste.id,
            idempotencyKey: `stock-waste:${waste.id}`,
            occurredAt,
            memo: `Hao hụt ${input.body.reason} — nguyên liệu #${ingredient.id}`,
            lines: ledgerLines,
          },
          tx,
        )
        ledgerEntryId = posted.id
      }

      await tx.ingredient.update({ where: { id: ingredient.id }, data: { stock: stockAfter } })

      return await tx.stockWaste.update({
        where: { id: waste.id },
        data: { ledgerEntryId },
        include: { ingredient: { select: { id: true, name: true, unitId: true } } },
      })
    })
  }

  async listWaste(branchId: number | undefined, query: ListWasteQueryType) {
    const page = query.page ?? 1
    const limit = query.limit ?? DEFAULT_LIMIT
    const range = this.range(query.fromDate, query.toDate)
    const where: Prisma.StockWasteWhereInput = {
      ...(branchId === undefined ? {} : { branchId }),
      ...(query.ingredientId ? { ingredientId: query.ingredientId } : {}),
      occurredAt: { gte: range.start, lte: range.end },
    }

    const [rows, total] = await Promise.all([
      this.prismaService.stockWaste.findMany({
        where,
        orderBy: { id: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
        include: { ingredient: { select: { id: true, name: true, unitId: true } } },
      }),
      this.prismaService.stockWaste.count({ where }),
    ])

    return { data: rows, total, page, limit }
  }

  /**
   * Tỉ lệ hao hụt theo nguyên liệu và theo kỳ.
   *
   * Mẫu số: `lượng nhập trong kỳ + lượng hao hụt` — tức tỉ lệ trên dòng hàng đã đi qua kho trong kỳ.
   * Cố ý KHÔNG lấy tồn đầu kỳ làm mẫu số: hệ thống chưa có bảng phát sinh kho (mọi đường trừ kho là
   * ghi đè `Ingredient.stock`), nên không dựng lại được tồn đầu kỳ; đoán ra một con số ở đây là làm
   * sai báo cáo tài chính. Ghi rõ mẫu số trong response (`denominator`) để người đọc biết đang so với gì.
   */
  async wasteReport(branchId: number | undefined, query: WasteReportQueryType) {
    const range = this.range(query.fromDate, query.toDate)
    const ingredientFilter = query.ingredientId ? { ingredientId: query.ingredientId } : {}

    const wasteByIngredient = await this.prismaService.stockWaste.groupBy({
      by: ['ingredientId'],
      where: {
        ...(branchId === undefined ? {} : { branchId }),
        ...ingredientFilter,
        occurredAt: { gte: range.start, lte: range.end },
      },
      _sum: { quantity: true, value: true },
    })

    const receivedByIngredient = await this.prismaService.stockReceipt.groupBy({
      by: ['ingredientId'],
      where: { ...ingredientFilter, receivedAt: { gte: range.start, lte: range.end } },
      _sum: { quantity: true },
    })

    const ingredientIds = Array.from(
      new Set([...wasteByIngredient.map((row) => row.ingredientId), ...receivedByIngredient.map((row) => row.ingredientId)]),
    )
    const ingredients = await this.prismaService.ingredient.findMany({
      where: { id: { in: ingredientIds } },
      select: { id: true, name: true, unitId: true },
    })
    const ingredientById = new Map(ingredients.map((ingredient) => [ingredient.id, ingredient]))
    const receivedById = new Map(receivedByIngredient.map((row) => [row.ingredientId, row._sum.quantity ?? 0]))
    const wasteById = new Map(
      wasteByIngredient.map((row) => [row.ingredientId, { quantity: row._sum.quantity ?? 0, value: row._sum.value ?? new Prisma.Decimal(0) }]),
    )

    const rows = ingredientIds
      .map((ingredientId) => {
        const waste = wasteById.get(ingredientId) ?? { quantity: 0, value: new Prisma.Decimal(0) }
        const received = receivedById.get(ingredientId) ?? 0
        const denominator = roundQty(received + waste.quantity)
        const ingredient = ingredientById.get(ingredientId)
        return {
          ingredientId,
          name: ingredient?.name ?? `#${ingredientId}`,
          unitId: ingredient?.unitId ?? '',
          receivedQty: roundQty(received),
          wasteQty: roundQty(waste.quantity),
          wasteValue: waste.value.toDecimalPlaces(2).toNumber(),
          /** tỉ lệ trên dòng hàng đã qua kho: hao hụt / (nhập + hao hụt) */
          wasteRate: denominator > 0 ? Number((waste.quantity / denominator).toFixed(4)) : 0,
        }
      })
      .sort((left, right) => right.wasteValue - left.wasteValue)

    return {
      fromDate: range.start.toISOString(),
      toDate: range.end.toISOString(),
      denominator: 'waste / (received + waste) trong kỳ',
      data: rows,
      totals: {
        receivedQty: roundQty(rows.reduce((total, row) => total + row.receivedQty, 0)),
        wasteQty: roundQty(rows.reduce((total, row) => total + row.wasteQty, 0)),
        wasteValue: Number(rows.reduce((total, row) => total + row.wasteValue, 0).toFixed(2)),
      },
    }
  }

  private range(fromDate: string, toDate: string) {
    try {
      return parseDateRange(fromDate, toDate)
    } catch {
      throw new BadRequestException('Error.DateRangeInvalid')
    }
  }
}
