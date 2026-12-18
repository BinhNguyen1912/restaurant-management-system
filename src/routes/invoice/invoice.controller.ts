import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common'
import { ZodSerializerDto } from 'nestjs-zod'
import { ActiveUser } from '@/shared/decorators/active-user.decorator'
import { AccessTokenPayload } from '@/shared/types/jwt.types'
import {
  InvoiceListQueryDTO,
  InvoiceOrderParamDTO,
  InvoicePageResDTO,
  InvoiceParamDTO,
  InvoiceResDTO,
  IssueInvoiceDTO,
} from '@/routes/invoice/invoice.dtos'
import { InvoiceService } from '@/routes/invoice/invoice.service'

/**
 * Phiếu tính tiền (bản in cho khách) — KHÔNG phải hoá đơn điện tử có mã của cơ quan thuế.
 * Xem ghi chú ở `invoice.model.ts`.
 */
@Controller('invoices')
export class InvoiceController {
  constructor(private readonly invoiceService: InvoiceService) {}

  /** Cấp phiếu cho đơn đã thu tiền; gọi lại trả đúng phiếu cũ (in lại), không cấp số mới */
  @Post()
  @ZodSerializerDto(InvoiceResDTO)
  async issue(@Body() body: IssueInvoiceDTO, @ActiveUser() user: AccessTokenPayload) {
    return await this.invoiceService.issue(body, user)
  }

  /** Danh sách phiếu tính tiền — tra theo số phiếu, tên khách, SĐT hoặc mã đơn */
  @Get()
  @ZodSerializerDto(InvoicePageResDTO)
  async list(@Query() query: InvoiceListQueryDTO, @ActiveUser() user: AccessTokenPayload) {
    return await this.invoiceService.list(query, user)
  }

  @Get(':id')
  @ZodSerializerDto(InvoiceResDTO)
  async getById(@Param() param: InvoiceParamDTO, @ActiveUser() user: AccessTokenPayload) {
    return await this.invoiceService.getById(param.id, user)
  }

  /** Phiếu của một đơn — màn hình đơn hàng gọi đường này để biết đã cấp phiếu chưa */
  @Get('order/:orderId')
  @ZodSerializerDto(InvoiceResDTO)
  async getByOrder(@Param() param: InvoiceOrderParamDTO, @ActiveUser() user: AccessTokenPayload) {
    return await this.invoiceService.getByOrderId(param.orderId, user)
  }
}
