import { Body, Controller, Get, Param, Post, Query, Req } from '@nestjs/common'
import { ZodSerializerDto } from 'nestjs-zod'
import {
  ReservationBodyDTO,
  ReservationCustomerQueryDTO,
  ReservationDTO,
  ReservationParamsDTO,
  ReservationResIncludeUrlDTO,
} from './reservation.dtos'
import { ActiveUser } from '@/shared/decorators/active-user.decorator'
import { Request } from 'express'
import { ReservationUnionSchema } from './reservation.model'
import { ReservationCustomerService } from './reservation-customer.service'
import { ReservationManageService } from './reservation-manage.service'
import { AccessTokenPayload } from '@/shared/types/jwt.types'
import { LogAccess } from '@/shared/decorators/access-log.decorator'
import { reservationAction } from './reservation-state'

/**
 * Đặt bàn — phía quán (lễ tân).
 *
 * Trạng thái chỉ đổi được bằng hành động nghiệp vụ, mỗi hành động một route: `confirm`, `check-in`,
 * `no-show`, `complete`, `cancel`. Cố ý KHÔNG có `PATCH status` — "khách không tới" và "hoàn tất"
 * cùng là một lần UPDATE nhưng là hai chuyện khác nhau, và tiền cọc bám theo đúng chuyện đã xảy ra.
 */
@Controller('reservation')
export class ReservationController {
  constructor(
    private readonly reservationCustomerService: ReservationCustomerService,
    private readonly reservationManageService: ReservationManageService,
  ) {}

  @Post()
  @ZodSerializerDto(ReservationUnionSchema)
  async create(@Body() body: ReservationBodyDTO, @ActiveUser('userId') userId: number, @Req() req: Request) {
    return await this.reservationCustomerService.create({
      body,
      req,
      userId,
    })
  }
  @Get('listReservation')
  @LogAccess({ route: 'GET /reservation/listReservation' })
  async getReservationCustomer(@Query() query: ReservationCustomerQueryDTO, @ActiveUser() user: AccessTokenPayload) {
    return await this.reservationCustomerService.list(query, user)
  }

  /** Lễ tân xác nhận với khách (PENDING/DEPOSITED → CONFIRMED) */
  @Post(':id/confirm')
  async confirm(@Param() params: ReservationParamsDTO, @ActiveUser() user: AccessTokenPayload) {
    return await this.reservationManageService.transition(params.id, reservationAction.CONFIRM, user)
  }

  /** Khách đã ngồi vào bàn (CONFIRMED/DEPOSITED → CHECKED_IN) */
  @Post(':id/check-in')
  async checkIn(@Param() params: ReservationParamsDTO, @ActiveUser() user: AccessTokenPayload) {
    return await this.reservationManageService.transition(params.id, reservationAction.CHECK_IN, user)
  }

  /** Quá giờ mà khách không tới (PENDING/DEPOSITED/CONFIRMED → NO_SHOW) */
  @Post(':id/no-show')
  async noShow(@Param() params: ReservationParamsDTO, @ActiveUser() user: AccessTokenPayload) {
    return await this.reservationManageService.transition(params.id, reservationAction.NO_SHOW, user)
  }

  /** Bữa ăn xong (CHECKED_IN → COMPLETED) */
  @Post(':id/complete')
  async complete(@Param() params: ReservationParamsDTO, @ActiveUser() user: AccessTokenPayload) {
    return await this.reservationManageService.transition(params.id, reservationAction.COMPLETE, user)
  }

  /** Huỷ lượt đặt bàn (PENDING/DEPOSITED/CONFIRMED/CHECKED_IN → CANCELLED) */
  @Post(':id/cancel')
  async cancel(@Param() params: ReservationParamsDTO, @ActiveUser() user: AccessTokenPayload) {
    return await this.reservationManageService.transition(params.id, reservationAction.CANCEL, user)
  }
}
