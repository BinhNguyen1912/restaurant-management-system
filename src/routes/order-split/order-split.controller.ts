import { Body, Controller, Get, HttpCode, Param, Post } from '@nestjs/common'
import { ZodSerializerDto } from 'nestjs-zod'

import { ActiveUser } from '@/shared/decorators/active-user.decorator'
import { AccessTokenPayload } from '@/shared/types/jwt.types'
import {
  CreateOrderSplitDTO,
  GuestOpenOrderSplitResDTO,
  OrderSplitParamDTO,
  OrderSplitPartParamDTO,
  OrderSplitResDTO,
  PaySplitPartDTO,
  SplitPartReceiptResDTO,
} from '@/routes/order-split/order-split.dtos'
import { OrderSplitService } from '@/routes/order-split/order-split.service'

/**
 * Tách hoá đơn (ticket #05, F4): một bàn trả tiền riêng từng người.
 *
 * Tách KHÔNG đổi tiền của hoá đơn: nó chỉ chia số đã có thành các phần, mỗi phần thu một lần. Tổng
 * các phần luôn bằng hoá đơn gốc tới từng đồng (`order-split.ts` giữ bất biến đó).
 */
@Controller('order-splits')
export class OrderSplitController {
  constructor(private readonly orderSplitService: OrderSplitService) {}

  /** Tách hoá đơn của khách đang ngồi: theo món đã chọn hoặc chia đều theo số khách */
  @Post()
  @ZodSerializerDto(OrderSplitResDTO)
  async create(@Body() body: CreateOrderSplitDTO, @ActiveUser() user: AccessTokenPayload) {
    return await this.orderSplitService.create(body, user)
  }

  /** Hoá đơn của khách đã tách chưa (null = chưa) — gọi trước khi thu cả loạt */
  @Get('guest/:guestId')
  // cùng khuôn với :id — thiếu serializer là tiền trả về dạng chuỗi, FE tự cộng là sai số
  @ZodSerializerDto(GuestOpenOrderSplitResDTO)
  async getOpenByGuest(@Param('guestId') guestId: string, @ActiveUser() user: AccessTokenPayload) {
    return await this.orderSplitService.getOpenByGuest(Number(guestId), user)
  }

  @Get(':id')
  @ZodSerializerDto(OrderSplitResDTO)
  async getById(@Param() param: OrderSplitParamDTO, @ActiveUser() user: AccessTokenPayload) {
    return await this.orderSplitService.getById(param.id, user)
  }

  /** Thu một phần: mỗi đơn trong phần nhận một `Payment` + một bút toán riêng */
  @Post(':id/parts/:partIndex/pay')
  @HttpCode(200)
  @ZodSerializerDto(OrderSplitResDTO)
  async payPart(
    @Param() param: OrderSplitPartParamDTO,
    @Body() body: PaySplitPartDTO,
    @ActiveUser() user: AccessTokenPayload,
  ) {
    return await this.orderSplitService.payPart(param.id, param.partIndex, body.note, user)
  }

  /** Phiếu in của một phần (chỉ sau khi phần đó đã thu) */
  @Get(':id/parts/:partIndex/receipt')
  @ZodSerializerDto(SplitPartReceiptResDTO)
  async getPartReceipt(@Param() param: OrderSplitPartParamDTO, @ActiveUser() user: AccessTokenPayload) {
    return await this.orderSplitService.getPartReceipt(param.id, param.partIndex, user)
  }
}
