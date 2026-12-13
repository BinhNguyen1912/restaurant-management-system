import { Prisma } from '@prisma/client'
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common'

import { PrismaService } from '@/shared/service/prisma.service'
import { applyStockReceipt } from '@/shared/service/stock-receipt-posting'
import { LedgerPostingService } from '@/shared/service/ledger-posting.service'
import { resolveBranchId } from '@/shared/service/branch.resolver'
import {
  CreatePurchaseOrderType,
  QUANTITY_EPSILON,
  RECEIVABLE_STATUSES,
  ReceivePurchaseOrderType,
  PurchaseOrderQueryType,
  PurchaseOrderStatusType,
  UpdatePurchaseOrderType,
} from '@/routes/purchase-order/purchase-order.model'

type Tx = Prisma.TransactionClient

const DEFAULT_LIMIT = 20

/** làm tròn số lượng hiển thị: `Float` cộng dồn sinh 2.9999999996 */
const roundQty = (value: number) => Math.round(value * 1_000) / 1_000

/** làm tròn tiền về 2 số lẻ như `DECIMAL(14,2)` trong DB */
const toMoney = (value: number) => new Prisma.Decimal(Math.round(value * 100) / 100)

const ORDER_INCLUDE = {
  supplier: { select: { id: true, code: true, name: true } },
  createdBy: { select: { name: true } },
  lines: {
    include: {
      ingredient: { select: { id: true, name: true, unitId: true } },
      _count: { select: { receipts: true } },
    },
    orderBy: { id: 'asc' },
  },
} satisfies Prisma.PurchaseOrderInclude

type OrderRow = Prisma.PurchaseOrderGetPayload<{ include: typeof ORDER_INCLUDE }>

/**
 * Đơn mua hàng & nhận hàng một phần (ticket #08, F2 đợt 2).
 *
 * Ba quyết định ở đây, đều là chỗ dễ làm sai sổ kho:
 *
 * 1. **Khoá dòng đơn trước khi kiểm "còn bao nhiêu".** `SELECT … FOR UPDATE` trên `PurchaseOrder`
 *    trong transaction nhận hàng: hai người cùng bấm nhận cho một đơn thì một người chờ, người kia
 *    đọc số còn lại ĐÃ trừ — nếu không, cả hai cùng thấy "còn 5" và cùng nhận 5, tồn kho lên 10 trong
 *    khi đơn chỉ đặt 5.
 * 2. **Ghi phiếu nhập + cộng `receivedQty` + đổi trạng thái trong MỘT transaction.** Tách ra thì một
 *    lỗi giữa chừng để lại đơn nói "đã nhận 2" mà kho không có hàng (hoặc ngược lại: hàng trong kho
 *    mà đơn vẫn đòi đủ).
 * 3. **Không cho nhận thừa, không cho nhận đơn nháp/đã đóng.** Nhận thừa là mua thêm ngoài thoả
 *    thuận — phải lập đơn khác, không phải nhét vào đơn cũ.
 */
@Injectable()
export class PurchaseOrderRepo {
  constructor(
    private readonly prismaService: PrismaService,
    private readonly ledgerPosting: LedgerPostingService,
  ) {}

  // ---------------------------------------------------------------- tiện ích

  private async lockOrder(tx: Tx, id: number) {
    const rows = await tx.$queryRaw<{ id: number; status: PurchaseOrderStatusType }[]>`
      SELECT "id", "status" FROM "PurchaseOrder" WHERE "id" = ${id} FOR UPDATE
    `
    if (rows.length === 0) throw new NotFoundException('Error.PurchaseOrderNotFound')
    return rows[0]
  }

  /**
   * Giá trị ĐÃ NHẬN của từng đơn = Σ(quantity × unitCost) của các phiếu nhập.
   *
   * Đọc từ PHIẾU NHẬP chứ không lưu sẵn trên đơn: phiếu nhập là bản ghi gốc của kho, lưu thêm một con
   * số tiền nữa trên đơn là có hai nguồn sự thật cho cùng một khoản, và chúng sẽ lệch nhau.
   */
  private async receivedSums(orderIds: number[], client?: Tx): Promise<Map<number, number>> {
    if (orderIds.length === 0) return new Map()
    const session = client ?? this.prismaService
    const rows = await session.$queryRaw<{ orderId: number; total: Prisma.Decimal | null }[]>`
      SELECT l."purchaseOrderId" AS "orderId", SUM(sr."quantity" * sr."unitCost") AS total
      FROM "StockReceipt" sr
      JOIN "PurchaseOrderLine" l ON l."id" = sr."purchaseOrderLineId"
      WHERE l."purchaseOrderId" IN (${Prisma.join(orderIds)})
      GROUP BY l."purchaseOrderId"
    `
    return new Map(rows.map((row) => [Number(row.orderId), Number(row.total ?? 0)]))
  }

  private mapOrder(row: OrderRow, receivedAmount: number) {
    return {
      id: row.id,
      code: row.code,
      supplierId: row.supplierId,
      supplierCode: row.supplier.code,
      supplierName: row.supplier.name,
      status: row.status as PurchaseOrderStatusType,
      expectedAt: row.expectedAt,
      note: row.note,
      totalAmount: row.totalAmount,
      receivedAmount: toMoney(receivedAmount),
      closedReason: row.closedReason,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      createdByName: row.createdBy?.name ?? null,
      lines: row.lines.map((line) => ({
        id: line.id,
        ingredientId: line.ingredientId,
        ingredientName: line.ingredient.name,
        unitId: line.ingredient.unitId,
        orderedQty: roundQty(line.orderedQty),
        receivedQty: roundQty(line.receivedQty),
        remainingQty: roundQty(Math.max(0, line.orderedQty - line.receivedQty)),
        unitCost: line.unitCost,
        note: line.note,
        receiptCount: line._count.receipts,
      })),
    }
  }

  private async assertIngredients(tx: Tx, ingredientIds: number[]) {
    const ids = [...new Set(ingredientIds)]
    const found = await tx.ingredient.findMany({
      where: { id: { in: ids }, deletedAt: null },
      select: { id: true },
    })
    if (found.length !== ids.length) {
      const missing = ids.filter((id) => !found.some((row) => row.id === id))
      throw new BadRequestException(`Nguyên liệu #${missing.join(', #')} không có trong danh mục`)
    }
  }

  private async assertSupplier(tx: Tx, supplierId: number) {
    const supplier = await tx.supplier.findUnique({
      where: { id: supplierId },
      select: { id: true, name: true, isActive: true },
    })
    if (!supplier) throw new BadRequestException(`Nhà cung cấp #${supplierId} không có trong danh mục`)
    if (!supplier.isActive) {
      throw new BadRequestException(
        `Nhà cung cấp "${supplier.name}" đã tắt hoạt động: bật lại trước khi đặt hàng với họ.`,
      )
    }
    return supplier
  }

  private buildLines(lines: CreatePurchaseOrderType['lines']) {
    return lines.map((line) => ({
      ingredientId: line.ingredientId,
      orderedQty: line.orderedQty,
      unitCost: toMoney(line.unitCost ?? 0),
      note: line.note ?? null,
    }))
  }

  private totalOf(lines: { orderedQty: number; unitCost?: number | Prisma.Decimal }[]) {
    const total = lines.reduce((sum, line) => sum + line.orderedQty * Number(line.unitCost ?? 0), 0)
    return toMoney(total)
  }

  // ------------------------------------------------------------------ đọc

  async list(query: PurchaseOrderQueryType) {
    const page = query.page ?? 1
    const limit = query.limit ?? DEFAULT_LIMIT
    const where: Prisma.PurchaseOrderWhereInput = {
      ...(query.status ? { status: query.status } : {}),
      ...(query.supplierId ? { supplierId: query.supplierId } : {}),
      ...(query.search
        ? {
            OR: [
              { code: { contains: query.search, mode: 'insensitive' as const } },
              { supplier: { name: { contains: query.search, mode: 'insensitive' as const } } },
              { supplier: { code: { contains: query.search, mode: 'insensitive' as const } } },
            ],
          }
        : {}),
    }

    const [rows, total] = await Promise.all([
      this.prismaService.purchaseOrder.findMany({
        where,
        include: ORDER_INCLUDE,
        orderBy: { id: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prismaService.purchaseOrder.count({ where }),
    ])

    const sums = await this.receivedSums(rows.map((row) => row.id))
    return {
      data: rows.map((row) => this.mapOrder(row, sums.get(row.id) ?? 0)),
      total,
      page,
      limit,
    }
  }

  async findById(id: number, client?: Tx) {
    const session = client ?? this.prismaService
    const row = await session.purchaseOrder.findUnique({ where: { id }, include: ORDER_INCLUDE })
    if (!row) throw new NotFoundException('Error.PurchaseOrderNotFound')

    const receipts = await session.stockReceipt.findMany({
      where: { purchaseOrderLine: { purchaseOrderId: id } },
      orderBy: { receivedAt: 'desc' },
      include: {
        ingredient: { select: { id: true, name: true } },
        createdBy: { select: { name: true } },
      },
    })
    const sums = await this.receivedSums([id], client)

    return {
      ...this.mapOrder(row, sums.get(id) ?? 0),
      receipts: receipts.map((receipt) => ({
        id: receipt.id,
        lineId: receipt.purchaseOrderLineId,
        ingredientId: receipt.ingredientId,
        ingredientName: receipt.ingredient.name,
        quantity: receipt.quantity,
        unitCost: receipt.unitCost,
        stockAfter: receipt.stockAfter,
        note: receipt.note,
        receivedAt: receipt.receivedAt,
        createdByName: receipt.createdBy?.name ?? null,
      })),
    }
  }

  // ------------------------------------------------------------------ ghi

  async create(body: CreatePurchaseOrderType, createdById: number) {
    return await this.prismaService.$transaction(async (tx) => {
      await this.assertSupplier(tx, body.supplierId)
      await this.assertIngredients(
        tx,
        body.lines.map((line) => line.ingredientId),
      )

      /** mã lấy theo số lớn nhất + 1, không theo giờ: mã đơn dùng để đọc qua điện thoại với NCC */
      const last = await tx.purchaseOrder.findFirst({
        where: { code: { startsWith: 'DH-' } },
        orderBy: { code: 'desc' },
        select: { code: true },
      })
      const lastNumber = Number(last?.code.slice(3) ?? 0)
      const code = `DH-${String(Number.isFinite(lastNumber) ? lastNumber + 1 : 1).padStart(6, '0')}`

      const created = await tx.purchaseOrder.create({
        data: {
          code,
          supplierId: body.supplierId,
          status: body.status ?? 'DRAFT',
          expectedAt: body.expectedAt ?? null,
          note: body.note ?? null,
          totalAmount: this.totalOf(body.lines),
          createdById,
          lines: { create: this.buildLines(body.lines) },
        },
        include: ORDER_INCLUDE,
      })

      /** trả về NGUYÊN hình dạng chi tiết (có `receipts: []`) — mọi endpoint trả cùng một shape */
      return this.findById(created.id, tx)
    })
  }

  async update(id: number, body: UpdatePurchaseOrderType) {
    return await this.prismaService.$transaction(async (tx) => {
      const locked = await this.lockOrder(tx, id)
      /**
       * Chỉ đơn NHÁP mới sửa được. Đơn đã gửi nhà cung cấp thì họ đang chuẩn bị theo con số đó; sửa
       * ngầm phía mình là để hai bên nói hai chuyện khác nhau.
       */
      if (locked.status !== 'DRAFT') {
        throw new BadRequestException({
          message: 'Error.PurchaseOrderNotDraft',
          status: locked.status,
        })
      }

      if (body.supplierId) await this.assertSupplier(tx, body.supplierId)
      if (body.lines) {
        await this.assertIngredients(
          tx,
          body.lines.map((line) => line.ingredientId),
        )
        await tx.purchaseOrderLine.deleteMany({ where: { purchaseOrderId: id } })
        await tx.purchaseOrderLine.createMany({
          data: this.buildLines(body.lines).map((line) => ({ ...line, purchaseOrderId: id })),
        })
      }

      const lines = body.lines
        ? body.lines
        : (await tx.purchaseOrderLine.findMany({ where: { purchaseOrderId: id } })).map((line) => ({
            orderedQty: line.orderedQty,
            unitCost: Number(line.unitCost),
          }))

      const updated = await tx.purchaseOrder.update({
        where: { id },
        data: {
          ...(body.supplierId ? { supplierId: body.supplierId } : {}),
          ...(body.expectedAt === undefined ? {} : { expectedAt: body.expectedAt }),
          ...(body.note === undefined ? {} : { note: body.note }),
          totalAmount: this.totalOf(lines),
        },
        select: { id: true },
      })

      return this.findById(updated.id, tx)
    })
  }

  /** Nháp → đã đặt (gửi nhà cung cấp). Không quay lại nháp được. */
  async confirm(id: number) {
    return await this.prismaService.$transaction(async (tx) => {
      const locked = await this.lockOrder(tx, id)
      if (locked.status !== 'DRAFT') {
        throw new BadRequestException({
          message: 'Error.PurchaseOrderNotDraft',
          status: locked.status,
        })
      }
      await tx.purchaseOrder.update({ where: { id }, data: { status: 'ORDERED' } })
      return this.findById(id, tx)
    })
  }

  /**
   * Huỷ đơn — CHỈ khi chưa nhận được gì.
   *
   * Quyết định (ticket #08, mục "Huỷ đơn đã nhận một phần"): huỷ **bị chặn** khi đã có phiếu nhập,
   * thay vì huỷ kèm xử lý phần đã nhận. Lý do: phần đã nhận đã cộng tồn kho và (đợt 3) đã vào công nợ;
   * "huỷ" mà hàng vẫn nằm trong kho là nói dối sổ. Muốn kết thúc một đơn giao thiếu thì dùng
   * `close` — đơn đóng, phần đã nhận giữ nguyên, phần còn lại thôi đòi, có lý do ghi lại.
   */
  async cancel(id: number, reason?: string) {
    return await this.prismaService.$transaction(async (tx) => {
      const locked = await this.lockOrder(tx, id)
      const receivedLines = await tx.purchaseOrderLine.count({
        where: { purchaseOrderId: id, receivedQty: { gt: 0 } },
      })
      if (receivedLines > 0) {
        throw new BadRequestException(
          `Đơn ${id} đã nhận ${receivedLines} dòng hàng nên không huỷ được: hàng đã vào kho. ` +
            'Dùng "đóng phần còn lại" nếu nhà cung cấp không giao nữa.',
        )
      }
      if (locked.status === 'RECEIVED' || locked.status === 'CLOSED' || locked.status === 'CANCELLED') {
        throw new BadRequestException({
          message: 'Error.PurchaseOrderNotCancellable',
          status: locked.status,
        })
      }

      await tx.purchaseOrder.update({
        where: { id },
        data: { status: 'CANCELLED', closedReason: reason?.trim() || null },
      })
      return this.findById(id, tx)
    })
  }

  /**
   * Đóng phần còn lại của đơn ĐÃ NHẬN MỘT PHẦN: nhà cung cấp giao thiếu rồi thôi.
   *
   * Đây là đường duy nhất để một đơn nửa vời không treo mãi ở "còn 3". Phần đã nhận giữ nguyên (đã
   * vào kho, đợt 3 sẽ vào công nợ), phần còn lại không đòi nữa; lý do bắt buộc để kế toán giải trình
   * được vì sao thiếu.
   */
  async close(id: number, reason: string) {
    return await this.prismaService.$transaction(async (tx) => {
      const locked = await this.lockOrder(tx, id)
      if (locked.status !== 'PARTIALLY_RECEIVED') {
        throw new BadRequestException({
          message: 'Error.PurchaseOrderNotClosable',
          status: locked.status,
        })
      }
      await tx.purchaseOrder.update({
        where: { id },
        data: { status: 'CLOSED', closedReason: reason.trim() },
      })
      return this.findById(id, tx)
    })
  }

  /**
   * Nhận một đợt hàng: mỗi dòng nhận một phần hoặc đủ.
   *
   * Thứ tự bắt buộc: khoá đơn → kiểm trạng thái → gộp dòng trùng → kiểm "còn lại" → ghi phiếu nhập
   * (hàm dùng chung với nhập lẻ) → cộng `receivedQty` → tính lại trạng thái. Mọi bước trong MỘT
   * transaction.
   */
  async receive(
    id: number,
    body: ReceivePurchaseOrderType,
    createdById: number,
    actor?: { userId?: number | null; roleName?: string | null },
  ) {
    /*
     * Kho dùng chung toàn hệ thống nên bút toán nhập kho phải chọn chi nhánh: theo người nhận hàng,
     * cùng quy tắc với kiểm kê. Tính MỘT LẦN ở đây để mọi dòng của cùng phiếu nhận ghi về cùng
     * chi nhánh, kể cả khi đơn có nhiều nguyên liệu.
     */
    const receiptBranchId = await resolveBranchId(this.prismaService, actor ?? { userId: createdById })
    return await this.prismaService.$transaction(async (tx) => {
      const locked = await this.lockOrder(tx, id)
      if (!RECEIVABLE_STATUSES.includes(locked.status)) {
        throw new BadRequestException({
          message: 'Error.PurchaseOrderNotReceivable',
          status: locked.status,
        })
      }

      const order = await tx.purchaseOrder.findUnique({
        where: { id },
        include: {
          supplier: { select: { id: true, name: true } },
          lines: { include: { ingredient: { select: { id: true, name: true } } } },
        },
      })
      if (!order) throw new NotFoundException('Error.PurchaseOrderNotFound')
      if (!order.supplier) throw new BadRequestException(`Đơn ${order.code} không còn nhà cung cấp`)

      /**
       * Gộp các dòng trùng `lineId` TRƯỚC khi kiểm: gửi hai dòng "nhận 3" cho cùng một dòng đơn mà
       * kiểm riêng từng dòng thì mỗi lần đều thấy "còn 5" và tổng nhận thành 6.
       */
      const requested = new Map<number, { quantity: number; unitCost?: number }>()
      for (const line of body.lines) {
        const previous = requested.get(line.lineId)
        requested.set(line.lineId, {
          quantity: (previous?.quantity ?? 0) + line.quantity,
          unitCost: line.unitCost ?? previous?.unitCost,
        })
      }

      /** phiếu nhập SINH RA TRONG ĐỢT NÀY — trả về để audit ghi đúng đợt, không phải đoán theo giờ */
      const createdReceipts: { id: number; ingredientId: number; quantity: number; unitCost: number; stockAfter: number }[] = []

      for (const [lineId, input] of requested) {
        const orderLine = order.lines.find((line) => line.id === lineId)
        if (!orderLine) {
          throw new BadRequestException(`Dòng đơn #${lineId} không thuộc đơn ${order.code}`)
        }

        const remaining = orderLine.orderedQty - orderLine.receivedQty
        if (input.quantity > remaining + QUANTITY_EPSILON) {
          /**
           * Thông báo nêu SỐ CỤ THỂ (không dùng khoá `Error.*`): người đứng ở cửa kho cần biết còn
           * bao nhiêu để gọi nhà cung cấp, chứ "nhận thừa" không nói được gì.
           */
          throw new BadRequestException(
            `Dòng "${orderLine.ingredient.name}" chỉ còn ${roundQty(Math.max(0, remaining))} chưa nhận: ` +
              `không nhận ${roundQty(input.quantity)} được. Nhận thừa thì lập đơn mua mới.`,
          )
        }

        const applied = await applyStockReceipt(
          tx,
          {
            ingredientId: orderLine.ingredientId,
          quantity: input.quantity,
          unitCost: input.unitCost ?? Number(orderLine.unitCost),
          supplierId: order.supplierId,
          supplierName: order.supplier.name,
          note: body.note,
          images: body.images,
          createdById,
            purchaseOrderLineId: orderLine.id,
          },
          this.ledgerPosting,
          receiptBranchId,
        )
        if (!applied) {
          throw new BadRequestException(
            `Nguyên liệu "${orderLine.ingredient.name}" không còn trong danh mục: không nhận được.`,
          )
        }

        await tx.purchaseOrderLine.update({
          where: { id: orderLine.id },
          data: { receivedQty: { increment: input.quantity } },
        })

        createdReceipts.push({
          id: applied.receipt.id,
          ingredientId: applied.receipt.ingredientId,
          quantity: applied.receipt.quantity,
          unitCost: Number(applied.receipt.unitCost),
          stockAfter: applied.receipt.stockAfter,
        })
      }

      const after = await tx.purchaseOrder.findUniqueOrThrow({
        where: { id },
        select: { lines: { select: { orderedQty: true, receivedQty: true } } },
      })
      const allReceived = after.lines.every(
        (line) => line.receivedQty + QUANTITY_EPSILON >= line.orderedQty,
      )

      await tx.purchaseOrder.update({
        where: { id },
        data: { status: allReceived ? 'RECEIVED' : 'PARTIALLY_RECEIVED' },
      })

      return { order: await this.findById(id, tx), receipts: createdReceipts }
    })
  }
}
