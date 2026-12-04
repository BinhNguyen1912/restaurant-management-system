import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common'
import { ZodSerializerDto } from 'nestjs-zod'

import { ActiveRole } from '@/shared/decorators/active-role.decorator'
import { ActiveUser } from '@/shared/decorators/active-user.decorator'
import { AccessTokenPayload } from '@/shared/types/jwt.types'
import {
  KitchenItemParamDTO,
  KitchenOrderParamDTO,
  KitchenQueryDTO,
  KitchenSnapshotResDTO,
  SendToKitchenDTO,
  SendToKitchenResDTO,
  ServeOrderDTO,
  ServeOrderResDTO,
  UpdateKitchenItemStatusDTO,
  UpdateKitchenItemStatusResDTO,
} from '@/routes/kitchen/kitchen.dtos'
import { KitchenService } from '@/routes/kitchen/kitchen.service'

/**
 * Màn hình bếp (ticket #11, F5).
 *
 * Ba việc: đọc snapshot, chuyển trạng thái một dòng món, và "gửi bếp" cho một đơn. Không có đường
 * đọc nào trả tiền/giá — màn hình này đặt ở chỗ khách nhìn thấy được.
 */
@Controller('kitchen')
export class KitchenController {
  constructor(private readonly kitchenService: KitchenService) {}

  /**
   * Snapshot: mọi dòng đã gửi bếp, chưa huỷ, của đơn chưa đóng sổ.
   *
   * Màn hình bếp gọi endpoint này lúc mở VÀ mỗi lần socket nối lại; tin chuỗi sự kiện sau khi mất
   * mạng là mất đúng những món gửi trong lúc mất mạng.
   */
  @Get('items')
  @ZodSerializerDto(KitchenSnapshotResDTO)
  async snapshot(@Query() query: KitchenQueryDTO, @ActiveUser() user: AccessTokenPayload) {
    return await this.kitchenService.snapshot(query, user)
  }

  /**
   * Chuyển trạng thái một dòng. PATCH vì chỉ đổi một trường của dòng, không phải một thao tác
   * nghiệp vụ có hậu quả tiền nong.
   */
  @Patch('items/:id/status')
  @ZodSerializerDto(UpdateKitchenItemStatusResDTO)
  async updateStatus(
    @Param() param: KitchenItemParamDTO,
    @Body() body: UpdateKitchenItemStatusDTO,
    @ActiveUser() user: AccessTokenPayload,
    @ActiveRole('name') roleName: string,
  ) {
    return await this.kitchenService.updateStatus({
      itemId: param.id,
      body,
      user,
      actorRole: roleName,
    })
  }

  /** POST chứ không PATCH: gửi bếp là thao tác có nhật ký (ai gửi, gửi món nào), không phải sửa đơn */
  @Post('orders/:orderId/send')
  @HttpCode(200)
  @ZodSerializerDto(SendToKitchenResDTO)
  async sendToKitchen(
    @Param() param: KitchenOrderParamDTO,
    @Body() body: SendToKitchenDTO,
    @ActiveUser() user: AccessTokenPayload,
    @ActiveRole('name') roleName: string,
  ) {
    return await this.kitchenService.sendToKitchen({
      orderId: param.orderId,
      body,
      user,
      actorRole: roleName,
    })
  }

  /**
   * "Đã lên món" — người phục vụ bưng món ra bàn, đơn chuyển `COMPLETED`.
   *
   * POST chứ không PATCH: đây là mốc nghiệp vụ có nhật ký (ai lên món, lúc nào), không phải sửa
   * một trường. Trả thêm `orderStatus` để màn hình cập nhật được ngay.
   */
  @Post('orders/:orderId/serve')
  @HttpCode(200)
  @ZodSerializerDto(ServeOrderResDTO)
  async serve(
    @Param() param: KitchenOrderParamDTO,
    @Body() _body: ServeOrderDTO,
    @ActiveUser() user: AccessTokenPayload,
    @ActiveRole('name') roleName: string,
  ) {
    return await this.kitchenService.serveOrder({
      orderId: param.orderId,
      user,
      actorRole: roleName,
    })
  }
}
