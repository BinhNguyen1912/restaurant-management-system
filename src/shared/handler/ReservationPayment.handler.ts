import { Injectable, Logger } from '@nestjs/common'
import { PostPaymentHandler } from '../service/vnpay.service'
import { PrismaService } from '@/shared/service/prisma.service'
import { OrderType } from '../models/shared-order.model'
import { Prisma, ReservationStatus } from '@prisma/client'
import { OrderStatus } from '../constants/order.constant'
import { ReservationType } from '../models/shared-reservation.model'
import { EmailService } from '../service/email.service'
import { LedgerPostingService } from '../service/ledger-posting.service'
import { TableStatus } from '../constants/table.constant'
import {
  isReservationClosed,
  releaseTableIfNoOtherHolder,
  reservationDepositableStatuses,
  reservationPaymentFailableStatuses,
} from '@/routes/reservation/reservation-state'

@Injectable()
export class ReservationPaymentHandler implements PostPaymentHandler {
  private readonly logger = new Logger(ReservationPaymentHandler.name)

  constructor(
    private readonly prismaService: PrismaService,
    private readonly emailService: EmailService,
    private readonly ledgerPosting: LedgerPostingService,
  ) {}

  async handleSuccess({
    orders,
    vnpTxnRef,
    vnpBankCode,
    amount,
    tx,
  }: {
    orders: any[]
    vnpTxnRef: string
    vnpBankCode?: string
    amount: number
    /** Transaction client thật: `any` sẽ che mất tên trường sai (xem handler-typing.spec.ts) */
    tx: Prisma.TransactionClient
  }): Promise<void> {
    const reservationId = orders[0]?.reservationId
    const user = orders[0]?.user || orders[0]?.guest
    const tableNodeId = orders[0]?.tableNodeId
    console.log('reservationId', reservationId)

    if (reservationId) {
      /**
       * IPN của VNPay có thể về muộn hoặc gửi lại, và lúc nó về thì lễ tân có thể đã huỷ hoặc đã
       * cho lượt này hoàn tất. Ghi `DEPOSITED` vô điều kiện (cách cũ) là hồi sinh một lượt đã huỷ
       * và giữ lại cái bàn vừa được nhả. Điều kiện trạng thái cũ giữ cho mọi đường ghi trạng thái
       * đi qua cùng một luật (ticket #01).
       */
      const written = await tx.reservation.updateMany({
        where: { id: reservationId, status: { in: reservationDepositableStatuses as ReservationStatus[] } },
        data: { status: ReservationStatus.DEPOSITED },
      })
      const reservation: ReservationType = await tx.reservation.findUniqueOrThrow({ where: { id: reservationId } })
      if (written.count === 0) {
        /**
         * Không ghi được `DEPOSITED`: lượt không còn ở trạng thái chờ cọc. Hai trường hợp khác hẳn
         * nhau và không được xử lý giống nhau.
         *
         * **Lượt còn sống** (đã xác nhận / đã vào bàn — lễ tân xác nhận trong lúc khách còn đang trả
         * tiền): tiền cọc này là thật và lượt vẫn đang giữ bàn, nên bút toán nhận cọc ở `vnpay.service`
         * đứng nguyên và chỉ ghi log. Hoàn ở đây là trả lại tiền của một lượt còn hiệu lực.
         *
         * **Lượt đã đóng** (huỷ / khách không tới / đã hoàn tất): khách vừa bị trừ tiền cho một lượt
         * đã hết sống, bút toán nhận cọc đã ghi và không bị rollback, nên phải trả lại ngay — để
         * nguyên là tiền của khách nằm lại quán mà không có gì trỏ tới (ticket #03). Không tự phạt:
         * lượt đã có quyết định về tiền cọc từ trước, áp thêm hình phạt cho lần thanh toán đến sau là
         * việc của người. Khoá idempotent theo `vnpTxnRef`: IPN gửi lại cùng giao dịch không sinh bút
         * toán thứ hai, còn giao dịch khác thì có khoá khác.
         */
        if (!isReservationClosed(reservation.status)) {
          this.logger.warn(
            `Reservation #${reservationId}: cọc VNPay (txn ${vnpTxnRef}) về khi lượt đang ở ${reservation.status} — giữ nguyên cọc, bàn vẫn đang giữ.`,
          )
          return
        }
        this.logger.warn(
          `Reservation #${reservationId}: cọc VNPay (txn ${vnpTxnRef}) về sau khi lượt đã ${reservation.status} — hoàn lại cho khách.`,
        )
        const { branchId } = await tx.reservation.findUniqueOrThrow({ where: { id: reservationId }, select: { branchId: true } })
        await this.ledgerPosting.refundReservationDeposit(
          {
            reservationId,
            branchId,
            reason: `Hoàn cọc VNPay về muộn (txn ${vnpTxnRef}) vì lượt đã ${reservation.status}`,
            keySuffix: `:txn:${vnpTxnRef}`,
          },
          tx,
        )
        return
      }

      // Cờ bàn chỉ đổi khi bàn đang TRỐNG — cùng luật với đường tạo lượt đặt bàn (ticket #02): bàn
      // đang có khách thì cọc của lượt tối nay không được biến nó thành "đã đặt trước".
      //
      // `if (tableNodeId)` không thừa: `tableNodeId` lấy từ `orders[0]` và có thể là `undefined`, mà
      // Prisma bỏ hẳn một khoá `where` mang `undefined` — thiếu chốt này thì `updateMany` bật cờ
      // RESERVED cho MỌI bàn đang trống.
      if (tableNodeId) {
        await tx.tableNode.updateMany({
          where: {
            id: tableNodeId,
            deletedAt: null,
            status: TableStatus.AVAILABLE,
          },
          data: {
            status: TableStatus.RESERVED,
          },
        })
      }
      await this.emailService.sendConfirmReservation(reservation, user.email)
    }
  }

  async handleFailure({
    orders,
    vnpTxnRef,
    tx,
  }: {
    orders: OrderType[]
    vnpTxnRef: string
    /** Transaction client thật để TypeScript bắt được tên trường sai (xem OrderPayment.handler) */
    tx: Prisma.TransactionClient
  }) {
    // 1. Logic nghiệp vụ: Hủy Lịch hẹn (Reservation)
    const reservationId = orders[0]?.reservationId
    const tableNodeId = orders[0]?.tableNodeId
    if (reservationId) {
      /**
       * `Reservation` KHÔNG có cột `cancelReason` — trước đây chỗ này ghi vào đó nên mọi lần
       * thanh toán cọc VNPAY thất bại đều ném lỗi ngay tại đây (`tx` khai báo `any` nên
       * TypeScript không bắt được). Chỉ đổi trạng thái; lý do ghi ra log để còn tra.
       *
       * Chỉ huỷ khi lượt còn chờ cọc: cọc hỏng của một lượt lễ tân đã xác nhận không được phép
       * huỷ lượt đó sau lưng họ.
       *
       * Đường này ghi trạng thái thẳng, **không** đi qua `applyTransition`/`settleDepositOnExit`
       * (ticket #03) là cố ý: cọc hỏng nghĩa là tiền chưa hề vào quỹ, không có bút toán nhận cọc
       * nào để phạt hay hoàn. Đừng "sửa" chỗ này bằng cách nối vào xử lý cọc — sổ chỉ có dấu vết
       * khi `handleSuccess` đã chạy, mà hai đường loại trừ nhau.
       */
      const cancelled = await tx.reservation.updateMany({
        where: { id: reservationId, status: { in: reservationPaymentFailableStatuses as ReservationStatus[] } },
        data: { status: ReservationStatus.CANCELLED },
      })
      if (cancelled.count === 0) {
        const current = await tx.reservation.findUniqueOrThrow({ where: { id: reservationId } })
        this.logger.warn(
          `Reservation #${reservationId}: không huỷ vì cọc hỏng (txn ${vnpTxnRef}) — lượt đang ở ${current.status}.`,
        )
        return
      }

      // Huỷ lượt thì bàn giữ cho nó có thể phải về trống — nhưng chỉ khi không còn lượt nào khác giữ
      // bàn: từ ticket #02 một bàn có nhiều khung giờ, và đây là chỗ thứ hai cùng một luật, nên nó
      // phải gọi đúng hàm mà đường huỷ của lễ tân dùng. Bàn lấy từ chính lượt đặt bàn vừa huỷ, không
      // lấy từ `orders[0]` (đơn có thể không mang `tableNodeId`).
      const cancelledReservation = await tx.reservation.findUniqueOrThrow({
        where: { id: reservationId },
        select: { tableNodeId: true },
      })
      await releaseTableIfNoOtherHolder(tx, {
        tableNodeId: cancelledReservation.tableNodeId,
        releasingReservationId: reservationId,
      })
      this.logger.warn(
        `Reservation #${reservationId} cancelled: VNPAY deposit payment failed (txn ${vnpTxnRef}).`,
      )
    }

    // 2. Logic nghiệp vụ: Hủy Order
    // Order status đã được cập nhật thành CANCELED/PENDING, tùy vào logic khởi tạo ban đầu.
    // Nếu bạn muốn hủy Order, hãy thêm vào đây:
    await tx.order.updateMany({
      where: { id: { in: orders.map((o) => o.id) } },
      data: { status: OrderStatus.CANCELLED },
    })

    console.log('--- RESERVATION: Business logic finished ---')
  }
}
