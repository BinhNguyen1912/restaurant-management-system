import { Body, Controller, Get, Post, Query, Req } from '@nestjs/common'
import { Request } from 'express'
import { Throttle } from '@nestjs/throttler'
import { ZodSerializerDto } from 'nestjs-zod'
import { IsPublic } from '@/shared/decorators/auth.decorator'
import {
  PublicAvailabilityDTO,
  PublicReservationBodyDTO,
  PublicReservationResDTO,
} from './reservation.dtos'
import { PublicReservationService } from './reservation-public.service'

/**
 * Đặt bàn từ website công khai — khách vãng lai, KHÔNG cần đăng nhập.
 *
 * Vì sao tách controller riêng thay vì thêm `@IsPublic` vào `ReservationController`:
 * `AuthenticationGuard` mặc định là Bearer, nên một route public đặt cạnh các route nhân viên rất dễ
 * bị "mở" nhầm khi ai đó copy-paste, và toàn bộ controller kia thật sự cần đăng nhập. Tách ra thì
 * ranh giới là cả một tệp, đọc được bằng mắt.
 *
 * Throttle chặt hơn bucket chung 40 req/phút của app (xem `app.module.ts`): bucket chung tính theo
 * IP cho mọi route, còn ở đây là đường ghi dữ liệu do người lạ gọi, nên giới hạn riêng theo từng
 * route. Đây là mức chống spam cơ bản, KHÔNG thay được captcha/OTP — nếu lưu lượng thật tăng thì đó
 * là việc phải làm tiếp (xem ghi chú trong `reservation-public.service.ts`).
 *
 * Không có route xem/sửa/huỷ lượt ở đây: khách không có tài khoản để xác thực danh tính, nên nếu mở
 * thì ai biết id cũng đọc và huỷ được lượt của người khác. Khách cần đổi/huỷ thì gọi quán.
 */
@Controller('public/reservation')
@IsPublic()
export class ReservationPublicController {
  constructor(private readonly publicReservationService: PublicReservationService) {}

  /**
   * Tra khung giờ còn bàn. `remaining` = số bàn còn trống ở khung đó.
   * Không trả id bàn: khách không chọn bàn, và id bàn kèm sức chứa là dữ liệu nội bộ.
   */
  @Get('availability')
  @Throttle({ default: { limit: process.env.NODE_ENV === 'test' ? 10_000 : 30, ttl: 60_000 } })
  async availability(@Query() query: PublicAvailabilityDTO) {
    return await this.publicReservationService.availability(query)
  }

  /**
   * Tạo lượt đặt bàn. Server tự chọn bàn phù hợp (`seats >= guestCount`, khung giờ còn trống).
   *
   * 409 khi hết bàn ở khung giờ đó — khác 400 vì dữ liệu khách gửi là hợp lệ, chỉ là quán kín giờ.
   * FE dùng 409 này để mời khách chọn khung giờ khác thay vì hiện "lỗi hệ thống".
   */
  @Post()
  // Cùng lý do như các route khác: e2e bắn nhiều request từ một IP, ngưỡng thật sẽ tự sinh 429 giữa
  // suite và làm cổng đỏ ngẫu nhiên (xem ghi chú ở `ThrottlerModule` trong app.module.ts).
  @Throttle({ default: { limit: process.env.NODE_ENV === 'test' ? 10_000 : 5, ttl: 600_000 } })
  @ZodSerializerDto(PublicReservationResDTO)
  async create(@Body() body: PublicReservationBodyDTO, @Req() req: Request) {
    return await this.publicReservationService.create({ body, req })
  }
}
