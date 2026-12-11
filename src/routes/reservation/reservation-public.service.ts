import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common'
import { Request } from 'express'
import { PrismaService } from '@/shared/service/prisma.service'
import { ReservationRepo } from './reservation.repo'
import {
  PublicAvailabilityQueryType,
  PublicReservationBodyType,
  PublicReservationResType,
} from './reservation.model'

/**
 * Đặt bàn công khai (khách vãng lai).
 *
 * Ranh giới trách nhiệm: service này chỉ kiểm những gì **không đụng tới bàn** (chi nhánh có thật và
 * đang mở) rồi giao lại cho `ReservationRepo`. Việc chọn bàn, khoá bàn và chống trùng khung giờ nằm
 * trong repo, cùng một chỗ với luồng nhân viên — có hai bản logic khoá bàn là có hai cơ hội quên khoá.
 *
 * Những gì cố ý KHÔNG làm ở đây, và vì sao:
 *  - Không tạo tài khoản cho khách: đặt bàn không phải đăng ký. Hồ sơ CRM vẫn được gộp theo SĐT ở
 *    `resolveCustomerId`, nên khách quay lại vẫn được nhận ra ở lần sau.
 *  - Không nhận cọc/đặt trước món: cần chọn SKU và một phiên thanh toán VNPay, tức phải có tài khoản
 *    để đối chiếu khi hoàn tiền. Lượt công khai vì thế luôn `hasPreOrder: false`, vào thẳng PENDING.
 *  - Chưa có captcha/OTP: hiện chỉ chặn bằng throttle theo IP (xem controller). Nếu bị spam thật thì
 *    bước tiếp theo là OTP SĐT (đã có hạ tầng ở `/auth/otp` cho đăng ký), không phải thêm cột.
 */
@Injectable()
export class PublicReservationService {
  constructor(
    private readonly reservationRepo: ReservationRepo,
    private readonly prismaService: PrismaService,
  ) {}

  /** Chi nhánh phải tồn tại và đang mở. Không lộ chi nhánh đã đóng ra ngoài. */
  private async assertActiveBranch(branchId: number) {
    const branch = await this.prismaService.branch.findFirst({
      where: { id: branchId, isActive: true },
      select: { id: true },
    })
    if (!branch) throw new NotFoundException({ message: 'Error.BranchNotFound', path: 'branchId' })
  }

  async availability(query: PublicAvailabilityQueryType) {
    await this.assertActiveBranch(query.branchId)
    const slots = await this.reservationRepo.listPublicAvailability({
      branchId: query.branchId,
      date: query.date,
      guestCount: query.guestCount,
    })
    return { data: slots, branchId: query.branchId, date: query.date, guestCount: query.guestCount }
  }

  async create({ body, req }: { body: PublicReservationBodyType; req: Request }): Promise<PublicReservationResType> {
    if (body.guestCount < 1) throw new BadRequestException({ message: 'Error.InvalidGuestCount', path: 'guestCount' })
    await this.assertActiveBranch(body.branchId)

    const created = await this.reservationRepo.createPublicReservation({ body, req })
    if (!created) {
      // Hết bàn ở khung giờ này là chuyện bình thường của quán, không phải dữ liệu sai: 409 để FE
      // mời khách chọn khung giờ khác (đọc từ `availability`), thay vì hiện "lỗi hệ thống".
      throw new ConflictException({
        message: 'Error.NoTableAvailableAtTime',
        path: 'reservationTime',
      })
    }

    return {
      id: created.id,
      customerName: created.customerName,
      customerPhone: created.customerPhone,
      guestCount: created.guestCount,
      reservationTime: created.reservationTime,
      status: created.status,
      note: created.note,
      branchId: created.branchId,
    }
  }
}
