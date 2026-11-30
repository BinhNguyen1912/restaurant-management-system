import { Body, Controller, Delete, Get, Param, Post, Put, Query } from '@nestjs/common'
import { ZodSerializerDto } from 'nestjs-zod'

import { ActiveUser } from '@/shared/decorators/active-user.decorator'
import { AccessTokenPayload } from '@/shared/types/jwt.types'
import {
  CreateSupplierDTO,
  GetSupplierResDTO,
  GetSuppliersResDTO,
  SupplierParamDTO,
  SupplierQueryDTO,
  UpdateSupplierDTO,
} from '@/routes/supplier/supplier.dtos'
import { SupplierService } from '@/routes/supplier/supplier.service'

/**
 * Danh mục nhà cung cấp (ticket #07, F2.1).
 *
 * Phiếu nhập trỏ vào đây bằng `supplierId`; cột chuỗi cũ trên phiếu vẫn giữ để bản ghi cũ đọc được.
 */
@Controller('suppliers')
export class SupplierController {
  constructor(private readonly supplierService: SupplierService) {}

  @Get()
  @ZodSerializerDto(GetSuppliersResDTO)
  async list(@Query() query: SupplierQueryDTO) {
    return await this.supplierService.list(query)
  }

  @Get(':id')
  @ZodSerializerDto(GetSupplierResDTO)
  async findById(@Param() params: SupplierParamDTO) {
    return await this.supplierService.findById(params.id)
  }

  @Post()
  @ZodSerializerDto(GetSupplierResDTO)
  async create(@Body() body: CreateSupplierDTO, @ActiveUser() user: AccessTokenPayload) {
    return await this.supplierService.create(body, { userId: user.userId, roleName: user.roleName })
  }

  @Put(':id')
  @ZodSerializerDto(GetSupplierResDTO)
  async update(
    @Param() params: SupplierParamDTO,
    @Body() body: UpdateSupplierDTO,
    @ActiveUser() user: AccessTokenPayload,
  ) {
    return await this.supplierService.update(params.id, body, { userId: user.userId, roleName: user.roleName })
  }

  /** Xoá được CHỈ khi chưa có phiếu nhập nào; đã có thì trả 400 hướng dẫn tắt `isActive` */
  @Delete(':id')
  async delete(@Param() params: SupplierParamDTO, @ActiveUser() user: AccessTokenPayload) {
    return await this.supplierService.delete(params.id, { userId: user.userId, roleName: user.roleName })
  }
}
