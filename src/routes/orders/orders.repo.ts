import { resolveBranchIdByGuest } from '@/shared/service/branch.resolver'
import { toMoneyNumbers } from '@/shared/service/money-serializer'
import { NoOrdersToPayException, OrderNotFoundException } from '@/routes/orders/orders.error'
import { OrderQueryType, OrdersListResType, OrderDetailType } from '@/routes/orders/orders.model'
import {
  OrderStatus,
  OrderStatusType,
  PaymentMethod,
  PaymentStatus,
  TypeToOrderStatusType,
  UNPAID_ORDER_STATUSES,
} from '@/shared/constants/order.constant'
import { isSameAmount } from '@/shared/service/payment-hardening'
import { LedgerPostingService } from '@/shared/service/ledger-posting.service'
import { CogsService } from '@/shared/service/cogs.service'
import { buildOrderLedgerLines } from '@/shared/service/order-ledger-lines'
import type { PayableMethod } from '@/routes/orders/orders.model'
import { WS_EVENTS } from '@/shared/constants/others.constant'
import { PrismaService } from '@/shared/service/prisma.service'
import { AppGateway } from '@/webSockets/app.gateway'
import { BadRequestException, Injectable, Logger } from '@nestjs/common'
import { Prisma } from '@prisma/client'
import { notifyBranchSettlement } from '@/shared/service/branch-settlement-notice'

@Injectable()
export class OrdersRepo {
  private readonly logger = new Logger(OrdersRepo.name)

  constructor(
    private readonly prismaService: PrismaService,
    private readonly ledgerPosting: LedgerPostingService,
    private readonly appGateway: AppGateway,
    private readonly cogsService: CogsService,
  ) {}

  async list(query: OrderQueryType & { branchId?: number }): Promise<OrdersListResType> {
    const { limit, page } = query
    const take = limit ?? 10
    const skip = (page - 1) * take
    const where: Prisma.OrderWhereInput = {
      deletedAt: null,
    }
    if (query.branchId) {
      where.branchId = query.branchId as number
    }
    if (query.tableNodeId) {
      where.tableNodeId = query.tableNodeId as number
    }
    if (query.status) {
      where.status = query.status as OrderStatusType
    }
    if (query.type) {
      where.type = query.type as TypeToOrderStatusType
    }
    if (query.search) {
      where.OR = [
        {
          createdBy: {
            name: {
              contains: query.search,
            },
          },
        },
        {
          guest: {
            name: {
              contains: query.search,
            },
          },
        },
        {
          reservation: {
            customerName: {
              contains: query.search,
            },
          },
        },
        {
          voucherSnapshot: {
            code: {
              contains: query.search,
            },
          },
        },
        {
          tableNode: {
            name: {
              contains: query.search,
            },
          },
        },
        {
          updatedBy: {
            name: {
              contains: query.search,
            },
          },
        },
        {
          deletedBy: {
            name: {
              contains: query.search,
            },
          },
        },
      ]
    }

    if (query.fromDate && query.toDate) {
      where.createdAt = {
        gte: new Date(query.fromDate),
        lte: new Date(query.toDate),
      }
    } else if (query.createdAt) {
      where.createdAt = {
        gte: query.createdAt,
      }
    }
    if (query.updatedAt) {
      where.updatedAt = {
        gte: query.updatedAt,
      }
    }
    console.log('where', where)

    const [totalItems, data] = await Promise.all([
      this.prismaService.order.count({
        where,
      }),
      this.prismaService.order.findMany({
        where,
        skip,
        take,
        orderBy: {
          createdAt: 'desc',
        },
        include: {
          createdBy: {
            select: {
              name: true,
              id: true,
            },
          },
          guest: {
            include: {
              tableNode: true,
            },
          },

          payment: {
            select: {
              method: true,
              amount: true,
              status: true,
            },
          },
          tableNode: {
            select: {
              id: true,
              name: true,
            },
          },

          items: {
            include: {
              product: true,
            },
          },
        },
      }),
    ])
    return {
      data: toMoneyNumbers(data), // Type assertion for complex Prisma types
      limit,
      page,
      totalItems,
      totalPages: Math.ceil(totalItems / limit),
    }
  }

  async getById(orderId: number, branchId?: number): Promise<OrderDetailType | null> {
    const order = await this.prismaService.order.findFirst({
      // Có branchId -> đơn của chi nhánh khác trả về "không tìm thấy" thay vì lộ dữ liệu
      where: { id: orderId, deletedAt: null, ...(branchId ? { branchId } : {}) },
      include: {
        createdBy: {
          select: { name: true, id: true },
        },
        guest: {
          omit: {
            refreshToken: true,
            refreshTokenExpiresAt: true,
          },
        },
        payment: {
          select: { method: true, amount: true, status: true },
        },
        tableNode: {
          select: { id: true, name: true },
        },
        items: true,
      },
    })

    if (!order) throw OrderNotFoundException

    return toMoneyNumbers(order)
  }
  async payOrdersByGuest({
    guestId,
    updatedById,
    method = 'CASH',
    note,
  }: {
    guestId: number
    updatedById: number
    /**
     * Cách khách đã trả. `TRANSFER`/`CARD` là tiền vào tài khoản NHÂN VIÊN
     * hoặc tài khoản khác của quán — chưa vào két, nên ghi Nợ `STAFF_RECEIVABLE`
     * chứ không phải `CASH`.
     */
    method?: PayableMethod
    note?: string
  }): Promise<OrderDetailType[]> {
    // Token GUEST mang userId = Guest.id -> KHONG tra bang User (co the khop nham nhan vien
    // cua chi nhanh khac). Lay chi nhanh tu ban khach dang ngoi.
    const branchId = await resolveBranchIdByGuest(this.prismaService, guestId)

    const orders = await this.prismaService.order.findMany({
      where: {
        guestId,
        deletedAt: null,
        // Đơn của chi nhánh khác thì không cho thu tiền
        branchId,
        /*
         * `UNPAID_ORDER_STATUSES` chứ không phải danh sách viết tay: thiếu `COMPLETED` ở đây nghĩa là
         * đơn vừa "lên món" xong (chưa trả đồng nào) không thu được tiền nữa — nó biến mất khỏi
         * danh sách chờ thanh toán. DB đã có 3 đơn `COMPLETED` với payment `PENDING` vì đúng lỗi này.
         */
        status: { in: UNPAID_ORDER_STATUSES },
      },
      include: { payment: true, reservation: { select: { id: true, depositAmount: true } } },
    })

    if (orders.length === 0) {
      throw NoOrdersToPayException
    }
    /**
     * Đơn đã tách thì phải thu theo TỪNG PHẦN: thu cả loạt ở đây là thu lại phần khách đã trả, và
     * phần đã thu không có bút toán đảo nào. Vé #05.
     */
    const openSplit = await this.prismaService.orderSplit.findFirst({
      where: { guestId, status: 'OPEN' },
      select: { id: true },
    })
    if (openSplit) {
      throw new BadRequestException('Error.OrderHasOpenSplit')
    }
    // Chi thu tien khi so tien phai thu khop voi so tien da ghi tren Payment (ADR 0001 D7).
    // Don da dat coc thi phai thu = grandTotal - coc da dung, khong phai grandTotal.
    //
    // "Cọc đã dùng" đọc từ SỔ chứ không từ `Reservation.depositAmount`: lượt đã huỷ với cọc bảo đảm
    // thì khoản cọc đã thành phạt cọc (ticket #03), số dư trên sổ bằng 0, và trừ nó khỏi hoá đơn là
    // vừa giảm tiền phải thu vừa ghi doanh thu lần hai cho cùng một khoản tiền.
    const depositByOrderId = new Map<number, { settled: Prisma.Decimal; outstanding: Prisma.Decimal }>()
    for (const order of orders) {
      const reservation = order.reservation
      // Coc chi duoc tinh khi da THAT SU thu duoc (Payment cua don la SUCCESS). Chua thu thi ca
      // hoa don van phai thu qua Payment cu, khong duoc tru mot khoan tien chua vao ket.
      const depositCollected = order.payment.status === PaymentStatus.SUCCESS
      const settled =
        depositCollected && reservation
          ? await this.ledgerPosting.deductibleReservationDeposit({
              reservationId: reservation.id,
              depositAmount: reservation.depositAmount,
              grandTotal: order.grandTotal,
            })
          : new Prisma.Decimal(0)
      const outstanding = new Prisma.Decimal(order.grandTotal).minus(settled)
      depositByOrderId.set(order.id, { settled, outstanding })
    }
    // Chi doi chieu voi Payment cu khi don CHUA co coc da thu: luc do toan bo hoa don di qua Payment do.
    // Don da coc thi Payment dang giu tien coc, con lai thu bang mot Payment moi nen so tien khac la dung.
    const mismatched = orders.filter((order) => {
      const m = depositByOrderId.get(order.id)!
      return (
        m.settled.isZero() &&
        order.payment.status === PaymentStatus.PENDING &&
        !isSameAmount(order.payment.amount, m.outstanding)
      )
    })
    if (mismatched.length > 0) {
      throw new BadRequestException(
        `Số tiền không khớp ở đơn ${mismatched.map((order) => `#${order.id} (còn phải thu ${depositByOrderId.get(order.id)?.outstanding.toString()}, đã ghi ${order.payment.amount})`).join(', ')}. Không thể ghi nhận thanh toán.`,
      )
    }

    await this.prismaService.$transaction(async (tx) => {
      const ordersIds = orders.map((order) => order.id)
      /*
       * Cách khách đã tr� quyết định tài khoản nhận tiền VÀ loại bút toán:
       *
       *  - CASH             -> Nợ CASH,            `ORDER_PAID_CASH`
       *  - TRANSFER / CARD  -> Nợ STAFF_RECEIVABLE, `ORDER_PAID_STAFF_ACCOUNT`
       *
       * Vì sao không dùng CASH cho chuyển khoản/thẻ: tiền vào tài khoản của nhân viên,
       * không vào két. Ghi CASH sẽ làm `expectedCash` của ca cao hơn tiền đếm thật
       * và sinh khoản thiếu quỹ giả, quy trách nhiệm cho nhân viên về tiền đang ở
       * tài khoản họ.
       */
      const isCash = method === 'CASH'
      const paymentAccount = isCash ? ('CASH' as const) : ('STAFF_RECEIVABLE' as const)
      const paidRefType = isCash ? ('ORDER_PAID_CASH' as const) : ('ORDER_PAID_STAFF_ACCOUNT' as const)
      const keyPrefix = isCash ? 'cash' : 'staff-account'
      const memoPrefix = isCash ? 'Thu tiền mặt' : 'Thu qua tài khoản nhân viên'

      // Chi chuyen don dang mo -> PAID; neu so dong khong khop thi rollback (tranh PAID + Payment FAILED)
      const updatedOrders = await tx.order.updateMany({
        where: {
          id: {
            in: ordersIds,
          },
          status: {
            in: UNPAID_ORDER_STATUSES,
          },
        },
        data: { status: OrderStatus.PAID, updatedById },
      })
      if (updatedOrders.count !== ordersIds.length) {
        throw new BadRequestException('Error.OrderStatusChangedWhilePaying')
      }
      // Chi chuyen tu PENDING -> SUCCESS, khong keo mot payment REFUNDED ve SUCCESS.
      // Phai kiem so dong: neu payment da FAILED (khach bo VNPay roi tra tien mat) thi update
      // khop 0 dong -> rollback, tranh canh Order=PAID ma Payment=FAILED.
      // Payment dang giu coc da SUCCESS thi KHONG BAO GIO lat lai trang thai cua no: don da coc
      // di qua danh sach rieng ben duoi, o day chi con don chua thu dong nao.
      const pendingPaymentsIds = orders
        .filter((o) => depositByOrderId.get(o.id)!.settled.isZero() && o.payment.status === PaymentStatus.PENDING)
        .map((o) => o.paymentId)

      if (pendingPaymentsIds.length > 0) {
        const updatedPayments = await tx.payment.updateMany({
          where: {
            id: {
              in: pendingPaymentsIds,
            },
            status: PaymentStatus.PENDING,
          },
          data: {
            status: PaymentStatus.SUCCESS,
            method: PaymentMethod[method],
            paidAt: new Date(),
            currency: 'VND',
          },
        })

        if (updatedPayments.count !== pendingPaymentsIds.length) {
          throw new BadRequestException('Error.PaymentNotPending')
        }
      }

      // Ghi sổ kép trong CÙNG transaction: thu tiền mà không ghi sổ là điều không xảy ra (ADR 0001 D2).
      // eventKey theo payment => webhook/bấm lại không bao giờ ghi 2 lần.
      for (const order of orders) {
        const { settled, outstanding } = depositByOrderId.get(order.id)!
        // Tài khoản nhận tiền theo cách khách đã tr�: chỉ CASH mới vào két;
        // chuyển khoản/thẻ thì vào tài khoản nhân viên ⇒ khoản phải thu.
        // `VNPAY` không đi qua đường này (có webhook riêng).
        const lines = buildOrderLedgerLines(
          {
            grandTotal: order.grandTotal,
            subtotal: order.subtotal,
            discountTotal: order.discountTotal,
            serviceChargeAmount: order.serviceChargeAmount,
            taxTotal: order.taxTotal,
            tipAmount: order.tipAmount,
            // Giá menu đã gồm VAT chưa là SNAPSHOT của đơn: đổi cấu hình chi nhánh sau khi đơn
            // tạo không được làm đổi cách ghi sổ của đơn đó.
            pricesIncludeTax: order.pricesIncludeTax,
          },
          paymentAccount,
          { depositSettled: settled },
        )
        if (lines.length === 0) continue

        // Don da coc va con phai thu: tao mot Payment RIENG cho phan con lai (orderId), coc giu
        // nguyen Payment cu ma ORDER.paymentId dang tro toi. Coc da phu het hoa don thi khong tao gi.
        // Payment cua don khong con PENDING (cọc đã bị phạt/hoàn khi lượt đặt bàn bị huỷ) thì toàn bộ
        // hoá đơn phải đi qua một Payment mới — không có Payment nào khác để ghi lần thu này.
        const needsFreshPayment = outstanding.greaterThan(0) && (settled.greaterThan(0) || order.payment.status !== PaymentStatus.PENDING)
        const collected = needsFreshPayment
          ? await tx.payment.create({
              data: {
                amount: outstanding,
                method: PaymentMethod[method],
                status: PaymentStatus.SUCCESS,
                paidAt: new Date(),
                currency: 'VND',
                branchId: order.branchId,
                orderId: order.id,
              },
            })
          : undefined
        // Payment mới là lần thu này, nên đơn phải trỏ tới nó: báo cáo doanh thu ghép dữ liệu đơn với
        // bút toán theo `Order.paymentId`, lệch một nhịp là mất chiết khấu của đơn trong báo cáo.
        if (collected) {
          await tx.order.update({ where: { id: order.id }, data: { paymentId: collected.id } })
        }
        // But toan va khoa chong trung phai bam vao dung lan thu tien nay: coc da thu thi la Payment moi.
        const ledgerPaymentId = collected?.id ?? order.paymentId

        await this.ledgerPosting.postEntry(
          {
            branchId: order.branchId,
            refType: paidRefType,
            refId: ledgerPaymentId ?? order.paymentId,
            idempotencyKey: collected
              ? `${keyPrefix}:deposit-settle:${collected.id}`
              : `${keyPrefix}:payment:${order.paymentId}`,
            memo: note?.trim() ? `${memoPrefix} đơn #${order.id} — ${note.trim()}` : `${memoPrefix} đơn #${order.id}`,

            lines: lines.map((line) => ({ ...line, orderId: order.id, paymentId: ledgerPaymentId ?? order.paymentId })),
          },
          tx,
        )

        // Tất toán cọc đã nằm trong chính bút toán trên (Nợ DEPOSIT_LIABILITY), không ghi bút toán riêng nữa.
        // Giá vốn đơn này (Nợ COGS / Có INVENTORY) — cùng transaction với thu tiền.
        // Bỏ qua nếu món không có recipe / nguyên liệu chưa khai giá: không bao giờ bịa giá vốn.
        await this.cogsService.postOrderCogs({ orderId: order.id, branchId: order.branchId }, tx)
      }
    })

    const [order, sockerRecord] = await Promise.all([
      this.prismaService.order.findMany({
        where: {
          id: {
            in: orders.map((order) => order.id),
          },
        },
        include: {
          createdBy: {
            select: { name: true, id: true },
          },
          guest: {
            omit: {
              refreshToken: true,
              refreshTokenExpiresAt: true,
            },
          },
          payment: {
            select: { method: true, amount: true, status: true },
          },
          tableNode: {
            select: { id: true, name: true },
          },
          items: true,
        },
      }),
      this.prismaService.socket.findFirst({
        where: {
          guestId,
        },
      }),
    ])

    if (sockerRecord) {
      this.appGateway.server.to(sockerRecord.socketId).emit(WS_EVENTS.ORDER_STATUS_UPDATED, {
        message: 'Đơn hàng đã được thanh toán thành công',
        order,
      })
    }

    /**
     * Báo chi nhánh để màn bếp và trang Orders tự cập nhật.
     *
     * `orders` ở đây đã qua transaction và đã commit: thẻ của bàn này phải rời bảng bếp và bảng đơn
     * phải đổi sang đã thanh toán, ở MỌI máy của chi nhánh, không cần ai bấm tải lại. Chỉ phát một
     * lần cho cả loạt (một khách trả nhiều đơn cùng lúc là một sự kiện, không phải N sự kiện).
     *
     * `notifyBranchSettlement` tự nuốt lỗi socket: tiền đã ghi sổ, thu ngân không được thấy lỗi vì
     * một kết nối chết.
     */
    notifyBranchSettlement({
      emit: (room, event, payload) => this.appGateway.server.to(room).emit(event, payload),
      branchId,
      orderIds: orders.map((item) => item.id),
      logger: this.logger,
    })

    return toMoneyNumbers(order)
  }
}
