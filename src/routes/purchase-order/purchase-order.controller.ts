import { Body, Controller, Get, HttpCode, Param, Post, Put, Query } from '@nestjs/common'
import { ZodSerializerDto } from 'nestjs-zod'

import { ActiveUser } from '@/shared/decorators/active-user.decorator'
import { AccessTokenPayload } from '@/shared/types/jwt.types'
import {
  CancelPurchaseOrderDTO,
  ClosePurchaseOrderDTO,
  CreatePurchaseOrderDTO,
  GetPurchaseOrderResDTO,
  GetPurchaseOrdersResDTO,
  PurchaseOrderParamDTO,
  PurchaseOrderQueryDTO,
  ReceivePurchaseOrderDTO,
  UpdatePurchaseOrderDTO,
} from '@/routes/purchase-order/purchase-order.dtos'
import { PurchaseOrderService } from '@/routes/purchase-order/purchase-order.service'

/**
 * Đơn mua hàng (ticket #08, F2 đợt 2).
 *
 * Luồng: tạo đơn (nháp) → xác nhận đã gửi nhà cung cấp → nhận hàng TỪNG ĐỢT (mỗi đợt sinh phiếu nhập
 * kho gắn dòng đơn) → đơn tự chuyển `RECEIVED` khi đủ. Hai đường kết thúc sớm: `cancel` (chưa nhận gì)
 * và `close` (đã nhận một phần, nhà cung cấp không giao nữa).
 */
@Controller('purchase-orders')
export class PurchaseOrderController {
  constructor(private readonly purchaseOrderService: PurchaseOrderService) {}

  @Get()
  @ZodSerializerDto(GetPurchaseOrdersResDTO)
  async list(@Query() query: PurchaseOrderQueryDTO, @ActiveUser() user: AccessTokenPayload) {
    return await this.purchaseOrderService.list(query)
  }

  @Get(':id')
  @ZodSerializerDto(GetPurchaseOrderResDTO)
  async getById(@Param() param: PurchaseOrderParamDTO) {
    return await this.purchaseOrderService.getById(param.id)
  }

  /** Tạo đơn nháp (còn sửa dòng) hoặc đặt luôn (`status: 'ORDERED'`) */
  @Post()
  @ZodSerializerDto(GetPurchaseOrderResDTO)
  async create(@Body() body: CreatePurchaseOrderDTO, @ActiveUser() user: AccessTokenPayload) {
    return await this.purchaseOrderService.create(body, user)
  }

  /** Sửa đơn NHÁP: nhà cung cấp, ngày dự kiến, ghi chú, và thay toàn bộ dòng */
  @Put(':id')
  @ZodSerializerDto(GetPurchaseOrderResDTO)
  async update(
    @Param() param: PurchaseOrderParamDTO,
    @Body() body: UpdatePurchaseOrderDTO,
    @ActiveUser() user: AccessTokenPayload,
  ) {
    return await this.purchaseOrderService.update(param.id, body, user)
  }

  @Post(':id/confirm')
  @HttpCode(200)
  @ZodSerializerDto(GetPurchaseOrderResDTO)
  async confirm(@Param() param: PurchaseOrderParamDTO, @ActiveUser() user: AccessTokenPayload) {
    return await this.purchaseOrderService.confirm(param.id, user)
  }

  /** Nhận một đợt hàng: mỗi dòng sinh một phiếu nhập kho, tồn kho cộng đúng số nhận */
  @Post(':id/receipts')
  @HttpCode(200)
  @ZodSerializerDto(GetPurchaseOrderResDTO)
  async receive(
    @Param() param: PurchaseOrderParamDTO,
    @Body() body: ReceivePurchaseOrderDTO,
    @ActiveUser() user: AccessTokenPayload,
  ) {
    return await this.purchaseOrderService.receive(param.id, body, user)
  }

  /** Huỷ đơn chưa nhận được gì (đã có hàng về thì dùng `close`) */
  @Post(':id/cancel')
  @HttpCode(200)
  @ZodSerializerDto(GetPurchaseOrderResDTO)
  async cancel(
    @Param() param: PurchaseOrderParamDTO,
    @Body() body: CancelPurchaseOrderDTO,
    @ActiveUser() user: AccessTokenPayload,
  ) {
    return await this.purchaseOrderService.cancel(param.id, body, user)
  }

  /** Đóng phần còn lại của đơn đã nhận một phần — bắt buộc nêu lý do */
  @Post(':id/close')
  @HttpCode(200)
  @ZodSerializerDto(GetPurchaseOrderResDTO)
  async close(
    @Param() param: PurchaseOrderParamDTO,
    @Body() body: ClosePurchaseOrderDTO,
    @ActiveUser() user: AccessTokenPayload,
  ) {
    return await this.purchaseOrderService.close(param.id, body, user)
  }
}
