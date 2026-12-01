import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common'

import { branchRoom, WS_EVENTS } from '@/shared/constants/others.constant'
import { roleName } from '@/shared/constants/role.constant'
import { resolveBranchScope } from '@/shared/service/branch.resolver'
import { PrismaService } from '@/shared/service/prisma.service'
import { AccessTokenPayload } from '@/shared/types/jwt.types'
import { AppGateway } from '@/webSockets/app.gateway'
import {
  KitchenItemStatusType,
  KitchenQueryType,
  SendToKitchenType,
  UpdateKitchenItemStatusType,
} from '@/routes/kitchen/kitchen.model'
import { KitchenRepo } from '@/routes/kitchen/kitchen.repo'

/**
 * Màn hình bếp (ticket #11, F5).
 *
 * Trách nhiệm ở đây chỉ là: quyết định PHẠM VI chi nhánh, gọi repo, rồi phát sự kiện cho các màn
 * hình bếp đang mở. Phép kiểm trạng thái nằm trong repo (cùng transaction với chỗ ghi) — đặt ở
 * service là mở đường cho hai người bấm cùng lúc cùng qua cửa.
 */
@Injectable()
export class KitchenService {
  constructor(
    private readonly kitchenRepo: KitchenRepo,
    private readonly prismaService: PrismaService,
    private readonly appGateway: AppGateway,
  ) {}

  /**
   * Phạm vi ĐỌC của màn hình bếp: **đúng một chi nhánh**, luôn là chi nhánh của người đang đăng nhập.
   *
   * Không dùng `resolveBranchScope` ở đây: hàm đó cho ADMIN xem toàn hệ thống — đúng cho sổ cái và
   * báo cáo, sai cho bếp. Bếp của hai chi nhánh là hai hàng đợi khác nhau; trộn lại thì món ra nhầm
   * quán, và đó là mặc định cũ (ADMIN không truyền `branchId` thì nhận món của mọi chi nhánh).
   *
   * Ba nhánh của quy tắc:
   *  - Nhân viên gắn chi nhánh — kể cả ADMIN có chi nhánh: chi nhánh của chính họ, BỎ QUA `branchId`
   *    client gửi. Đăng nhập ở chi nhánh nào thì chỉ biết chi nhánh đó.
   *  - ADMIN không gắn chi nhánh: phải chọn chi nhánh, không chọn thì 400. Đoán hộ là đoán sai.
   *  - GUEST: không có đường vào bếp (token khách mang `userId = Guest.id`, tra bảng `User` sẽ ra
   *    nhầm người).
   */
  private async readScope(user: AccessTokenPayload, requested?: number | null): Promise<number> {
    if (user.roleName === roleName.GUEST) throw new ForbiddenException('Error.PermissionDenied')

    const own = await this.prismaService.user.findUnique({
      where: { id: user.userId },
      select: { branchId: true },
    })
    if (own?.branchId) return own.branchId

    if (user.roleName === roleName.ADMIN && requested) return requested
    throw new BadRequestException('Error.BranchRequired')
  }

  /**
   * Phạm vi GHI (gửi bếp, đổi trạng thái món): chi nhánh của chính người dùng, còn ADMIN không gắn
   * chi nhánh thì `undefined` = không lọc — vì chi nhánh đã do chính ĐƠN HÀNG quyết định (bếp của
   * đơn nào thì làm món đơn đó). Không dùng `readScope` ở đây: bắt người dùng chọn chi nhánh trước
   * khi gửi bếp là bắt họ khai lại thứ đơn hàng đã nói.
   */
  private async writeScope(user: AccessTokenPayload): Promise<number | undefined> {
    return resolveBranchScope(this.prismaService, { userId: user.userId, roleName: user.roleName })
  }

  /**
   * Snapshot trạng thái bếp. Đây là thứ màn hình gọi lúc mở và MỖI LẦN nối lại socket — chuỗi sự
   * kiện không đủ để dựng lại trạng thái sau khi mất mạng.
   */
  async snapshot(query: KitchenQueryType, user: AccessTokenPayload) {
    const branchId = await this.readScope(user, query.branchId)
    const items = await this.kitchenRepo.snapshot({ branchId })
    const counts = { PENDING: 0, COOKING: 0, READY: 0 }
    for (const item of items) counts[item.kitchenStatus] += 1

    return {
      message: 'Trạng thái bếp',
      data: { items, counts, serverTime: new Date(), branchId },
    }
  }

  async updateStatus({
    itemId,
    body,
    user,
    actorRole,
  }: {
    itemId: number
    body: UpdateKitchenItemStatusType
    user: AccessTokenPayload
    actorRole?: string | null
  }) {
    const branchId = await this.writeScope(user)
    const result = await this.kitchenRepo.updateStatus({
      itemId,
      status: body.status as KitchenItemStatusType,
      branchId,
      actorId: user.userId,
      actorRole,
    })

    // Bấm hai lần / hai máy cùng bấm: trạng thái không đổi thì không phát lại, để màn hình kia
    // không nhảy số đếm hai lần.
    if (result.changed) {
      this.emit(result.branchId, WS_EVENTS.KITCHEN_ITEM_STATUS, {
        orderId: result.item.orderId,
        branchId: result.branchId,
        item: result.item,
      })
    }

    return { message: 'Đã cập nhật trạng thái bếp', data: result.item }
  }

  async sendToKitchen({
    orderId,
    body,
    user,
    actorRole,
  }: {
    orderId: number
    body: SendToKitchenType
    user: AccessTokenPayload
    actorRole?: string | null
  }) {
    const branchId = await this.writeScope(user)
    const result = await this.kitchenRepo.sendToKitchen({
      orderId,
      itemIds: body.itemIds,
      branchId,
      actorId: user.userId,
      actorRole,
    })

    this.emit(result.branchId, WS_EVENTS.KITCHEN_ITEMS_SENT, {
      orderId: result.order.id,
      branchId: result.branchId,
      items: result.items,
      sentAt: result.sentAt,
    })

    return {
      message: 'Đã gửi bếp',
      data: {
        items: result.items,
        ticket: {
          orderId: result.order.id,
          tableName: result.order.tableName,
          guestName: result.order.guestName,
          branchName: result.order.branchName,
          sentAt: result.sentAt,
          sentByName: result.sentByName,
          items: result.items.map((item) => ({
            id: item.id,
            productName: item.productName,
            skuValue: item.skuValue,
            quantity: item.quantity,
          })),
        },
      },
    }
  }

  /**
   * Phát cho room của chi nhánh. `server` có thể chưa có (chạy test không mở cổng, tiến trình CLI)
   * — nuốt lỗi phát sự kiện, vì sự kiện chỉ là gợi ý: màn hình bếp vẫn lấy được snapshot.
   */
  private emit(branchId: number, event: string, payload: unknown) {
    this.appGateway.server?.to(branchRoom(branchId)).emit(event, payload)
  }
}
