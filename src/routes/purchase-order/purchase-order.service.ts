import { Injectable } from '@nestjs/common'

import { CACHE_KEYS } from '@/cache/cache.constant'
import { CacheService } from '@/cache/services/cache.service'
import { PurchaseOrderRepo } from '@/routes/purchase-order/purchase-order.repo'
import {
  CancelPurchaseOrderType,
  ClosePurchaseOrderType,
  CreatePurchaseOrderType,
  PurchaseOrderQueryType,
  ReceivePurchaseOrderType,
  UpdatePurchaseOrderType,
} from '@/routes/purchase-order/purchase-order.model'
import { AuditLogService } from '@/shared/service/audit-log.service'
import { PrismaService } from '@/shared/service/prisma.service'
import { RedisService } from '@/shared/service/redis.service'
import { AccessTokenPayload } from '@/shared/types/jwt.types'

/**
 * Đơn mua hàng (ticket #08, F2 đợt 2).
 *
 * Service lo phần "kể chuyện" (audit + cache), repo lo phần sổ sách. Một chỗ đáng chú ý: nhận hàng
 * làm tồn kho đổi, mà tồn kho đang được cache trong Redis cho màn hình nguyên liệu — không xoá cache
 * thì sau khi nhận hàng màn hình vẫn hiện tồn cũ và người dùng tưởng nhận hàng không ăn.
 */
@Injectable()
export class PurchaseOrderService {
  constructor(
    private readonly purchaseOrderRepo: PurchaseOrderRepo,
    private readonly prismaService: PrismaService,
    private readonly cacheService: CacheService,
    private readonly redisService: RedisService,
    private readonly auditLog: AuditLogService,
  ) {}

  async list(query: PurchaseOrderQueryType) {
    const result = await this.purchaseOrderRepo.list(query)
    return { message: 'Success.PurchaseOrders', ...result }
  }

  async getById(id: number) {
    return { message: 'Success.PurchaseOrder', data: await this.purchaseOrderRepo.findById(id) }
  }

  async create(body: CreatePurchaseOrderType, user: AccessTokenPayload) {
    const data = await this.purchaseOrderRepo.create(body, user.userId)
    await this.auditLog.recordSafe({
      actorId: user.userId,
      actorRole: user.roleName,
      action: 'PURCHASE_ORDER_CREATED',
      entityType: 'PURCHASE_ORDER',
      entityId: data.id,
      after: {
        code: data.code,
        supplierId: data.supplierId,
        status: data.status,
        totalAmount: Number(data.totalAmount),
        lines: data.lines.map((line) => ({
          ingredientId: line.ingredientId,
          orderedQty: line.orderedQty,
          unitCost: Number(line.unitCost),
        })),
      },
    })
    return { message: 'Success.PurchaseOrderCreated', data }
  }

  async update(id: number, body: UpdatePurchaseOrderType, user: AccessTokenPayload) {
    const before = await this.purchaseOrderRepo.findById(id)
    const data = await this.purchaseOrderRepo.update(id, body)
    await this.auditLog.recordSafe({
      actorId: user.userId,
      actorRole: user.roleName,
      action: 'PURCHASE_ORDER_UPDATED',
      entityType: 'PURCHASE_ORDER',
      entityId: id,
      before: { totalAmount: Number(before.totalAmount), lineCount: before.lines.length },
      after: { totalAmount: Number(data.totalAmount), lineCount: data.lines.length },
    })
    return { message: 'Success.PurchaseOrderUpdated', data }
  }

  async confirm(id: number, user: AccessTokenPayload) {
    const data = await this.purchaseOrderRepo.confirm(id)
    await this.auditLog.recordSafe({
      actorId: user.userId,
      actorRole: user.roleName,
      action: 'PURCHASE_ORDER_CONFIRMED',
      entityType: 'PURCHASE_ORDER',
      entityId: id,
      before: { status: 'DRAFT' },
      after: { status: data.status, code: data.code },
    })
    return { message: 'Success.PurchaseOrderConfirmed', data }
  }

  /**
   * Nhận hàng: một đợt có thể gồm nhiều dòng, mỗi dòng sinh MỘT phiếu nhập.
   *
   * Sau khi transaction xong mới làm hai việc ngoài sổ: audit (một bản ghi cho cả đợt, kèm từng dòng —
   * ghi 5 bản ghi lẻ thì đọc lịch sử không biết đợt nào với đợt nào) và xoá cache tồn kho của các
   * nguyên liệu vừa nhận.
   */
  async receive(id: number, body: ReceivePurchaseOrderType, user: AccessTokenPayload) {
    const { order: data, receipts } = await this.purchaseOrderRepo.receive(id, body, user.userId, {
      userId: user.userId,
      roleName: user.roleName,
    })

    await this.auditLog.recordSafe({
      actorId: user.userId,
      actorRole: user.roleName,
      action: 'PURCHASE_ORDER_RECEIVED',
      entityType: 'PURCHASE_ORDER',
      entityId: id,
      after: {
        code: data.code,
        status: data.status,
        receivedAmount: Number(data.receivedAmount),
        lines: data.lines.map((line) => ({
          lineId: line.id,
          ingredientId: line.ingredientId,
          orderedQty: line.orderedQty,
          receivedQty: line.receivedQty,
          remainingQty: line.remainingQty,
        })),
        receipts,
      },
      reason: body.note ?? null,
    })

    await this.refreshStockCache(
      data.lines.map((line) => line.ingredientId),
    )

    return { message: 'Success.PurchaseOrderReceived', data }
  }

  async cancel(id: number, body: CancelPurchaseOrderType, user: AccessTokenPayload) {
    const data = await this.purchaseOrderRepo.cancel(id, body.reason)
    await this.auditLog.recordSafe({
      actorId: user.userId,
      actorRole: user.roleName,
      action: 'PURCHASE_ORDER_CANCELLED',
      entityType: 'PURCHASE_ORDER',
      entityId: id,
      before: { status: data.status === 'CANCELLED' ? 'ORDERED' : data.status },
      after: { status: 'CANCELLED', code: data.code },
      reason: body.reason ?? null,
    })
    return { message: 'Success.PurchaseOrderCancelled', data }
  }

  async close(id: number, body: ClosePurchaseOrderType, user: AccessTokenPayload) {
    const data = await this.purchaseOrderRepo.close(id, body.reason)
    await this.auditLog.recordSafe({
      actorId: user.userId,
      actorRole: user.roleName,
      action: 'PURCHASE_ORDER_CLOSED',
      entityType: 'PURCHASE_ORDER',
      entityId: id,
      before: { status: 'PARTIALLY_RECEIVED' },
      after: {
        status: 'CLOSED',
        code: data.code,
        remaining: data.lines.map((line) => ({
          ingredientId: line.ingredientId,
          remainingQty: line.remainingQty,
        })),
      },
      reason: body.reason,
    })
    return { message: 'Success.PurchaseOrderClosed', data }
  }

  /** Tồn kho vừa đổi: xoá rồi ghi lại hash cache để màn hình nguyên liệu thấy số mới ngay */
  private async refreshStockCache(ingredientIds: number[]) {
    const ids = [...new Set(ingredientIds)]
    if (ids.length === 0) return
    const ingredients = await this.prismaService.ingredient.findMany({
      where: { id: { in: ids } },
      select: { id: true, name: true, stock: true, minStock: true, unitId: true },
    })
    for (const ingredient of ingredients) {
      const ingredientKey = CACHE_KEYS.INGREDIENT(ingredient.id)
      await this.cacheService.del(ingredientKey)
      await this.redisService.setHash(ingredientKey, {
        stock: ingredient.stock,
        minStock: ingredient.minStock || 0,
        unitId: ingredient.unitId,
        name: ingredient.name,
      })
    }
  }
}
