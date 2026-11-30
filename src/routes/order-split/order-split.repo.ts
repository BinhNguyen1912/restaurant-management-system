import { BadRequestException, ConflictException, ForbiddenException, Injectable } from '@nestjs/common'
import { OrderStatus as PrismaOrderStatus, Prisma } from '@prisma/client'

import { OrderStatus, PaymentMethod, PaymentStatus } from '@/shared/constants/order.constant'
import { resolveBranchIdByGuest } from '@/shared/service/branch.resolver'
import { AuditLogService } from '@/shared/service/audit-log.service'
import { CogsService } from '@/shared/service/cogs.service'
import { LedgerPostingService } from '@/shared/service/ledger-posting.service'
import { PrismaService } from '@/shared/service/prisma.service'
import { buildOrderLedgerLines } from '@/shared/service/order-ledger-lines'
import { buildSplitParts, SplitMode, SplitOrderInput } from '@/shared/service/order-split'
import { CreateOrderSplitType } from '@/routes/order-split/order-split.model'

/**
 * Tách hoá đơn (ticket #05, F4).
 *
 * Bốn quyết định ở đây:
 *
 * 1. **Hoá đơn = các đơn còn mở của khách đang ngồi**, nhưng đơn vị ghi sổ và in phiếu vẫn là từng
 *    `Order`. Mỗi phần tách giữ phân bổ tiền theo từng đơn, và khi thu phần đó thì mỗi đơn nhận một
 *    `Payment` riêng — dùng lại `buildOrderLedgerLines` + `postEntry` của đường thu tiền cũ, không
 *    dựng đường tiền thứ hai.
 * 2. **Chỉ tách khi chưa thu đồng nào.** Đơn đã có tiền vào (kể cả cọc) thì thu nốt như cũ: cọc là
 *    một khoản nợ đã nhận, chia nó cho các phần là phải chọn xem phần nào "ăn" cọc — một quyết định
 *    nghiệp vụ không có trong vé này, và đoán sai thì doanh thu bị ghi hai lần.
 * 3. **Thu một phần là khoá phần đó trước** (`updateMany` với `status: PENDING`), nên hai thu ngân
 *    bấm cùng lúc thì đúng một người thắng, người kia nhận 409. Đây là chỗ chặn "thu lại phần đã
 *    tách" — không dựa vào việc FE khoá nút.
 * 4. **Đơn chỉ chuyển PAID khi MỌI phần đã thu**, trong cùng transaction với lần thu cuối: không có
 *    trạng thái trung gian "đơn đã trả tiền nhưng hoá đơn còn phần chưa thu".
 */
@Injectable()
export class OrderSplitRepo {
  constructor(
    private readonly prismaService: PrismaService,
    private readonly ledgerPosting: LedgerPostingService,
    private readonly cogsService: CogsService,
    private readonly auditLogService: AuditLogService,
  ) {}

  /** Trạng thái đơn còn thu tiền được — cùng danh sách với `payOrdersByGuest`. */
  private readonly openStatuses: PrismaOrderStatus[] = [
    OrderStatus.PENDING as PrismaOrderStatus,
    OrderStatus.CONFIRMED as PrismaOrderStatus,
    OrderStatus.PREPARING as PrismaOrderStatus,
    OrderStatus.READY as PrismaOrderStatus,
  ]

  async create({
    body,
    createdById,
    actorRole,
    branchId,
  }: {
    body: CreateOrderSplitType
    createdById: number
    actorRole?: string | null
    /** Chi nhánh của người gọi (`undefined` = ADMIN) */
    branchId?: number
  }) {
    const guestBranchId = await resolveBranchIdByGuest(this.prismaService, body.guestId)
    if (branchId && guestBranchId !== branchId) throw new BadRequestException('Error.GuestNotInYourBranch')

    const guest = await this.prismaService.guest.findFirst({
      where: { id: body.guestId, deletedAt: null },
      select: { id: true, name: true },
    })
    if (!guest) throw new BadRequestException('Error.NotFoundGuest')

    const alreadyOpen = await this.prismaService.orderSplit.findFirst({
      where: { guestId: guest.id, status: 'OPEN' },
      select: { id: true },
    })
    if (alreadyOpen) throw new BadRequestException('Error.OrderSplitAlreadyOpen')

    const orders = await this.prismaService.order.findMany({
      where: {
        guestId: guest.id,
        deletedAt: null,
        branchId: guestBranchId,
        status: { in: this.openStatuses },
      },
      select: {
        id: true,
        subtotal: true,
        discountTotal: true,
        serviceChargeAmount: true,
        taxTotal: true,
        tipAmount: true,
        grandTotal: true,
        pricesIncludeTax: true,
        payment: { select: { status: true } },
        settlingPayments: { where: { status: PaymentStatus.SUCCESS }, select: { id: true } },
        invoice: { select: { id: true } },
        items: {
          where: { voidedAt: null },
          select: { id: true, productName: true, skuValue: true, quantity: true, skuPrice: true },
          orderBy: { id: 'asc' },
        },
      },
      orderBy: { id: 'asc' },
    })

    if (orders.length === 0) throw new BadRequestException('Error.SplitNoOrders')
    if (orders.some((order) => order.invoice)) throw new BadRequestException('Error.SplitOrderHasInvoice')
    // Đã thu đồng nào thì không tách: xem quyết định 2 ở đầu file.
    if (orders.some((order) => order.payment?.status !== PaymentStatus.PENDING || order.settlingPayments.length > 0)) {
      throw new BadRequestException('Error.SplitOrderAlreadyCollected')
    }

    const inputs: SplitOrderInput[] = orders.map((order) => ({
      orderId: order.id,
      subtotal: order.subtotal,
      discountTotal: order.discountTotal,
      serviceChargeAmount: order.serviceChargeAmount,
      taxTotal: order.taxTotal,
      grandTotal: order.grandTotal,
      pricesIncludeTax: order.pricesIncludeTax,
      tipAmount: order.tipAmount,
      lines: order.items.map((item) => ({ itemId: item.id, quantity: item.quantity, price: item.skuPrice })),
    }))

    let parts: ReturnType<typeof buildSplitParts>
    try {
      parts = buildSplitParts({
        orders: inputs,
        mode: body.mode as SplitMode,
        selections: body.selections,
        partCount: body.partCount,
      })
    } catch (error) {
      // Lỗi của module thuần là `Error.*` — đúng dạng khoá dịch của API
      if (error instanceof Error && error.message.startsWith('Error.')) throw new BadRequestException(error.message)
      throw error
    }

    const totalAmount = inputs.reduce((sum, order) => sum.add(new Prisma.Decimal(order.grandTotal)), new Prisma.Decimal(0))
    const itemSnapshot = new Map(
      orders.flatMap((order) =>
        order.items.map((item) => [
          item.id,
          { productName: item.productName, skuValue: item.skuValue, unitPrice: item.skuPrice },
        ] as const),
      ),
    )

    const split = await this.prismaService.$transaction(async (tx) => {
      const created = await tx.orderSplit.create({
        data: {
          branchId: guestBranchId,
          guestId: guest.id,
          mode: body.mode,
          partCount: parts.length,
          totalAmount,
          createdById,
        },
        select: { id: true },
      })

      for (const part of parts) {
        await tx.orderSplitPart.create({
          data: {
            splitId: created.id,
            partIndex: part.index,
            amount: part.amount,
            allocations: part.orders.map((cell) => ({
              orderId: cell.orderId,
              subtotal: cell.subtotal.toString(),
              discountTotal: cell.discountTotal.toString(),
              serviceChargeAmount: cell.serviceChargeAmount.toString(),
              taxTotal: cell.taxTotal.toString(),
              grandTotal: cell.grandTotal.toString(),
              lines:
                cell.lines?.map((line) => {
                  const snapshot = itemSnapshot.get(line.itemId)
                  return {
                    itemId: line.itemId,
                    productName: snapshot?.productName ?? '',
                    skuValue: snapshot?.skuValue ?? '',
                    quantity: line.quantity,
                    // giá/tiền là SNAPSHOT tại lúc tách: đổi menu sau đó không làm sai phiếu đã in
                    unitPrice: (snapshot?.unitPrice ?? new Prisma.Decimal(0)).toString(),
                    amount: (snapshot?.unitPrice ?? new Prisma.Decimal(0)).mul(line.quantity).toString(),
                  }
                }) ?? null,
            })) as unknown as Prisma.InputJsonValue,
          },
        })
      }

      await this.auditLogService.record(
        {
          actorId: createdById,
          actorRole: actorRole ?? null,
          action: 'ORDER_SPLIT_CREATED',
          entityType: 'ORDER_SPLIT',
          entityId: created.id,
          before: null,
          after: {
            guestId: guest.id,
            mode: body.mode,
            partCount: parts.length,
            totalAmount: totalAmount.toString(),
            orderIds: orders.map((order) => order.id),
          },
        },
        tx,
      )

      return created
    })

    return this.getById(split.id, branchId)
  }

  async getById(splitId: number, branchId?: number) {
    const split = await this.prismaService.orderSplit.findFirst({
      where: { id: splitId, ...(branchId ? { branchId } : {}) },
      select: {
        id: true,
        branchId: true,
        guestId: true,
        mode: true,
        partCount: true,
        totalAmount: true,
        status: true,
        createdAt: true,
        completedAt: true,
        guest: { select: { name: true } },
        parts: {
          select: {
            id: true,
            partIndex: true,
            amount: true,
            status: true,
            paidAt: true,
            allocations: true,
            paymentRefs: true,
          },
          orderBy: { partIndex: 'asc' },
        },
      },
    })
    if (!split) throw new BadRequestException('Error.OrderSplitNotFound')
    return split
  }

  /**
   * Kế hoạch tách đang mở của một khách. Trả về ĐÚNG hình dạng của `getById` (kèm `parts`): màn hình
   * thu tiền dựng danh sách phần từ chính kết quả này, nên trả thiếu `parts` là màn hình không có gì
   * để bấm — đúng lỗi đã lọt qua e2e và chỉ lộ ra ở lượt bấm thật.
   */
  async findOpenByGuest(guestId: number, branchId?: number) {
    // Lấy cả kế hoạch VỪA HOÀN TẤT (trong 24h): thu xong phần cuối là đơn chuyển PAID, nhưng thu
    // ngân vẫn phải in được phiếu của từng phần. Chỉ trả kế hoạch mở hoặc vừa xong, không trả lịch
    // sử xa — bàn mới của cùng khách phải bắt đầu từ trạng thái trắng.
    const split = await this.prismaService.orderSplit.findFirst({
      where: {
        guestId,
        status: { in: ['OPEN', 'COMPLETED'] },
        createdAt: { gte: new Date(Date.now() - 24 * 60 * 60 * 1000) },
        ...(branchId ? { branchId } : {}),
      },
      orderBy: { id: 'desc' },
      select: { id: true, status: true },
    })
    if (!split) return null
    return this.getById(split.id, branchId)
  }

  /**
   * Thu MỘT phần. Mỗi đơn trong phân bổ nhận một `Payment` riêng + một bút toán riêng, nên báo cáo
   * doanh thu và đối soát vẫn ghép được theo đơn như trước.
   */
  async payPart({
    splitId,
    partIndex,
    updatedById,
    actorRole,
    branchId,
    note,
  }: {
    splitId: number
    partIndex: number
    updatedById: number
    actorRole?: string | null
    branchId?: number
    note?: string
  }) {
    await this.prismaService.$transaction(async (tx) => {
      const split = await tx.orderSplit.findFirst({
        where: { id: splitId, ...(branchId ? { branchId } : {}) },
        select: { id: true, branchId: true, guestId: true, partCount: true, status: true, totalAmount: true },
      })
      if (!split) throw new BadRequestException('Error.OrderSplitNotFound')
      if (split.status !== 'OPEN') throw new BadRequestException('Error.OrderSplitNotOpen')

      const part = await tx.orderSplitPart.findFirst({
        where: { splitId, partIndex },
        select: { id: true, amount: true, status: true, allocations: true },
      })
      if (!part) throw new BadRequestException('Error.OrderSplitPartNotFound')

      /**
       * KHOÁ Ở ĐÂY, trước khi tạo đồng tiền nào: hai lần bấm cùng lúc thì chỉ một `updateMany` khớp
       * một dòng. Đây là chỗ duy nhất quyết định "phần này đã thu chưa".
       */
      const locked = await tx.orderSplitPart.updateMany({
        where: { id: part.id, status: 'PENDING' },
        data: { status: 'PAID', paidAt: new Date() },
      })
      if (locked.count === 0) throw new ConflictException('Error.SplitPartAlreadyPaid')

      const allocations = part.allocations as unknown as {
        orderId: number
        subtotal: string
        discountTotal: string
        serviceChargeAmount: string
        taxTotal: string
        grandTotal: string
      }[]

      const paymentRefs: { orderId: number; paymentId: number }[] = []

      for (const cell of allocations) {
        const amount = new Prisma.Decimal(cell.grandTotal)
        if (amount.lessThanOrEqualTo(0)) continue

        const order = await tx.order.findUniqueOrThrow({
          where: { id: cell.orderId },
          select: { id: true, branchId: true, status: true, pricesIncludeTax: true },
        })
        if (!this.openStatuses.includes(order.status)) throw new ConflictException('Error.OrderChangedWhileSplitting')

        const payment = await tx.payment.create({
          data: {
            amount,
            method: PaymentMethod.CASH,
            status: PaymentStatus.SUCCESS,
            paidAt: new Date(),
            currency: 'VND',
            branchId: order.branchId,
            orderId: order.id,
          },
          select: { id: true },
        })

        const lines = buildOrderLedgerLines(
          {
            grandTotal: cell.grandTotal,
            subtotal: cell.subtotal,
            discountTotal: cell.discountTotal,
            serviceChargeAmount: cell.serviceChargeAmount,
            taxTotal: cell.taxTotal,
            tipAmount: 0,
            // Snapshot của đơn, không đọc cấu hình chi nhánh hiện tại
            pricesIncludeTax: order.pricesIncludeTax,
          },
          'CASH',
        )

        if (lines.length > 0) {
          await this.ledgerPosting.postEntry(
            {
              branchId: order.branchId,
              refType: 'ORDER_PAID_CASH',
              refId: payment.id,
              // Khoá idempotency theo (lần tách, phần, đơn): bấm lại không bao giờ ghi sổ hai lần
              idempotencyKey: `split:${split.id}:part:${partIndex}:order:${order.id}`,
              memo: note?.trim()
                ? `Thu phần ${partIndex}/${split.partCount} đơn #${order.id} — ${note.trim()}`
                : `Thu phần ${partIndex}/${split.partCount} đơn #${order.id}`,
              lines: lines.map((line) => ({ ...line, orderId: order.id, paymentId: payment.id })),
            },
            tx,
          )
        }

        // Lần thu này là lần thu mới nhất của đơn: báo cáo ghép doanh thu theo `Order.paymentId`.
        await tx.order.update({
          where: { id: order.id },
          data: { paymentId: payment.id, updatedById },
        })
        paymentRefs.push({ orderId: order.id, paymentId: payment.id })
      }

      await tx.orderSplitPart.update({
        where: { id: part.id },
        data: { paymentRefs: paymentRefs as unknown as Prisma.InputJsonValue },
      })

      const paidParts = await tx.orderSplitPart.count({ where: { splitId: split.id, status: 'PAID' } })
      if (paidParts === split.partCount) {
        // Thu đủ: đơn đóng và giá vốn ghi, CÙNG transaction với lần thu cuối.
        const orderIds = [...new Set(allocations.map((cell) => cell.orderId))]
        const closed = await tx.order.updateMany({
          where: { id: { in: orderIds }, status: { in: this.openStatuses }, deletedAt: null },
          data: { status: OrderStatus.PAID, updatedById },
        })
        if (closed.count !== orderIds.length) throw new ConflictException('Error.OrderChangedWhileSplitting')

        for (const orderId of orderIds) {
          await this.cogsService.postOrderCogs({ orderId, branchId: split.branchId }, tx)
        }

        await tx.orderSplit.update({
          where: { id: split.id },
          data: { status: 'COMPLETED', completedAt: new Date() },
        })

        await this.auditLogService.record(
          {
            actorId: updatedById,
            actorRole: actorRole ?? null,
            action: 'ORDER_SPLIT_COMPLETED',
            entityType: 'ORDER_SPLIT',
            entityId: split.id,
            before: { status: 'OPEN' },
            after: { status: 'COMPLETED', orderIds, totalAmount: split.totalAmount.toString() },
          },
          tx,
        )
      }

      await this.auditLogService.record(
        {
          actorId: updatedById,
          actorRole: actorRole ?? null,
          action: 'ORDER_SPLIT_PART_PAID',
          entityType: 'ORDER_SPLIT',
          entityId: part.id,
          before: { status: 'PENDING' },
          after: { status: 'PAID', partIndex, amount: part.amount.toString(), paymentRefs },
        },
        tx,
      )
    })

    return this.getById(splitId, branchId)
  }

  /** Phiếu in cho một phần — chứng từ nội bộ, dựng từ snapshot của phần (không đọc lại menu) */
  async getPartReceipt({
    splitId,
    partIndex,
    branchId,
  }: {
    splitId: number
    partIndex: number
    branchId?: number
  }) {
    const split = await this.prismaService.orderSplit.findFirst({
      where: { id: splitId, ...(branchId ? { branchId } : {}) },
      select: {
        id: true,
        partCount: true,
        branch: { select: { code: true, name: true, address: true, logo: true, phone: true } },
        guest: { select: { name: true } },
        parts: {
          where: { partIndex },
          select: { partIndex: true, amount: true, status: true, paidAt: true, allocations: true },
        },
      },
    })
    if (!split) throw new BadRequestException('Error.OrderSplitNotFound')
    const part = split.parts[0]
    if (!part) throw new BadRequestException('Error.OrderSplitPartNotFound')
    // Phiếu của phần chưa thu là phiếu của một khoản tiền chưa có thật — cùng lý do với `Invoice`.
    if (part.status !== 'PAID') throw new ForbiddenException('Error.SplitPartNotPaidYet')

    return {
      code: `${split.branch?.code ?? 'CH'}-SPLIT-${split.id}-${part.partIndex}`,
      issuedAt: part.paidAt ?? new Date(),
      branch: {
        name: split.branch?.name ?? '',
        address: split.branch?.address ?? '',
        phone: split.branch?.phone ?? null,
        logo: split.branch?.logo ?? null,
      },
      guestName: split.guest?.name ?? null,
      partIndex: part.partIndex,
      partCount: split.partCount,
      amount: part.amount,
      allocations: part.allocations,
    }
  }
}
