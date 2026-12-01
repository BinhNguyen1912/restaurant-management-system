import { Injectable } from '@nestjs/common'

import { branchRoom, WS_EVENTS } from '@/shared/constants/others.constant'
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

  /** Phạm vi đọc: STAFF luôn bị ép về chi nhánh của mình, ADMIN xem được mọi chi nhánh */
  private async scope(user: AccessTokenPayload, requested?: number | null) {
    return resolveBranchScope(
      this.prismaService,
      { userId: user.userId, roleName: user.roleName },
      requested ?? undefined,
    )
  }

  /**
   * Snapshot trạng thái bếp. Đây là thứ màn hình gọi lúc mở và MỖI LẦN nối lại socket — chuỗi sự
   * kiện không đủ để dựng lại trạng thái sau khi mất mạng.
   */
  async snapshot(query: KitchenQueryType, user: AccessTokenPayload) {
    const branchId = await this.scope(user, query.branchId)
    const items = await this.kitchenRepo.snapshot({ branchId })
    const counts = { PENDING: 0, COOKING: 0, READY: 0 }
    for (const item of items) counts[item.kitchenStatus] += 1

    return {
      message: 'Trạng thái bếp',
      data: { items, counts, serverTime: new Date(), branchId: branchId ?? null },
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
    const branchId = await this.scope(user)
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
    const branchId = await this.scope(user)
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
