import { Controller, Get } from '@nestjs/common'
import { Throttle } from '@nestjs/throttler'
import { ZodSerializerDto } from 'nestjs-zod'
import { IsPublic } from '@/shared/decorators/auth.decorator'
import { BranchService } from './branch.service'
import { PublicBranchListResDTO } from './branch.dtos'

/**
 * Chi nhánh cho khách đặt bàn — KHÔNG cần đăng nhập.
 *
 * Tách khỏi `BranchController` thay vì thêm `@IsPublic` vào đó: controller kia còn có tạo/sửa chi
 * nhánh và trả số liệu vận hành. Đặt route công khai cạnh các route ghi là cách nhanh nhất để một
 * lần copy-paste "mở" nhầm cả cụm. Ở đây cả tệp chỉ có một route đọc.
 *
 * Không có `@SkipThrottle`: đây là route đọc nhưng vẫn giữ bucket chung để một script không quét
 * liên tục; mức 30/phút là quá đủ cho một form đặt bàn (mở trang = 1 lần gọi).
 */
@Controller('public/branches')
@IsPublic()
export class BranchPublicController {
  constructor(private readonly branchService: BranchService) {}

  @Get()
  @Throttle({ default: { limit: process.env.NODE_ENV === 'test' ? 10_000 : 30, ttl: 60_000 } })
  @ZodSerializerDto(PublicBranchListResDTO)
  async list() {
    return await this.branchService.listPublic()
  }
}
