import { toMoneyNumbers } from '@/shared/service/money-serializer'
import { activeHoldWhere } from '@/routes/reservation/reservation-slot'
import { computeOrderMoney } from '@/shared/service/order-money'
import { CACHE_KEYS } from '@/cache/cache.constant'
import { CacheService } from '@/cache/services/cache.service'
import { deduct_stock, revert_stock } from '@/shared/constants/lua.constant'
import { OrderStatus, PaymentStatus, TypeToOrderStatus, TypeToOrderStatusType } from '@/shared/constants/order.constant'
import { branchRoom, Inventory_Queue, ManagerRoom, WS_EVENTS } from '@/shared/constants/others.constant'
import { SkuStatus } from '@/shared/constants/sku.constant'
import { TableStatus, TableStatusType } from '@/shared/constants/table.constant'
import {
  OrderResType,
  CreateNewOrderSchema,
  CreateNewOrderType,
  UpdateOrderResType,
  UpdateOrderType,
  TransferOrderTableResType,
  MergeOrdersResType,
} from '@/shared/models/shared-order.model'
import { PrismaService } from '@/shared/service/prisma.service'
import { RedisService } from '@/shared/service/redis.service'
import { AuditLogService } from '@/shared/service/audit-log.service'
import { VoucherService } from '@/shared/service/voucher.service'
import { LedgerPostingService } from '@/shared/service/ledger-posting.service'
import { AppGateway } from '@/webSockets/app.gateway'
import { InjectQueue } from '@nestjs/bullmq'
import { BadRequestException, ConflictException } from '@nestjs/common'
import { Queue } from 'bullmq'
import { TableNodeType } from '../models/shared-tableNode.model'
import { KitchenItemStatus, Prisma, PrismaClient } from '@prisma/client'
type PrismaTransaction = Prisma.TransactionClient

/**
 * Cạnh chuyển trạng thái được phép. Không có `CANCELLED → *` (đơn đã huỷ không "sống lại") và
 * `PAID` chỉ đi tới `CANCELLED` (huỷ đơn đã thu = hoàn tiền, xử lý trong `updateOrder`).
 */
export const ALLOWED_TRANSITIONS: Record<string, readonly string[]> = {
  [OrderStatus.PENDING]: [OrderStatus.CONFIRMED, OrderStatus.CANCELLED],
  [OrderStatus.CONFIRMED]: [OrderStatus.PREPARING, OrderStatus.CANCELLED],
  [OrderStatus.PREPARING]: [OrderStatus.READY, OrderStatus.CANCELLED],
  [OrderStatus.READY]: [OrderStatus.COMPLETED, OrderStatus.CANCELLED],
  [OrderStatus.COMPLETED]: [OrderStatus.PAID, OrderStatus.CANCELLED],
  [OrderStatus.PAID]: [OrderStatus.CANCELLED],
  [OrderStatus.CANCELLED]: [],
}

export class SharedOrdersRepo {
  constructor(
    private readonly prismaService: PrismaService,
    private readonly redisService: RedisService,
    @InjectQueue(Inventory_Queue) private readonly inventoryQueue: Queue,
    private readonly appGateway: AppGateway,
    private readonly auditLogService: AuditLogService,
    private readonly voucherService: VoucherService,
    private readonly ledgerPosting: LedgerPostingService,
  ) {}

  /**
   * Trả lại phần tồn kho đã trừ trên Redis khi transaction tạo đơn KHÔNG commit.
   * Chỉ gọi ở nhánh lỗi, với danh sách `deducted` do Lua trả về nên hoàn đúng số đã trừ.
   */
  private async revertDeductedStock(deducted: { ingredientId: number; quantity: number }[]) {
    if (!deducted.length) return
    const revertScript = this.redisService.luaScripts.get(revert_stock.split('.')[0])
    if (!revertScript) return
    try {
      await this.redisService.runLuaScript<{ success: boolean }>(revertScript, deducted)
    } catch (revertError) {
      console.error('[stock] Không hoàn tác được phần tồn kho đã trừ trên Redis', revertError)
    }
  }

  /**
   * Hoàn tiền cho đơn đã thu: ghi **bút toán đảo** cho TỪNG bút toán thu tiền của đơn (sự kiện gốc
   * + đảo, không sửa bản gốc), đảo luôn giá vốn, và đánh dấu `Payment` đã hoàn.
   *
   * Tìm bút toán theo **đơn** (`LedgerLine.orderId`) chứ không theo `Order.paymentId`: đơn có cọc
   * thì phần còn lại được thu bằng một `Payment` MỚI (`collected`), bút toán mang `refId` của
   * payment đó và `Order.paymentId` được trỏ sang nó, trong khi bút toán nhận cọc mang `refId` của
   * payment cọc. Tìm theo `Order.paymentId` thì chỉ thấy một nửa số bút toán của đơn, và code cũ bỏ
   * qua trong im lặng — doanh thu của đơn đã huỷ ở lại sổ.
   *
   * `idempotencyKey` theo bút toán gốc (+ `reversalOfId` UNIQUE) ⇒ huỷ 2 lần chỉ sinh 1 bút toán đảo.
   *
   * Phần cọc đã tất toán thành doanh thu: bút toán đảo trả nó về `DEPOSIT_LIABILITY` (tiền còn nợ
   * khách), nên payment cọc KHÔNG bị đánh dấu REFUNDED — trả cọc là thao tác riêng (Nợ
   * `DEPOSIT_LIABILITY` / Có `CASH`), không phải hệ quả của việc huỷ đơn.
   */
  private async refundPaidOrder(
    tx: PrismaTransaction,
    args: { orderId: number; paymentId: number; branchId: number; updatedById: number; reason: string },
  ) {
    const { orderId, paymentId, branchId, updatedById, reason } = args

    const paidEntryWhere: Prisma.LedgerEntryWhereInput = {
      branchId,
      status: 'POSTED',
      refType: { in: ['ORDER_PAID_CASH', 'ORDER_PAID_VNPAY'] },
      // đã có bút toán đảo rồi thì thôi (`reversalOfId` là UNIQUE, ghi lần hai sẽ nổ)
      reversal: { is: null },
    }

    // Mọi lần thu tiền của đơn: đơn thường 1 bút toán; đơn có cọc vẫn 1 bút toán (phần cọc nằm
    // trong đó bằng dòng Nợ `DEPOSIT_LIABILITY`), nhưng mỗi lần thu bổ sung là thêm 1 bút toán.
    let originals = await tx.ledgerEntry.findMany({
      where: { ...paidEntryWhere, lines: { some: { orderId } } },
      include: { lines: { include: { account: true } } },
      orderBy: { id: 'asc' },
    })

    if (originals.length === 0) {
      // Bút toán cũ (dòng sổ chưa mang `orderId`): chỉ còn đường liên kết qua payment.
      originals = await tx.ledgerEntry.findMany({
        where: { ...paidEntryWhere, refId: paymentId },
        include: { lines: { include: { account: true } } },
        orderBy: { id: 'asc' },
      })
    }

    for (const original of originals) {
      await this.ledgerPosting.postEntry(
        {
          branchId,
          refType: 'REFUND',
          refId: original.refId,
          idempotencyKey: `refund:entry:${original.id}`,
          reversalOfId: original.id,
          memo: reason,
          lines: original.lines.map((line) => ({
            accountCode: line.account.code,
            direction: line.direction === 'DEBIT' ? ('CREDIT' as const) : ('DEBIT' as const),
            amount: line.amount,
            orderId,
            paymentId: line.paymentId ?? original.refId,
          })),
        },
        tx,
      )
    }

    // Đảo giá vốn: đơn bị huỷ thì hàng coi như nhập lại kho, COGS không còn.
    const cogs = await tx.ledgerEntry.findFirst({
      where: { branchId, refType: 'ORDER_COGS', refId: orderId, status: 'POSTED' },
      include: { lines: { include: { account: true } } },
    })
    if (cogs) {
      await this.ledgerPosting.postEntry(
        {
          branchId,
          refType: 'REVERSAL',
          refId: orderId,
          idempotencyKey: `reversal:cogs:${orderId}`,
          reversalOfId: cogs.id,
          memo: reason,
          lines: cogs.lines.map((line) => ({
            accountCode: line.account.code,
            direction: line.direction === 'DEBIT' ? ('CREDIT' as const) : ('DEBIT' as const),
            amount: line.amount,
            orderId,
          })),
        },
        tx,
      )
    }

    // Chỉ đánh dấu REFUNDED những lần thu THỰC SỰ được trả lại tiền: bút toán bị đảo chính là tiền
    // rời khỏi tài khoản quỹ, nên `refId` của nó là payment được hoàn. Một đơn có thể có nhiều
    // payment (cọc + thu nốt) — bỏ sót cái nào là sổ nói đã hoàn mà tiền vẫn nằm ở quỹ.
    const refundedPaymentIds = Array.from(new Set(originals.map((original) => original.refId)))
    for (const refundedPaymentId of refundedPaymentIds) {
      const payment = await tx.payment.findUnique({
        where: { id: refundedPaymentId },
        select: { amount: true, status: true },
      })
      if (!payment || payment.status === PaymentStatus.REFUNDED) continue

      await tx.payment.update({
        where: { id: refundedPaymentId },
        data: { status: PaymentStatus.REFUNDED, refundedAmount: payment.amount },
      })

      await this.auditLogService.record(
        {
          actorId: updatedById,
          actorRole: null,
          action: 'PAYMENT_REFUNDED',
          entityType: 'PAYMENT',
          entityId: refundedPaymentId,
          before: { status: payment.status, amount: payment.amount.toString() },
          after: { status: PaymentStatus.REFUNDED, orderId },
          reason,
          branchId,
        },
        tx,
      )
    }
  }

  /**
   * Nguyên liệu đã dùng cho các dòng đơn — dùng để **hoàn kho khi huỷ đơn**.
   *
   * Tính từ dữ liệu DB (`SKURecipeIngredient` + `UnitConversion`) chứ không đọc cache: hoàn kho
   * phải đúng kể cả khi cache công thức đang cũ. Đơn vị được quy đổi về đơn vị của nguyên liệu.
   */
  private async computeOrderIngredientUsage(
    tx: PrismaTransaction,
    items: { skuId: number; quantity: number }[],
  ): Promise<{ ingredientId: number; quantity: number }[]> {
    const usable = items.filter((item) => item.quantity > 0)
    const skuIds = [...new Set(usable.map((item) => item.skuId))]
    if (skuIds.length === 0) return []

    const [recipes, conversions] = await Promise.all([
      tx.sKURecipeIngredient.findMany({ where: { skuId: { in: skuIds }, deletedAt: null } }),
      tx.unitConversion.findMany({
        where: { deletedAt: null },
        select: { fromUnitId: true, toUnitId: true, factor: true },
      }),
    ])
    if (recipes.length === 0) return []

    const ingredientIds = [...new Set(recipes.map((recipe) => recipe.ingredientId))]
    const ingredients = await tx.ingredient.findMany({
      where: { id: { in: ingredientIds } },
      select: { id: true, unitId: true },
    })
    const ingredientUnit = new Map(ingredients.map((ingredient) => [ingredient.id, ingredient.unitId]))
    const factors = new Map(conversions.map((c) => [`${c.fromUnitId}:${c.toUnitId}`, c.factor]))

    const totals = new Map<number, number>()
    for (const item of usable) {
      for (const recipe of recipes) {
        if (recipe.skuId !== item.skuId) continue
        const targetUnit = ingredientUnit.get(recipe.ingredientId)
        if (!targetUnit) continue

        let quantity = recipe.quantity * item.quantity
        if (recipe.unitId !== targetUnit) {
          const factor = factors.get(`${recipe.unitId}:${targetUnit}`)
          if (!factor) {
            console.warn(
              `[stock] thiếu quy đổi ${recipe.unitId}→${targetUnit} cho nguyên liệu #${recipe.ingredientId}, bỏ qua khi hoàn kho`,
            )
            continue
          }
          quantity *= factor
        }
        totals.set(recipe.ingredientId, (totals.get(recipe.ingredientId) ?? 0) + quantity)
      }
    }

    return [...totals.entries()].map(([ingredientId, quantity]) => ({ ingredientId, quantity }))
  }

  async validateIngredientByLuaBeforeCreateOrder(orderItems: CreateNewOrderType): Promise<{
    errors: any[]
    updated: any[]
    lowStock: any[]
    /** đã trừ bao nhiêu mỗi nguyên liệu — để job đồng bộ DB hoàn tác đúng số (ticket #17) */
    deducted: { ingredientId: number; quantity: number }[]
  }> {
    const luaScript = this.redisService.luaScripts.get(deduct_stock.split('.')[0])
    if (!luaScript) {
      throw new Error('Lua script for stock deduction not loaded')
    }
    const rawDeduct = await this.redisService.runLuaScript<{
      errors: any[] | Record<string, never>
      updated: any[] | Record<string, never>
      lowStock: any[] | Record<string, never>
      deducted: { ingredientId: number; quantity: number }[] | Record<string, never>
    }>(luaScript, orderItems)

    // Lua trả bảng RỖNG dưới dạng `{}` (cjson không phân biệt array/object) -> chuẩn hoá về mảng,
    // nếu không `for..of` sẽ nổ "not iterable" đúng vào lúc thuận lợi nhất (không có lỗi nào).
    const checkAndDeductStock = {
      errors: Array.isArray(rawDeduct.errors) ? rawDeduct.errors : [],
      updated: Array.isArray(rawDeduct.updated) ? rawDeduct.updated : [],
      lowStock: Array.isArray(rawDeduct.lowStock) ? rawDeduct.lowStock : [],
      deducted: Array.isArray(rawDeduct.deducted) ? rawDeduct.deducted : [],
    }

    if (checkAndDeductStock.errors && checkAndDeductStock.errors.length > 0) {
      console.log('checkAndDeductStock.errors', checkAndDeductStock.errors)
      const detailedErrors = await Promise.all(
        checkAndDeductStock.errors.map(async (error) => {
          if (error.NotEnough && error.NotEnough === 'true') {
            const skuId = (error.skuItem as (typeof orderItems)[0]).skuId
            const ingreKey = await CACHE_KEYS.INGREDIENT(skuId)

            try {
              const [skuDetails] = await Promise.all([
                this.prismaService.sKU.findUnique({
                  where: { id: skuId },
                  include: {
                    product: {
                      select: { name: true },
                    },
                  },
                }),
                this.prismaService.sKU.update({
                  where: { id: skuId, deletedAt: null },
                  data: {
                    status: SkuStatus.OUT_OF_STOCK,
                  },
                }),
              ])

              return {
                skuId,
                productName: skuDetails?.product?.name || `Sản phẩm ID: ${skuId}`,
                message: `Không đủ nguyên liệu để chế biến ${skuDetails?.product?.name || `sản phẩm ID ${skuId}`}`,
              }
            } catch (redisError) {
              console.error('Error fetching SKU info from Redis:', redisError)
              return {
                skuId,
                productName: `Sản phẩm ID: ${skuId}`,
                message: `Không đủ nguyên liệu để chế biến sản phẩm ID ${skuId}`,
                ingredientName: 'Thông tin nguyên liệu không khả dụng',
                currentStock: 0,
                requiredQuantity: error.skuItem?.quantity || 0,
              }
            }
          }

          // Xử lý lỗi Recipe not found
          if (error.message === 'Recipe not found') {
            const skuId = Number(error.skuId)
            const skuDetails = await this.prismaService.sKU.findUnique({
              where: { id: skuId },
              include: {
                product: {
                  select: { name: true },
                },
              },
            })

            return {
              skuId,
              productName: skuDetails?.product?.name || `Sản phẩm ID: ${skuId}`,
              message: `Sản phẩm ${skuDetails?.product?.name || `ID ${skuId}`} chưa có định lượng nguyên liệu. Vui lòng liên hệ quản lý để thiết lập công thức.`,
              errorType: 'NO_RECIPE',
            }
          }

          // Xử lý lỗi Ingredient missing
          if (error.message && error.message.includes('Ingredient missing')) {
            // Lua trả skuId dạng CHUỖI -> Prisma cần số, không thì nổ 500 khi đang báo lỗi cho người dùng
            const skuId = Number(error.skuId)
            const skuDetails = await this.prismaService.sKU.findUnique({
              where: { id: skuId },
              include: {
                product: {
                  select: { name: true },
                },
              },
            })

            return {
              skuId,
              productName: skuDetails?.product?.name || `Sản phẩm ID: ${skuId}`,
              message: `Sản phẩm ${skuDetails?.product?.name || `ID ${skuId}`} có nguyên liệu không tồn tại trong hệ thống.`,
              errorType: 'MISSING_INGREDIENT',
            }
          }

          return {
            skuId: error.skuItem?.skuId || error.skuId || 'Unknown',
            message: error.message || 'Lỗi không xác định',
            ...error,
          }
        }),
      )

      const hasNoRecipe = detailedErrors.some((err) => err.errorType === 'NO_RECIPE')
      const hasMissingIngredient = detailedErrors.some((err) => err.errorType === 'MISSING_INGREDIENT')
      const hasNotEnoughStock = detailedErrors.some((err) => !err.errorType)

      let notificationMessage = 'Cảnh báo: '
      if (hasNoRecipe) {
        notificationMessage += 'Một số sản phẩm chưa có định lượng nguyên liệu'
      }
      if (hasMissingIngredient) {
        notificationMessage += 'Một số sản phẩm có nguyên liệu không tồn tại'
      }
      if (hasNotEnoughStock) {
        notificationMessage += 'Thiếu nguyên liệu để chế biến đơn hàng'
      }

      this.appGateway.server.to(ManagerRoom).emit('Order-Error', {
        message: notificationMessage,
        errors: detailedErrors,
        timestamp: new Date().toISOString(),
      })

      throw new BadRequestException({
        message: 'Không thể tạo đơn hàng do thiếu nguyên liệu',
        errors: detailedErrors,
      })
    }

    if (checkAndDeductStock.lowStock && checkAndDeductStock.lowStock.length > 0) {
      const lowStockDetails = await Promise.all(
        checkAndDeductStock.lowStock.map(async (item) => {
          const ingreKey = await CACHE_KEYS.INGREDIENT(item.ingredientId)
          const ingredientInfo = await this.redisService.getHash(ingreKey)
          return {
            ingredientId: item.ingredientId,
            ingredientName: ingredientInfo?.name || `Nguyên liệu ID: ${item.ingredientId}`,
            currentStock: item.newStock,
            minStock: item.minStock,
            unit: ingredientInfo?.unitId || 'N/A',
          }
        }),
      )

      this.appGateway.server.to(ManagerRoom).emit(WS_EVENTS.LOW_STOCK_WARNING, {
        message: 'Cảnh báo: Một số nguyên liệu đã đạt ngưỡng tối thiểu',
        lowStockItems: lowStockDetails,
        timestamp: new Date().toISOString(),
      })
    }

    return checkAndDeductStock
  }

  private async validateTableBeforeCreateOrder({
    tableNodeId,
    tx,
    slotOwner,
  }: {
    tableNodeId: number
    tx: PrismaTransaction
    /**
     * Đơn đặt món trước của MỘT lượt đặt bàn: việc giữ bàn theo khung giờ đã do ma trận của
     * `reservation` quyết định (ticket #02). Cờ `RESERVED` từ đó chỉ còn là tín hiệu trên bản đồ,
     * nên chặn ở đây là chặn oan — bàn có lượt 21:00 vẫn phải nhận được đơn đặt trước của lượt đó.
     */
    slotOwner?: 'reservation'
  }): Promise<
    TableNodeType & {
      branchId: number
      taxRate: Prisma.Decimal.Value
      serviceChargeRate: Prisma.Decimal.Value
      pricesIncludeTax: boolean
    }
  > {
    const table = await tx.tableNode.findUniqueOrThrow({
      where: {
        id: tableNodeId,
        deletedAt: null,
      },
      include: {
        // Cấu hình thuế/phí của chi nhánh: đơn mới lấy theo đây rồi snapshot vào đơn
        branch: { select: { taxRate: true, serviceChargeRate: true, pricesIncludeTax: true } },
      },
    })

    const unavailableStatuses = [TableStatus.HIDE, TableStatus.OUT_OF_SERVICE]

    if (unavailableStatuses.includes(table.status as any)) {
      throw new BadRequestException(`Bàn ${table.name || table.id} không khả dụng. Vui lòng chọn bàn khác!`)
    }

    if (slotOwner !== 'reservation') {
      /**
       * Không đọc cờ `RESERVED` (ticket #04): cờ đó bật cho **mọi** lượt chưa kết thúc, kể cả lượt
       * tuần sau, và tắt ngay khi lễ tân mở bàn — đúng lúc cần chặn nhất. Câu hỏi đúng là "bàn này
       * đang chờ khách đặt trước nào chưa vào bàn không". Khách của lượt đã vào bàn (`CHECKED_IN`)
       * không bị chặn, nếu không chính cổng này đuổi khách của mình ra khỏi bàn.
       */
      const hold = await tx.reservation.findFirst({ where: activeHoldWhere(table.id), select: { id: true } })
      if (hold) throw new BadRequestException(`Bàn ${table.name || table.id} đã được đặt trước. Vui lòng chọn bàn khác!`)
    }

    return {
      ...table,
      taxRate: table.branch.taxRate,
      serviceChargeRate: table.branch.serviceChargeRate,
      pricesIncludeTax: table.branch.pricesIncludeTax,
    }
  }

  private async validateSku({ orderItems, tx }: { orderItems: CreateNewOrderType; tx: PrismaTransaction }) {
    const skuPromises = orderItems.map(async (skuItem) => {
      const sku = await tx.sKU.findUniqueOrThrow({
        where: {
          id: skuItem.skuId,
          deletedAt: null,
        },
        include: {
          product: {
            include: {
              productTranslations: true,
            },
          },
        },
      })

      if (sku.status == SkuStatus.HIDDEN) {
        throw new Error(`Sản phẩm ${sku.product.name} đã bị ẩn. Vui lòng chọn sản phẩm khác`)
      }

      if (sku.status == SkuStatus.OUT_OF_STOCK) {
        throw new Error(`Sản phẩm ${sku.product.name} đã hết. Vui lòng chọn sản phẩm khác`)
      }

      return {
        sku,
        quantity: skuItem.quantity,
      }
    })
    return skuPromises
  }
  async CreateOrdersForGuest({
    guestId,
    orderItems,
    createdById,
    voucherCode,
  }: {
    guestId: number
    orderItems: CreateNewOrderType
    createdById?: number
    /** mã voucher khách nhập — áp trong cùng transaction, ghi snapshot kèm giá trị giảm thực tế */
    voucherCode?: string
  }): Promise<OrderResType> {
    /** Phần đã trừ trên Redis — phải trả lại nếu transaction không commit (xem catch bên dưới). */
    let deductedForRevert: { ingredientId: number; quantity: number }[] = []
    let orderResult: { order: OrderResType; branchId: number }
    try {
      const checkAndDeductStock = await this.validateIngredientByLuaBeforeCreateOrder(orderItems)
      deductedForRevert = checkAndDeductStock.deducted ?? []
      orderResult = await this.prismaService.$transaction(async (tx) => {
        const guest = await tx.guest.findUnique({
          where: {
            id: Number(guestId),
            deletedAt: null,
          },
        })

        if (!guest) {
          throw new Error('Không tìm thấy người dùng')
        }
        if (guest.tableNodeId == null) {
          throw new Error('Bàn của bạn đã bị xóa, vui lòng đăng xuất và đăng nhập lại một bàn mới')
        }

        //check table
        const table = await this.validateTableBeforeCreateOrder({
          tableNodeId: guest.tableNodeId,
          tx,
        })

        //checkSku
        // const skuPromises = orderItems.map(async (skuItem) => {
        //   const sku = await tx.sKU.findUniqueOrThrow({
        //     where: {
        //       id: skuItem.skuId,
        //       deletedAt: null,
        //     },
        //     include: {
        //       product: {
        //         include: {
        //           productTranslations: true,
        //         },
        //       },
        //     },
        //   })

        //   if (sku.status == SkuStatus.HIDDEN) {
        //     throw new Error(`Sản phẩm ${sku.product.name} đã bị ẩn. Vui lòng chọn sản phẩm khác`)
        //   }

        //   if (sku.status == SkuStatus.OUT_OF_STOCK) {
        //     throw new Error(`Sản phẩm ${sku.product.name} đã hết. Vui lòng chọn sản phẩm khác`)
        //   }

        //   return {
        //     sku,
        //     quantity: skuItem.quantity,
        //   }
        // })
        const skuPromises = await this.validateSku({
          orderItems,
          tx,
        })
        const validatedSkus = await Promise.all(skuPromises)

        // Tinh tien bang Decimal (ADR 0001 D5/D6); tip khoan lam => 0
        // Mức thuế snapshot theo MÓN (bia/rượu 10% ≠ đồ ăn 8%); NULL = dùng mức của chi nhánh.
        const lines = validatedSkus.map((item) => ({
          price: item.sku.price,
          quantity: item.quantity,
          taxRate: item.sku.product.taxRate,
        }))
        const subtotal = lines
          .reduce((total, line) => total.add(new Prisma.Decimal(line.price).mul(line.quantity)), new Prisma.Decimal(0))
          .toDecimalPlaces(0)

        // Voucher (ticket #02): kiểm + ghi snapshot TRONG transaction; snapshot giữ đúng số tiền
        // đã giảm nên đơn cũ không đổi số khi voucher bị sửa/xoá về sau.
        const voucher = voucherCode?.trim()
          ? await this.voucherService.applyVoucher({ code: voucherCode, subtotal }, tx)
          : null

        const money = computeOrderMoney({
          lines,
          discountTotal: voucher?.appliedDiscount ?? 0,
          taxRate: table.taxRate,
          serviceChargeRate: table.serviceChargeRate,
          pricesIncludeTax: table.pricesIncludeTax,
        })

        const payment = await tx.payment.create({
          data: {
            // truoc day gan nham OrderStatus.PENDING vao Payment.status
            status: PaymentStatus.PENDING,
            amount: money.grandTotal,
            branchId: table.branchId,
          },
        })

        const order = await tx.order.create({
          data: {
            guestId,
            status: OrderStatus.PENDING,
            type: TypeToOrderStatus.AT_TABLE,
            tableNodeId: table.id,
            branchId: table.branchId,
            subtotal: money.subtotal,
            discountTotal: money.discountTotal,
            serviceChargeRate: money.serviceChargeRate,
            serviceChargeAmount: money.serviceChargeAmount,
            taxRate: money.taxRate,
            pricesIncludeTax: table.pricesIncludeTax,
            taxTotal: money.taxTotal,
            tipAmount: money.tipAmount,
            grandTotal: money.grandTotal,
            items: {
              create: validatedSkus.map((item) => ({
                skuValue: item.sku.value,
                image: item.sku.product.images[0] ?? '',
                productName: item.sku.product.name,
                quantity: item.quantity,
                sku: { connect: { id: item.sku.id } },
                skuPrice: item.sku.price,
                taxRate: item.sku.product.taxRate,
                productTranslations: item.sku.product.productTranslations.filter((t) => t.languageId === 'vi'),
                product: { connect: { id: item.sku.productId } },
              })),
            },
            paymentId: payment.id,
            voucherSnapshotId: voucher?.snapshotId ?? null,
            createdById: createdById ?? null,
          },
          include: {
            tableNode: {
              select: {
                name: true,
              },
            },
            guest: {
              omit: {
                refreshToken: true,
                refreshTokenExpiresAt: true,
              },
            },
            items: {
              include: {
                product: {
                  include: {
                    productSKUSnapshots: true,
                  },
                },
              },
            },
          },
        })

        await this.inventoryQueue.add(
          Inventory_Queue,
          {
            orderId: order.id,
            updatedIngredients: checkAndDeductStock.updated, //mang nglieu đc tru vao redis
            deducted: checkAndDeductStock.deducted ?? [], // số đã trừ, để hoàn tác đúng nếu DB lỗi
            lowStockItems: checkAndDeductStock.lowStock || [], // Truyền thông tin lowStock
          },
          {
            attempts: 3,
            backoff: {
              type: 'exponential',
              delay: 2000,
            },
            removeOnComplete: true,
            removeOnFail: true,
          },
        )

        this.appGateway.server.to(ManagerRoom).emit(WS_EVENTS.NEW_ORDER, order)

        /**
         * Khách xác nhận đặt món ⇒ món vào bếp NGAY.
         *
         * Trước đây `sentToKitchenAt` chỉ được đặt khi nhân viên bấm "Gửi bếp" ở màn đơn, nên đơn
         * tự phục vụ của khách nằm chờ ở trạng thái PENDING vô hạn: bếp không thấy gì, khách lại
         * thấy "đã đặt món" — hai màn hình nói hai chuyện khác nhau.
         *
         * Đặt trong CÙNG transaction với việc tạo dòng món: hoặc đơn vào bếp trọn vẹn, hoặc không
         * có đơn nào. Ghi sau khi commit thì một lỗi DB giữa hai bước để lại đơn mồ côi mà bếp
         * không bao giờ biết.
         *
         * Trả về các dòng đã đặt giờ gửi bếp để phát sự kiện SAU khi commit (socket không được nhận
         * sự kiện của một transaction còn có thể rollback).
         */
        const kitchenSentAt = new Date()
        await tx.productSKUSnapshot.updateMany({
          where: { orderId: order.id, sentToKitchenAt: null, voidedAt: null },
          data: { sentToKitchenAt: kitchenSentAt, kitchenStatus: KitchenItemStatus.PENDING },
        })

        const socketRecord = await this.prismaService.socket.findFirst({
          where: {
            guestId: guestId,
          },
        })

        if (socketRecord) {
          this.appGateway.server.to(socketRecord.socketId).emit(WS_EVENTS.ORDER_STATUS_UPDATED, {
            message: 'Đơn hàng đã được gửi xuống bếp',
            orderId: order.id,
            status: order.status,
            createdAt: order.createdAt,
            timestamp: new Date().toISOString(),
          })
        }

        return {
          order: toMoneyNumbers(order) as OrderResType,
          branchId: table.branchId,
        }
      })
    } catch (error) {
      // Chỉ hoàn kho khi transaction KHÔNG commit; lỗi thông báo sau commit không được vào đây.
      await this.revertDeductedStock(deductedForRevert)
      throw error
    }

    // Snapshot bếp là nguồn sự thật. Đọc/phát thông báo thất bại không huỷ đơn đã commit.
    try {
      await this.emitKitchenItemsSent(orderResult.branchId, orderResult.order.id)
    } catch (error: unknown) {
      console.error(
        `[kitchen] Không thông báo được đơn #${orderResult.order.id} đã gửi bếp`,
        error instanceof Error ? error.message : String(error),
      )
    }
    return orderResult.order
  }

  /**
   * Phát cho màn hình bếp biết một đơn vừa có món gửi xuống.
   *
   * Viết ở đây (không gọi `KitchenService`) vì repo đơn không được phụ thuộc ngược lên tầng
   * service của module khác — và vì thứ cần phát chỉ là một sự kiện, không phải quyết định
   * nghiệp vụ.
   *
   * `appGateway.server` có thể chưa có (test không mở cổng, tiến trình CLI): nuốt lỗi phát sự kiện,
   * vì sự kiện chỉ là gợi ý — màn hình bếp mở lên vẫn lấy snapshot đầy đủ.
   */
  private async emitKitchenItemsSent(branchId: number, orderId: number): Promise<void> {
    const rows = await this.prismaService.productSKUSnapshot.findMany({
      where: { orderId, sentToKitchenAt: { not: null }, voidedAt: null },
      select: {
        id: true,
        orderId: true,
        productName: true,
        skuValue: true,
        quantity: true,
        kitchenStatus: true,
        sentToKitchenAt: true,
        order: {
          select: {
            id: true,
            status: true,
            branchId: true,
            tableNode: { select: { name: true } },
            guest: { select: { name: true } },
          },
        },
      },
    })
    if (rows.length === 0) return

    const first = rows[0]
    const orderRow = first.order
    if (!orderRow) return
    const items = rows.map((row) => ({
      id: row.id,
      orderId: row.orderId ?? orderRow.id,
      orderStatus: orderRow.status,
      branchId: orderRow.branchId,
      tableName: orderRow.tableNode?.name ?? null,
      guestName: orderRow.guest?.name ?? null,
      productName: row.productName,
      skuValue: row.skuValue,
      quantity: row.quantity,
      kitchenStatus: row.kitchenStatus,
      sentToKitchenAt: row.sentToKitchenAt,
    }))

    this.appGateway.server?.to(branchRoom(branchId)).emit(WS_EVENTS.KITCHEN_ITEMS_SENT, {
      orderId,
      branchId,
      items,
      sentAt: first.sentToKitchenAt,
    })
  }
  // async CreateOrdersForUser({
  //   userId,
  //   tableNodeId,
  //   orderItems,
  //   createdById,
  //   depositAmount,
  //   reservationId,
  //   tx
  // }: {
  //   userId: number
  //   orderItems: CreateNewOrderType
  //   tableNodeId: number
  //   createdById?: number
  //   depositAmount?: number
  //   reservationId: number
  //   tx: Prisma.TransactionClient
  // }): Promise<OrderResType> {
  //   try {
  //     const checkAndDeductStock = await this.validateIngredientByLuaBeforeCreateOrder(orderItems)
  //     return await this.prismaService.$transaction(async (tx) => {
  //       const user = await tx.user.findUnique({
  //         where: {
  //           id: Number(userId),
  //           deletedAt: null,
  //         },
  //       })

  //       if (!user) {
  //         throw new Error('Không tìm thấy người dùng')
  //       }

  //       //check table
  //       const table = await this.validateTableBeforeCreateOrder({
  //         tableNodeId,
  //         tx,
  //       })

  //       //checkSku
  //       // const skuPromises = orderItems.map(async (skuItem) => {
  //       //   const sku = await tx.sKU.findUniqueOrThrow({
  //       //     where: {
  //       //       id: skuItem.skuId,
  //       //       deletedAt: null,
  //       //     },
  //       //     include: {
  //       //       product: {
  //       //         include: {
  //       //           productTranslations: true,
  //       //         },
  //       //       },
  //       //     },
  //       //   })

  //       //   if (sku.status == SkuStatus.HIDDEN) {
  //       //     throw new Error(`Sản phẩm ${sku.product.name} đã bị ẩn. Vui lòng chọn sản phẩm khác`)
  //       //   }

  //       //   if (sku.status == SkuStatus.OUT_OF_STOCK) {
  //       //     throw new Error(`Sản phẩm ${sku.product.name} đã hết. Vui lòng chọn sản phẩm khác`)
  //       //   }

  //       //   return {
  //       //     sku,
  //       //     quantity: skuItem.quantity,
  //       //   }
  //       // })
  //       const skuPromises = await this.validateSku({
  //         orderItems,
  //         tx,
  //       })
  //       const validatedSkus = await Promise.all(skuPromises)

  //       const payment = await tx.payment.create({
  //         data: {
  //           status: OrderStatus.PENDING,
  //           amount: depositAmount
  //             ? depositAmount
  //             : validatedSkus.reduce((total, item) => total + item.sku.price * item.quantity, 0),
  //         },
  //       })

  //       const order = await tx.order.create({
  //         data: {
  //           userId,
  //           status: OrderStatus.PENDING,
  //           type: TypeToOrderStatus.RESERVATION,
  //           tableNodeId: table.id,
  //           items: {
  //             create: validatedSkus.map((item) => ({
  //               skuValue: item.sku.value,
  //               image: item.sku.product.images[0] ?? '',
  //               productName: item.sku.product.name,
  //               quantity: item.quantity,
  //               sku: { connect: { id: item.sku.id } },
  //               skuPrice: item.sku.price,
  //               productTranslations: item.sku.product.productTranslations.filter((t) => t.languageId === 'vi'),
  //               product: { connect: { id: item.sku.productId } },
  //             })),
  //           },
  //           paymentId: payment.id,
  //           createdById: createdById ?? null,
  //           reservationId,
  //         },
  //         include: {
  //           tableNode: {
  //             select: {
  //               name: true,
  //             },
  //           },
  //           user: {
  //             omit: {
  //               totpSecret: true,
  //             },
  //           },
  //           items: {
  //             include: {
  //               product: {
  //                 include: {
  //                   productSKUSnapshots: true,
  //                 },
  //               },
  //             },
  //           },
  //         },
  //       })

  //       await this.inventoryQueue.add(
  //         Inventory_Queue,
  //         {
  //           orderId: order.id,
  //           updatedIngredients: checkAndDeductStock.updated, //mang nglieu đc tru vao redis
  //           lowStockItems: checkAndDeductStock.lowStock || [], // Truyền thông tin lowStock
  //         },
  //         {
  //           attempts: 3,
  //           backoff: {
  //             type: 'exponential',
  //             delay: 2000,
  //           },
  //           removeOnComplete: true,
  //           removeOnFail: true,
  //         },
  //       )

  //       this.appGateway.server.to(ManagerRoom).emit(WS_EVENTS.NEW_ORDER, order)

  //       const socketRecord = await this.prismaService.socket.findFirst({
  //         where: {
  //           userId,
  //         },
  //       })

  //       if (socketRecord) {
  //         this.appGateway.server.to(socketRecord.socketId).emit(WS_EVENTS.ORDER_STATUS_UPDATED, {
  //           message: 'Đơn hàng đã được tạo thành công',
  //           orderId: order.id,
  //           status: order.status,
  //           createdAt: order.createdAt,
  //           timestamp: new Date().toISOString(),
  //         })
  //       }
  //       return order
  //     })
  //   } catch (error) {
  //     console.log('[ERROR]', error)
  //     throw error
  //   }
  // }
  async CreateOrdersForUser({
    userId,
    tableNodeId,
    orderItems,
    createdById,
    depositAmount,
    reservationId,
    tx,
  }: {
    userId: number
    orderItems: CreateNewOrderType
    tableNodeId: number
    createdById?: number
    depositAmount?: number
    reservationId: number
    tx: Prisma.TransactionClient
  }): Promise<OrderResType> {
    /** Phần đã trừ trên Redis — trả lại nếu transaction (của caller) không commit. */
    let deductedForRevert: { ingredientId: number; quantity: number }[] = []
    try {
      const checkAndDeductStock = await this.validateIngredientByLuaBeforeCreateOrder(orderItems)
      deductedForRevert = checkAndDeductStock.deducted ?? []

      const user = await tx.user.findUnique({
        where: {
          id: Number(userId),
          deletedAt: null,
        },
      })

      if (!user) {
        throw new Error('Không tìm thấy người dùng')
      }

      /**
       * Đơn đặt trước là của khách đã đặt bàn, nên hồ sơ khách lấy từ chính lượt đặt bàn đó
       * (reservation.repo tạo/gộp hồ sơ trong cùng transaction). Gắn ngay tại đây để mọi báo cáo
       * khách đọc thẳng `Order.customerId`, không phải join qua Reservation mỗi lần.
       */
      const booking = await tx.reservation.findUnique({
        where: { id: reservationId },
        select: { customerId: true, tableNodeId: true },
      })

      /**
       * Bỏ qua cổng `RESERVED` chỉ đúng cho đơn của CHÍNH lượt đặt bàn đang giữ cái bàn đó. Lượt
       * không tồn tại, hoặc đơn trỏ sang bàn khác, thì vẫn đi qua cổng thường — nếu không, ai gọi
       * được hàm này với một `reservationId` bất kỳ là mở được cổng cho mọi bàn.
       */
      const ownsSlot = booking?.tableNodeId === tableNodeId

      const table = await this.validateTableBeforeCreateOrder({
        tableNodeId,
        tx,
        ...(ownsSlot ? { slotOwner: 'reservation' as const } : {}),
      })

      const skuPromises = await this.validateSku({
        orderItems,
        tx,
      })

      const validatedSkus = await Promise.all(skuPromises)

      const money = computeOrderMoney({
        lines: validatedSkus.map((item) => ({
          price: item.sku.price,
          quantity: item.quantity,
          taxRate: item.sku.product.taxRate,
        })),
        taxRate: table.taxRate,
        serviceChargeRate: table.serviceChargeRate,
        pricesIncludeTax: table.pricesIncludeTax,
      })
      // Dat coc: so tien can thu la tien coc, con grandTotal van la gia tri don
      const amountToPay = depositAmount ? depositAmount : money.grandTotal

      const payment = await tx.payment.create({
        data: {
          status: PaymentStatus.PENDING,
          amount: amountToPay,
          branchId: table.branchId,
        },
      })

      const order = await tx.order.create({
        data: {
          userId,
          customerId: booking?.customerId ?? null,
          status: OrderStatus.PENDING,
          type: TypeToOrderStatus.RESERVATION,
          tableNodeId: table.id,
          branchId: table.branchId,
          subtotal: money.subtotal,
          discountTotal: money.discountTotal,
          serviceChargeRate: money.serviceChargeRate,
          serviceChargeAmount: money.serviceChargeAmount,
          taxRate: money.taxRate,
          pricesIncludeTax: table.pricesIncludeTax,
          taxTotal: money.taxTotal,
          tipAmount: money.tipAmount,
          grandTotal: money.grandTotal,
          items: {
            create: validatedSkus.map((item) => ({
              skuValue: item.sku.value,
              image: item.sku.product.images[0] ?? '',
              productName: item.sku.product.name,
              quantity: item.quantity,
              sku: { connect: { id: item.sku.id } },
              skuPrice: item.sku.price,
              taxRate: item.sku.product.taxRate,
              productTranslations: item.sku.product.productTranslations.filter((t) => t.languageId === 'vi'),
              product: { connect: { id: item.sku.productId } },
            })),
          },
          paymentId: payment.id,
          createdById: createdById ?? null,
          reservationId,
        },
        include: {
          tableNode: {
            select: { name: true },
          },
          user: {
            omit: { totpSecret: true },
          },
          items: {
            include: {
              product: {
                include: {
                  productSKUSnapshots: true,
                },
              },
            },
          },
        },
      })

      await this.inventoryQueue.add(
        Inventory_Queue,
        {
          orderId: order.id,
          updatedIngredients: checkAndDeductStock.updated,
          // Thiếu `deducted` ở nhánh này (đơn đặt bàn/preorder) ⇒ job không thể hoàn tác kho
          // khi DB lỗi hoặc đơn bị huỷ: kho mất hàng mà không có đơn.
          deducted: checkAndDeductStock.deducted ?? [],
          lowStockItems: checkAndDeductStock.lowStock || [],
        },
        {
          attempts: 3,
          backoff: { type: 'exponential', delay: 2000 },
          removeOnComplete: true,
          removeOnFail: true,
        },
      )

      this.appGateway.server.to(ManagerRoom).emit(WS_EVENTS.NEW_ORDER, order)

      const socketRecord = await this.prismaService.socket.findFirst({
        where: { userId },
      })

      if (socketRecord) {
        this.appGateway.server.to(socketRecord.socketId).emit(WS_EVENTS.ORDER_STATUS_UPDATED, {
          message: 'Đơn hàng đã được tạo thành công',
          orderId: order.id,
          status: order.status,
          createdAt: order.createdAt,
          timestamp: new Date().toISOString(),
        })
      }

      return toMoneyNumbers(order)
    } catch (error) {
      await this.revertDeductedStock(deductedForRevert)
      console.log('[ERROR]', error)
      throw error
    }
  }

  /**
   * Huỷ MỘT MÓN trong đơn đang mở (khách đổi ý, bếp báo hết nguyên liệu, gọi nhầm).
   *
   * Dòng bị huỷ KHÔNG bị xoá và KHÔNG bị trừ số lượng: nó ở lại với `voidedAt/voidReason` để đối
   * soát — hoá đơn nhỏ hơn số món khách gọi là chuyện phải giải trình được. Mọi chỗ tính tiền đều
   * lọc `voidedAt: null`, nên dòng đó hết được tính tiền ngay từ lần tính kế tiếp.
   *
   * Chặn ba trường hợp: đơn đã huỷ, đơn đã thu tiền (sửa tiền sau khi thu là lệch sổ), và dòng đã
   * huỷ trước đó (huỷ hai lần thì hoàn kho hai lần).
   */
  async voidOrderItem({
    orderId,
    itemId,
    reason,
    voidedById,
    actorRole,
    branchId,
  }: {
    orderId: number
    itemId: number
    reason: string
    voidedById: number
    actorRole?: string | null
    branchId?: number
  }): Promise<{ order: any; socketId: string; stockRestore: { ingredientId: number; quantity: number }[] }> {
    const trimmedReason = reason?.trim()
    if (!trimmedReason) {
      throw new BadRequestException('Error.VoidReasonRequired')
    }

    const resultPromise = this.prismaService.$transaction(async (tx) => {
      const current = await tx.order.findFirst({
        where: { id: orderId, ...(branchId ? { branchId } : {}) },
        select: {
          id: true,
          status: true,
          branchId: true,
          paymentId: true,
          discountTotal: true,
          taxRate: true,
          serviceChargeRate: true,
          // công tắc này là SNAPSHOT trên đơn: đọc ở chi nhánh sẽ đổi nghĩa tiền của đơn cũ
          pricesIncludeTax: true,
          grandTotal: true,
          items: {
            select: {
              id: true,
              skuId: true,
              productName: true,
              skuPrice: true,
              quantity: true,
              voidedAt: true,
              // đã gửi bếp chưa: huỷ món bếp ĐÃ thấy thì màn hình bếp phải bỏ dòng đó ngay
              sentToKitchenAt: true,
              // mức thuế snapshot của dòng: tính lại tiền phải ra đúng số cũ, kể cả đơn trộn mức
              taxRate: true,
            },
          },
          payment: { select: { status: true } },
        },
      })
      if (!current) throw new BadRequestException(`Không tìm thấy đơn #${orderId}`)
      if (current.status === OrderStatus.CANCELLED) {
        throw new BadRequestException('Error.OrderCancelledCannotChange')
      }
      const paymentStatus = current.payment?.status
      if (
        current.status === OrderStatus.PAID ||
        paymentStatus === PaymentStatus.SUCCESS ||
        paymentStatus === PaymentStatus.PARTIALLY_REFUNDED
      ) {
        throw new BadRequestException('Error.OrderAlreadyPaidCannotChangeMoney')
      }

      const item = current.items.find((row) => row.id === itemId)
      if (!item) throw new BadRequestException('Error.OrderItemNotFound')
      if (item.voidedAt) throw new BadRequestException('Error.OrderItemAlreadyVoided')

      const voidedAt = new Date()
      await tx.productSKUSnapshot.update({
        where: { id: itemId },
        data: { voidedAt, voidedById, voidReason: trimmedReason },
      })

      const remaining = current.items.filter((row) => row.id !== itemId && !row.voidedAt)
      const voidedAmount = new Prisma.Decimal(item.skuPrice).mul(item.quantity).toDecimalPlaces(2)
      const money = computeOrderMoney({
        lines: remaining.map((row) => ({ price: row.skuPrice, quantity: row.quantity, taxRate: row.taxRate })),
        discountTotal: current.discountTotal,
        taxRate: current.taxRate,
        serviceChargeRate: current.serviceChargeRate,
        pricesIncludeTax: current.pricesIncludeTax,
      })

      const updatedOrder = await tx.order.update({
        where: { id: orderId },
        data: {
          discountTotal: money.discountTotal,
          subtotal: money.subtotal,
          serviceChargeAmount: money.serviceChargeAmount,
          taxTotal: money.taxTotal,
          grandTotal: money.grandTotal,
          updatedById: voidedById,
        },
        include: {
          items: true,
          guest: true,
          tableNode: { select: { id: true, name: true } },
        },
      })

      // Tiền phải thu đi theo số món còn lại; khách chưa trả nên Payment PENDING còn sửa được.
      if (current.paymentId && paymentStatus === PaymentStatus.PENDING) {
        await tx.payment.update({ where: { id: current.paymentId }, data: { amount: money.grandTotal } })
      }

      await this.auditLogService.record(
        {
          actorId: voidedById,
          actorRole: actorRole ?? null,
          action: 'ORDER_ITEM_VOIDED',
          entityType: 'ORDER',
          entityId: orderId,
          before: {
            itemId,
            skuId: item.skuId,
            productName: item.productName,
            quantity: item.quantity,
            amount: voidedAmount.toString(),
            grandTotal: current.grandTotal.toString(),
          },
          after: {
            itemId,
            voidedAt: voidedAt.toISOString(),
            grandTotal: updatedOrder.grandTotal.toString(),
          },
          reason: trimmedReason,
          branchId: current.branchId,
        },
        tx,
      )

      // Nguyên liệu của món bị huỷ quay lại kho; chỉ món đó, không phải cả đơn.
      const stockRestore = await this.computeOrderIngredientUsage(tx, [{ skuId: item.skuId, quantity: item.quantity }])

      return {
        order: updatedOrder,
        stockRestore,
        branchId: current.branchId,
        // Bếp chưa thấy món đó thì không ai phải dọn; đã thấy rồi thì phải phát sự kiện bỏ dòng
        kitchenSent: Boolean(item.sentToKitchenAt),
      }
    })

    const { order, stockRestore, branchId: voidedBranchId, kitchenSent } = await resultPromise
    if (stockRestore.length > 0) {
      await this.revertDeductedStock(stockRestore)
    }

    // Huỷ món đã gửi bếp: màn hình bếp bỏ dòng ngay, không đợi tải lại (yêu cầu của ticket #11)
    if (kitchenSent) {
      this.appGateway.server?.to(branchRoom(voidedBranchId)).emit(WS_EVENTS.KITCHEN_ITEM_VOIDED, {
        orderId,
        branchId: voidedBranchId,
        itemId,
      })
    }

    const guestId = order.guest?.id
    const socketRecord = guestId
      ? await this.prismaService.socket.findFirst({ where: { guestId } })
      : null
    if (socketRecord) {
      this.appGateway.server.to(socketRecord.socketId).emit(WS_EVENTS.ORDER_STATUS_UPDATED, {
        message: 'Một món trong đơn đã được huỷ',
        order,
      })
    }

    return { order, socketId: socketRecord?.socketId ?? '', stockRestore }
  }

  async updateOrder({
    data,
    updatedById,
    actorRole,
    branchId,
  }: {
    data: UpdateOrderType & { orderId: number }
    updatedById: number
    actorRole?: string | null
    /** Chi nhánh của người gọi (`undefined` = ADMIN): chặn sửa đơn của chi nhánh khác. */
    branchId?: number
  }): Promise<UpdateOrderResType> {
    const { orderId, skuId, quantity, status, reason, discountTotal } = data
    if (quantity !== undefined && quantity !== null && !skuId) {
      throw new BadRequestException('Error.SkuRequiredWhenChangingQuantity')
    }
    // Chốt chặn thứ 2: "đã trả tiền" chỉ được đặt qua luồng thanh toán (xem UpdateOrderSchema).
    // Nếu chỉ dựa vào schema, ai đó nới enum ra là lỗ hổng mở lại mà không ai nhớ vì sao.
    // (status đã bị schema loại, so sánh qua string để giữ chốt chặn runtime nếu schema bị nới)
    const nextStatus = String(status)
    if (nextStatus === OrderStatus.PAID || nextStatus === OrderStatus.COMPLETED) {
      throw new BadRequestException('Error.OrderStatusChangedOnlyByPayment')
    }
    const cancelled = status === OrderStatus.CANCELLED
    // Huỷ đơn / hoàn tiền mà không có lý do thì không giải trình được gì (ticket #10)
    if (cancelled && !reason?.trim()) {
      throw new BadRequestException('Error.CancelReasonRequired')
    }

    try {
      const resultPromise = this.prismaService.$transaction(async (tx) => {
        const current = await tx.order.findFirst({
          where: { id: orderId, ...(branchId ? { branchId } : {}) },
          select: {
            id: true,
            status: true,
            branchId: true,
            paymentId: true,
            voucherSnapshotId: true,
            discountTotal: true,
            subtotal: true,
            grandTotal: true,
            taxRate: true,
            serviceChargeRate: true,
            pricesIncludeTax: true,
            items: {
              select: { skuId: true, skuPrice: true, quantity: true, voidedAt: true, taxRate: true },
            },
            payment: { select: { status: true } },
          },
        })
        if (!current) throw new BadRequestException(`Không tìm thấy đơn #${orderId}`)

        // ---- ma trận trạng thái: chỉ đi theo cạnh có trong bảng, không nhảy cóc/hồi sinh ----
        if (status && status !== current.status && !ALLOWED_TRANSITIONS[current.status]?.includes(status)) {
          throw new BadRequestException('Error.InvalidStatusTransition')
        }

        const paymentStatus = current.payment?.status
        const isPaid = paymentStatus === PaymentStatus.SUCCESS || paymentStatus === PaymentStatus.PARTIALLY_REFUNDED
        /**
         * Huỷ đơn KHÔNG phải thao tác sửa món: khách trả món thì đơn chết, mọi con số đã chốt và
         * được đảo bằng bút toán. Nên `quantity`/`discountTotal` client gửi kèm (cùng một DTO, FE
         * gửi nguyên form) bị bỏ qua thay vì kích hoạt chốt chặn "đơn đã thu không đổi được tiền".
         *
         * Trước đây chốt chặn so theo **sự có mặt** của `quantity`, mà DTO lại bắt buộc `quantity`,
         * nên huỷ một đơn đã thu luôn trả 400 — nhánh hoàn tiền của BE không có đường nào gọi tới.
         */
        const quantityChanged = quantity !== undefined && quantity !== null && !cancelled
        const newDiscount =
          discountTotal === undefined ? current.discountTotal : new Prisma.Decimal(discountTotal)
        const discountChanged = !newDiscount.equals(current.discountTotal)

        /**
         * Đơn đã thu tiền thì KHÔNG được đổi số lượng/giảm giá: sửa tại chỗ sẽ làm
         * `Order.grandTotal` lệch `Payment.amount` lệch sổ cái, mà không có bút toán đảo nào.
         * Muốn đổi: huỷ (có hoàn tiền) rồi tạo đơn mới.
         */
        if (isPaid && (quantityChanged || discountChanged)) {
          throw new BadRequestException('Error.OrderAlreadyPaidCannotChangeMoney')
        }

        if (quantityChanged) {
          // Chỉ sửa dòng CÒN SỐNG: dòng đã huỷ món không được hồi sinh bằng cách đổi số lượng.
          await tx.productSKUSnapshot.updateMany({
            where: { orderId, skuId, voidedAt: null },
            data: { quantity },
          })
        }

        /**
         * Dòng đã huỷ món KHÔNG được tính tiền — kể cả khi ai đó đổi số lượng của món khác
         * trên cùng đơn. Bỏ `voidedAt` ở đây là hoá đơn tự cộng lại phần khách đã huỷ.
         */
        const nextItems = current.items
          .filter((item) => !item.voidedAt)
          .map((item) => ({
            skuId: item.skuId,
            price: item.skuPrice,
            taxRate: item.taxRate,
            quantity: quantityChanged && item.skuId === skuId ? quantity! : item.quantity,
          }))

        // ---- tiền: tính lại TỪ SỐ LIỆU MỚI, không chỉ khi đổi giảm giá (ADR 0001 D6) ----
        let moneyUpdate: Record<string, Prisma.Decimal> = {}
        if (quantityChanged || discountChanged) {
          const money = computeOrderMoney({
            lines: nextItems.map((item) => ({ price: item.price, quantity: item.quantity, taxRate: item.taxRate })),
            discountTotal: newDiscount,
            taxRate: current.taxRate,
            serviceChargeRate: current.serviceChargeRate,
            pricesIncludeTax: current.pricesIncludeTax,
          })
          moneyUpdate = {
            discountTotal: money.discountTotal,
            subtotal: money.subtotal,
            serviceChargeAmount: money.serviceChargeAmount,
            taxTotal: money.taxTotal,
            grandTotal: money.grandTotal,
          }
          // Chỉ đổi số tiền phải thu khi khách chưa trả; đã trả thì đã chặn ở trên.
          if (current.paymentId && paymentStatus === PaymentStatus.PENDING) {
            await tx.payment.update({
              where: { id: current.paymentId },
              data: { amount: money.grandTotal },
            })
          }
        }

        const updatedOrder = await tx.order.update({
          where: {
            id: orderId,
          },
          data: {
            status,
            updatedById,
            ...moneyUpdate,
          },
          include: {
            items: {
              include: {
                product: {
                  include: {
                    productSKUSnapshots: true,
                  },
                },
              },
            },
            guest: true,
            tableNode: {
              select: {
                id: true,
                name: true,
              },
            },
          },
        })

        // ---- audit trong CÙNG transaction: huỷ đơn rollback thì nhật ký cũng rollback ----
        if (cancelled && current.status !== OrderStatus.CANCELLED) {
          await this.auditLogService.record(
            {
              actorId: updatedById,
              actorRole: actorRole ?? null,
              action: 'ORDER_CANCELLED',
              entityType: 'ORDER',
              entityId: orderId,
              before: { status: current.status, grandTotal: current.grandTotal.toString() },
              after: { status, grandTotal: updatedOrder.grandTotal.toString() },
              reason: reason?.trim(),
              branchId: current.branchId,
            },
            tx,
          )
        }

        if (discountChanged) {
          await this.auditLogService.record(
            {
              actorId: updatedById,
              actorRole: actorRole ?? null,
              action: 'ORDER_DISCOUNT_CHANGED',
              entityType: 'ORDER',
              entityId: orderId,
              before: {
                discountTotal: current.discountTotal.toString(),
                grandTotal: current.grandTotal.toString(),
              },
              after: {
                discountTotal: updatedOrder.discountTotal.toString(),
                grandTotal: updatedOrder.grandTotal.toString(),
              },
              reason: reason?.trim() || null,
              branchId: current.branchId,
            },
            tx,
          )
        }

        /**
         * Huỷ đơn: (1) đơn đã thu tiền ⇒ ghi bút toán đảo + đánh dấu Payment REFUNDED, (2) hoàn
         * nguyên liệu đã trừ. Trước đây chỉ đổi `status` + ghi audit: sổ cái vẫn ghi doanh thu của
         * đơn đã huỷ, và kho mất nguyên liệu vĩnh viễn.
         */
        let stockRestore: { ingredientId: number; quantity: number }[] = []
        if (cancelled && current.status !== OrderStatus.CANCELLED) {
          // Nhả lượt voucher đã giữ lúc tạo đơn — nếu không, hạn mức bị tiêu vĩnh viễn cho đơn huỷ.
          if (current.voucherSnapshotId) {
            const snapshot = await tx.voucherSnapshot.findUnique({
              where: { id: current.voucherSnapshotId },
              select: { voucherId: true },
            })
            if (snapshot) {
              await tx.voucher.updateMany({
                where: { id: snapshot.voucherId, usedCount: { gt: 0 } },
                data: { usedCount: { decrement: 1 } },
              })
            }
          }
          if (isPaid && current.paymentId) {
            await this.refundPaidOrder(tx, {
              orderId,
              paymentId: current.paymentId,
              branchId: current.branchId,
              updatedById,
              reason: reason?.trim() || 'Huỷ đơn đã thanh toán',
            })
          }
          // Trả lại điểm khách đã dùng cho đơn này: đơn huỷ mà điểm vẫn bị trừ thì khách mất hai
          // lần (mất bữa, mất điểm). Không xoá dòng — đánh dấu void để còn đối soát về sau.
          await tx.pointRedemption.updateMany({
            where: { orderId, voidedAt: null },
            data: { voidedAt: new Date() },
          })
          stockRestore = await this.computeOrderIngredientUsage(tx, nextItems)
        }

        return { order: updatedOrder, stockRestore }
      })

      const { order: result, stockRestore } = await resultPromise

      // Hoàn tồn kho trên Redis SAU khi DB đã commit: Lua không nằm trong transaction Prisma.
      if (stockRestore.length > 0) {
        await this.revertDeductedStock(stockRestore)
      }

      if (!result.guest?.id) {
        return {
          order: result,
          socketId: '',
        } as any
      }
      const socketRecord = await this.prismaService.socket.findFirst({
        where: {
          guestId: result.guest!.id,
        },
      })

      if (socketRecord) {
        this.appGateway.server.to(socketRecord.socketId).emit(WS_EVENTS.ORDER_STATUS_UPDATED, {
          message: 'Trạng thái đơn hàng đã được cập nhật',
          order: result,
        })
      }

      return {
        order: result,
        socketId: socketRecord?.socketId || '',
      } as any
    } catch (error) {
      console.log(error)
      throw error
    }
  }

  /**
   * Trả bàn về TRỐNG khi và chỉ khi không còn ai ngồi: không còn đơn sống (kể cả `COMPLETED`
   * chưa thu) và không còn khách nào trong phiên.
   *
   * Dùng chung cho chuyển bàn và gộp đơn — cả hai đều là "dời đơn ra khỏi bàn". Nếu mỗi bên tự
   * viết thì một bên sẽ quên `COMPLETED`, và đường đó thành lỗ hổng đóng bàn đang chờ thu tiền.
   *
   * Trả `true` khi bàn vừa được trả về trống, `false` khi còn người hoặc bàn vốn đã trống.
   */
  private async releaseTableIfEmpty(
    tx: PrismaTransaction,
    { tableNodeId, updatedById }: { tableNodeId: number; updatedById: number },
  ): Promise<boolean> {
    const [liveOrders, guests] = await Promise.all([
      tx.order.count({
        where: {
          tableNodeId,
          deletedAt: null,
          status: {
            in: [
              OrderStatus.PENDING,
              OrderStatus.CONFIRMED,
              OrderStatus.PREPARING,
              OrderStatus.READY,
              OrderStatus.COMPLETED,
            ],
          },
        },
      }),
      tx.guest.count({ where: { tableNodeId, deletedAt: null } }),
    ])
    if (liveOrders > 0 || guests > 0) return false

    const released = await tx.tableNode.updateMany({
      where: { id: tableNodeId, openedAt: { not: null } },
      data: { status: TableStatus.AVAILABLE, openedAt: null, openedById: null, updatedById },
    })
    return released.count === 1
  }

  /**
   * Chuyển đơn sang bàn khác — nghiệp vụ thu ngân VN ("khách đổi bàn"). Trước đây phải làm bằng
   * "huỷ đơn + tạo lại": mất số món đã báo bếp, mất giờ vào bàn, và hoá đơn cũ vẫn nằm trong sổ.
   * Ở đây chỉ đổi CHỖ NGỒI, không động vào một đồng nào của đơn.
   *
   * Bất biến:
   *  - bàn đích phải đang TRỐNG và CÙNG CHI NHÁNH với đơn. Chiếm bàn bằng `updateMany` với điều
   *    kiện nằm trong WHERE, nên hai thu ngân chuyển cùng lúc về một bàn thì đúng một người thắng.
   *  - đơn đã thu tiền hoặc đã huỷ thì không chuyển: tiền đã chốt theo đơn, chỗ ngồi không còn
   *    nghĩa. Đơn không gắn bàn (mang về / giao đi) cũng không có gì để chuyển.
   *  - bàn cũ chỉ trả về trống khi KHÔNG còn đơn sống và KHÔNG còn khách nào khác: đóng bàn còn
   *    người ngồi là đuổi khách của bàn đó ra khỏi phiên, họ mất quyền gọi món.
   *  - bàn cũ còn đơn `COMPLETED` chưa thu cũng KHÔNG đóng — nếu không, chuyển bàn thành đường
   *    vòng để đóng bàn đang có đơn chờ thu, đúng thứ `closeTable` đang chặn.
   */
  async transferTable({
    orderId,
    tableNodeId,
    reason,
    updatedById,
    actorRole,
    branchId,
  }: {
    orderId: number
    tableNodeId: number
    reason?: string
    updatedById: number
    actorRole?: string | null
    /** Chi nhánh của người gọi (`undefined` = ADMIN): chặn chuyển đơn của chi nhánh khác. */
    branchId?: number
  }): Promise<TransferOrderTableResType> {
    try {
      const result = await this.prismaService.$transaction(async (tx) => {
        const current = await tx.order.findFirst({
          where: { id: orderId, deletedAt: null, ...(branchId ? { branchId } : {}) },
          select: {
            id: true,
            status: true,
            branchId: true,
            tableNodeId: true,
            guestId: true,
            payment: { select: { status: true } },
            tableNode: { select: { id: true, name: true } },
          },
        })
        if (!current) throw new BadRequestException(`Không tìm thấy đơn #${orderId}`)

        if (current.status === OrderStatus.CANCELLED) {
          throw new BadRequestException('Error.OrderCancelledCannotChange')
        }
        const paymentStatus = current.payment?.status
        const moneySettled =
          paymentStatus === PaymentStatus.SUCCESS || paymentStatus === PaymentStatus.PARTIALLY_REFUNDED
        if (current.status === OrderStatus.PAID || moneySettled) {
          throw new BadRequestException('Error.OrderAlreadyPaidCannotChangeTable')
        }
        if (!current.tableNodeId) throw new BadRequestException('Error.OrderHasNoTable')
        if (current.tableNodeId === tableNodeId) throw new BadRequestException('Error.SameTableSelected')

        // ---- bàn đích: cùng chi nhánh, còn dùng được, đang trống ----
        const target = await tx.tableNode.findFirst({
          where: { id: tableNodeId, deletedAt: null, branchId: current.branchId },
          select: { id: true, name: true, status: true, openedAt: true },
        })
        if (!target) throw new BadRequestException('Error.TableNotFound')
        if (target.status === TableStatus.HIDE) throw new BadRequestException('Error.TableIsHidden')
        if (target.status === TableStatus.OUT_OF_SERVICE) {
          throw new BadRequestException('Error.TableBrokenOrUnavailable')
        }
        // Bàn đang chờ khách đặt trước tới: chiếm là mất lượt của họ. Không đọc cờ `RESERVED` —
        // cờ bật cho cả lượt tuần sau và tắt khi bàn được mở, nên nó vừa chặn oan vừa bỏ lọt
        // (ticket #04). Khách của lượt đã vào bàn (`CHECKED_IN`) không nằm trong nhóm chặn.
        const hold = await tx.reservation.findFirst({ where: activeHoldWhere(target.id), select: { id: true } })
        if (hold) throw new BadRequestException('Error.TargetTableReserved')
        if (target.openedAt || target.status === TableStatus.OCCUPIED) {
          throw new ConflictException('Error.TargetTableNotAvailable')
        }

        // ---- chiếm bàn đích: điều kiện trong WHERE nên nguyên tử, không cần khoá riêng ----
        const claimed = await tx.tableNode.updateMany({
          where: {
            id: tableNodeId,
            deletedAt: null,
            branchId: current.branchId,
            openedAt: null,
            // `RESERVED` nhận được: bàn có lượt cho khung giờ khác vẫn phục vụ khách vãng lai được.
            // Chỗ chặn thật là kiểm khung giờ đang chạy ở trên, không phải cái cờ này (ticket #04).
            status: { in: [TableStatus.AVAILABLE, TableStatus.RESERVED] },
          },
          data: {
            status: TableStatus.OCCUPIED,
            openedAt: new Date(),
            openedById: updatedById,
            updatedById,
          },
        })
        if (claimed.count === 0) throw new ConflictException('Error.TargetTableNotAvailable')

        // Phiên QR của khách phải đi theo đơn, nếu không khách gọi thêm món vẫn vào bàn cũ.
        if (current.guestId) {
          await tx.guest.updateMany({ where: { id: current.guestId }, data: { tableNodeId } })
        }

        const order = await tx.order.update({
          where: { id: orderId },
          data: { tableNodeId, updatedById },
          include: {
            items: {
              include: {
                product: {
                  include: {
                    productSKUSnapshots: true,
                  },
                },
              },
            },
            guest: true,
            tableNode: {
              select: {
                id: true,
                name: true,
              },
            },
          },
        })

        // ---- bàn cũ: chỉ trả về trống khi thật sự không còn ai ----
        // Đơn đã đổi `tableNodeId` ở trên, nên nó không còn được tính vào bàn cũ.
        const fromTableReleased = await this.releaseTableIfEmpty(tx, {
          tableNodeId: current.tableNodeId,
          updatedById,
        })

        // ---- audit trong CÙNG transaction: chuyển bàn rollback thì nhật ký cũng rollback ----
        await this.auditLogService.record(
          {
            actorId: updatedById,
            actorRole: actorRole ?? null,
            action: 'ORDER_TABLE_TRANSFERRED',
            entityType: 'ORDER',
            entityId: orderId,
            before: { tableNodeId: current.tableNodeId, tableName: current.tableNode?.name ?? null },
            after: { tableNodeId, tableName: target.name },
            reason: reason?.trim() || null,
            branchId: current.branchId,
          },
          tx,
        )

        return { order, guestId: current.guestId, fromTableReleased, tableName: target.name }
      })

      // Báo cho khách SAU khi commit: emit trước mà transaction rollback thì khách thấy bàn mới
      // trong khi đơn vẫn ở bàn cũ.
      const socketRecord = result.guestId
        ? await this.prismaService.socket.findFirst({ where: { guestId: result.guestId } })
        : null
      if (socketRecord) {
        this.appGateway.server.to(socketRecord.socketId).emit(WS_EVENTS.ORDER_STATUS_UPDATED, {
          message: 'Đơn của bạn đã được chuyển sang bàn khác',
          order: result.order,
        })
      }

      return {
        orderId: result.order.id,
        tableNodeId,
        tableName: result.tableName,
        fromTableReleased: result.fromTableReleased,
        socketId: socketRecord?.socketId || '',
      }
    } catch (error) {
      console.log('[ERROR.TRANSFER-TABLE]', error)
      throw error
    }
  }

  /**
   * Gộp đơn: dồn món của đơn nguồn sang đơn đích, đơn nguồn bị huỷ.
   *
   * Nghiệp vụ quầy VN: hai bàn nhập chung, hoặc bàn bên cạnh gọi thêm — khách trả một lần.
   * Trước đây phải "huỷ cả hai rồi gọi lại từ đầu": mất phần đã báo bếp, mất dấu vết.
   *
   * Bất biến:
   *  - Không gộp khi tiền đã CHỐT: đơn đã thu (kể cả thu một phần), hoặc đơn đã cấp phiếu.
   *    Phiếu đã in mang số tiền của đơn nguồn; gộp sau đó làm con số trên phiếu thành sai, mà
   *    sửa phiếu đã cấp thì phá chính nguyên tắc "phiếu là ảnh chụp tại thời điểm cấp".
   *  - Giảm giá / voucher / điểm đang treo trên đơn NGUỒN thì không gộp: chúng cấp cho đơn đó,
   *    dồn món sang đơn khác là mất phần khách đã được hưởng. Bỏ giảm giá ở đơn nguồn rồi gộp.
   *  - Chỉ dồn dòng CÒN SỐNG. Dòng đã huỷ món ở lại đơn nguồn: nó là dấu vết "gọi rồi huỷ" của
   *    đơn đó, dồn sang đơn khác thì phiếu khách kia có món họ không gọi.
   *  - Đơn nguồn bị huỷ bằng `updateMany` có điều kiện `status` đã đọc: hai thu ngân cùng gộp
   *    một đơn nguồn vào hai đơn khác thì đúng một người thắng, người kia 409.
   *  - Nguyên liệu đã trừ KHÔNG hoàn và bút toán giá vốn KHÔNG đảo: món vẫn được nấu và bán,
   *    chỉ là bán trên đơn đích. Ở mức chi nhánh sổ vẫn đúng; audit ghi cả hai mã đơn để đối soát.
   */
  async mergeOrders({
    sourceOrderId,
    targetOrderId,
    reason,
    updatedById,
    actorRole,
    branchId,
  }: {
    sourceOrderId: number
    targetOrderId: number
    reason?: string
    updatedById: number
    actorRole?: string | null
    /** Chi nhánh của người gọi (`undefined` = ADMIN): chặn gộp đơn của chi nhánh khác. */
    branchId?: number
  }): Promise<MergeOrdersResType> {
    if (sourceOrderId === targetOrderId) throw new BadRequestException('Error.SameOrderCannotMerge')

    try {
      const result = await this.prismaService.$transaction(async (tx) => {
        const orders = await tx.order.findMany({
          where: {
            id: { in: [sourceOrderId, targetOrderId] },
            deletedAt: null,
            ...(branchId ? { branchId } : {}),
          },
          select: {
            id: true,
            status: true,
            branchId: true,
            paymentId: true,
            tableNodeId: true,
            guestId: true,
            voucherSnapshotId: true,
            discountTotal: true,
            grandTotal: true,
            taxRate: true,
            serviceChargeRate: true,
            pricesIncludeTax: true,
            payment: { select: { status: true } },
            invoice: { select: { id: true } },
            pointRedemptions: { where: { voidedAt: null }, select: { id: true } },
            settlingPayments: { where: { status: PaymentStatus.SUCCESS }, select: { id: true } },
          },
        })
        const source = orders.find((order) => order.id === sourceOrderId)
        const target = orders.find((order) => order.id === targetOrderId)
        if (!source) throw new BadRequestException(`Không tìm thấy đơn #${sourceOrderId}`)
        if (!target) throw new BadRequestException(`Không tìm thấy đơn #${targetOrderId}`)

        /** Đơn đích phải còn MỞ: dồn món vào đơn bếp đã đóng thì món không ai làm. */
        const openStatuses: string[] = [
          OrderStatus.PENDING,
          OrderStatus.CONFIRMED,
          OrderStatus.PREPARING,
          OrderStatus.READY,
        ]

        if (source.status === OrderStatus.CANCELLED || target.status === OrderStatus.CANCELLED) {
          throw new BadRequestException('Error.OrderCancelledCannotMerge')
        }
        /**
         * Đã thu tiền (kể cả thu một phần) thì không gộp: cộng thêm món vào đơn đã trả là đổi
         * số tiền phải thu mà không có bút toán đảo nào — cùng lý do với chốt chặn `updateOrder`.
         */
        const isSettled = (order: (typeof orders)[number]) =>
          order.status === OrderStatus.PAID ||
          order.payment?.status === PaymentStatus.SUCCESS ||
          order.payment?.status === PaymentStatus.PARTIALLY_REFUNDED ||
          order.settlingPayments.length > 0
        if (isSettled(source) || isSettled(target)) {
          throw new BadRequestException('Error.OrderAlreadyPaidCannotMerge')
        }
        if (source.invoice || target.invoice) {
          throw new BadRequestException('Error.OrderHasInvoiceCannotMerge')
        }
        if (!openStatuses.includes(target.status)) {
          throw new BadRequestException('Error.TargetOrderNotOpen')
        }
        if (
          source.voucherSnapshotId ||
          source.pointRedemptions.length > 0 ||
          Number(source.discountTotal) > 0
        ) {
          throw new BadRequestException('Error.OrderDiscountCannotMerge')
        }

        // ---- huỷ đơn nguồn NGUYÊN TỬ: trạng thái đã đọc nằm trong WHERE ----
        const cancelledSource = await tx.order.updateMany({
          where: { id: sourceOrderId, status: source.status, deletedAt: null },
          data: { status: OrderStatus.CANCELLED, updatedById },
        })
        if (cancelledSource.count === 0) throw new ConflictException('Error.OrderChangedWhileMerging')

        const moved = await tx.productSKUSnapshot.updateMany({
          where: { orderId: sourceOrderId, voidedAt: null },
          data: { orderId: targetOrderId },
        })

        // ---- tiền đơn đích: tính lại từ TOÀN BỘ dòng còn sống (cũ + vừa dồn) ----
        const targetItems = await tx.productSKUSnapshot.findMany({
          where: { orderId: targetOrderId, voidedAt: null },
          select: { skuPrice: true, quantity: true, taxRate: true },
        })
        const money = computeOrderMoney({
          lines: targetItems.map((item) => ({ price: item.skuPrice, quantity: item.quantity, taxRate: item.taxRate })),
          discountTotal: target.discountTotal,
          taxRate: target.taxRate,
          serviceChargeRate: target.serviceChargeRate,
          pricesIncludeTax: target.pricesIncludeTax,
        })
        const merged = await tx.order.update({
          where: { id: targetOrderId },
          data: {
            discountTotal: money.discountTotal,
            subtotal: money.subtotal,
            serviceChargeAmount: money.serviceChargeAmount,
            taxTotal: money.taxTotal,
            grandTotal: money.grandTotal,
            updatedById,
          },
        })
        // Khách chưa trả thì số tiền phải thu phải khớp tổng mới; đã trả thì chặn ở trên rồi.
        if (target.paymentId && target.payment?.status === PaymentStatus.PENDING) {
          await tx.payment.update({
            where: { id: target.paymentId },
            data: { amount: money.grandTotal },
          })
        }

        // ---- bàn của đơn nguồn: cùng quy tắc với chuyển bàn ----
        const sourceTableReleased = source.tableNodeId
          ? await this.releaseTableIfEmpty(tx, { tableNodeId: source.tableNodeId, updatedById })
          : false

        await this.auditLogService.record(
          {
            actorId: updatedById,
            actorRole: actorRole ?? null,
            action: 'ORDER_MERGED',
            entityType: 'ORDER',
            entityId: sourceOrderId,
            before: {
              sourceOrderId,
              sourceStatus: source.status,
              sourceGrandTotal: source.grandTotal.toString(),
              targetOrderId,
              targetGrandTotal: target.grandTotal.toString(),
            },
            after: { targetGrandTotal: merged.grandTotal.toString(), movedLines: moved.count },
            reason: reason?.trim() || null,
            branchId: source.branchId,
          },
          tx,
        )

        return {
          sourceGuestId: source.guestId,
          targetGuestId: target.guestId,
          movedLines: moved.count,
          grandTotal: merged.grandTotal.toString(),
          sourceTableReleased,
        }
      })

      /**
       * Báo cho cả hai phía SAU khi commit. Hiện app khách chưa đăng ký event này nên nó chỉ là
       * tín hiệu cho client WS đang mở; đơn đổi ở lần tải lại. Cố tình KHÔNG gửi kèm `order`:
       * gửi đơn đích cho khách của đơn nguồn là đưa hoá đơn của bàn khác cho họ xem.
       */
      const affected = [result.sourceGuestId, result.targetGuestId].filter(
        (guestId): guestId is number => guestId != null && guestId !== 0,
      )
      if (affected.length > 0) {
        const sockets = await this.prismaService.socket.findMany({
          where: { guestId: { in: affected } },
          select: { socketId: true, guestId: true },
        })
        for (const socket of sockets) {
          this.appGateway.server.to(socket.socketId).emit(WS_EVENTS.ORDER_STATUS_UPDATED, {
            message:
              socket.guestId === result.sourceGuestId
                ? 'Đơn của bạn đã được gộp sang bàn khác'
                : 'Đơn của bạn vừa được cộng thêm món từ bàn khác',
            sourceOrderId,
            targetOrderId,
          })
        }
      }

      return {
        sourceOrderId,
        targetOrderId,
        movedLines: result.movedLines,
        grandTotal: result.grandTotal,
        sourceTableReleased: result.sourceTableReleased,
      }
    } catch (error) {
      console.log('[ERROR.MERGE-ORDERS]', error)
      throw error
    }
  }
}
