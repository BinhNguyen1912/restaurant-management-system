import { resolveBranchId, resolveBranchScope } from '@/shared/service/branch.resolver'
import type { PayableMethod } from '@/routes/orders/orders.model'
import { BadRequestException, Injectable } from '@nestjs/common'

import { OrdersRepo } from '@/routes/orders/orders.repo'
import { OrderNotFoundException } from '@/routes/orders/orders.error'
import { MergeOrdersBodyType, OrderQueryType, TransferOrderTableBodyType } from '@/routes/orders/orders.model'
import { CreateNewOrderType, UpdateOrderType } from '@/shared/models/shared-order.model'
import { SharedOrdersRepo } from '@/shared/shared-repository/shared-orders.repo'
import { PrismaService } from '@/shared/service/prisma.service'

@Injectable()
export class OrdersService {
  constructor(
    private readonly ordersRepo: OrdersRepo,
    private readonly sharedOrdersRepo: SharedOrdersRepo,
    private readonly prismaService: PrismaService,
  ) {}
  async list(query: OrderQueryType, actor?: { userId?: number; roleName?: string }) {
    try {
      /**
       * READ: dùng `resolveBranchScope` (ADMIN -> undefined = **mọi chi nhánh**), không dùng
       * `resolveBranchId`. Hàm sau là resolver cho đường GHI: nó luôn trả đúng 1 chi nhánh và
       * fallback "chi nhánh active đầu tiên", nên ADMIN (branchId = null) chỉ thấy chi nhánh 1 —
       * trong khi báo cáo/tổng quan thấy cả 3. Nhìn như mất dữ liệu.
       */
      const branchId = await resolveBranchScope(this.prismaService, {
        userId: actor?.userId,
        roleName: actor?.roleName,
      })
      return await this.ordersRepo.list({ ...query, branchId })
    } catch (error) {
      throw error
    }
  }

  async getById(orderId: number, actor?: { userId?: number; roleName?: string }) {
    try {
      // Đọc theo id vẫn phải kiểm chi nhánh: không thì biết id là đọc được đơn chi nhánh khác.
      // ADMIN: undefined = không lọc (xem được đơn của mọi chi nhánh).
      const branchId = await resolveBranchScope(this.prismaService, {
        userId: actor?.userId,
        roleName: actor?.roleName,
      })
      const order = await this.ordersRepo.getById(orderId, branchId)
      if (!order) throw OrderNotFoundException
      return order
    } catch (error) {
      throw error
    }
  }
  async update({
    orderId,
    body,
    updatedById,
    actorRole,
  }: {
    orderId: number
    body: UpdateOrderType
    updatedById: number
    actorRole?: string | null
  }) {
    try {
      // GHI cũng phải kiểm chi nhánh: trước đây STAFF chi nhánh A sửa/huỷ được đơn chi nhánh B
      // bằng cách biết `id` (đọc thì đã lọc, ghi thì chưa).
      const branchId = await resolveBranchScope(this.prismaService, { userId: updatedById, roleName: actorRole })
      return await this.sharedOrdersRepo.updateOrder({ data: { ...body, orderId }, updatedById, actorRole, branchId })
    } catch (error) {
      throw error
    }
  }
  /**
   * Huỷ một món trong đơn. Kiểm chi nhánh như mọi đường GHI khác: biết `itemId` không được
   * phép huỷ món của chi nhánh khác.
   */
  async voidItem({
    orderId,
    itemId,
    reason,
    voidedById,
    actorRole,
  }: {
    orderId: number
    itemId: number
    reason: string
    voidedById: number
    actorRole?: string | null
  }) {
    const branchId = await resolveBranchScope(this.prismaService, { userId: voidedById, roleName: actorRole })
    const { order } = await this.sharedOrdersRepo.voidOrderItem({
      orderId,
      itemId,
      reason,
      voidedById,
      actorRole,
      branchId,
    })
    return { order }
  }

  /**
   * Chuyển đơn sang bàn khác. Kiểm chi nhánh như mọi đường GHI khác: biết `orderId` không được
   * phép chuyển đơn của chi nhánh khác sang bàn của mình.
   */
  async transferTable({
    orderId,
    body,
    updatedById,
    actorRole,
  }: {
    orderId: number
    body: TransferOrderTableBodyType
    updatedById: number
    actorRole?: string | null
  }) {
    const branchId = await resolveBranchScope(this.prismaService, { userId: updatedById, roleName: actorRole })
    return await this.sharedOrdersRepo.transferTable({
      orderId,
      tableNodeId: body.tableNodeId,
      reason: body.reason,
      updatedById,
      actorRole,
      branchId,
    })
  }

  /**
   * Gộp đơn (đơn `:id` bị huỷ, món dồn sang `targetOrderId`). Kiểm chi nhánh trên CẢ HAI đơn:
   * biết `orderId` không được phép gộp đơn của chi nhánh khác vào đơn của mình — làm vậy là
   * chuyển doanh thu giữa hai chi nhánh.
   */
  async mergeOrders({
    orderId,
    body,
    updatedById,
    actorRole,
  }: {
    orderId: number
    body: MergeOrdersBodyType
    updatedById: number
    actorRole?: string | null
  }) {
    const branchId = await resolveBranchScope(this.prismaService, { userId: updatedById, roleName: actorRole })
    return await this.sharedOrdersRepo.mergeOrders({
      sourceOrderId: orderId,
      targetOrderId: body.targetOrderId,
      reason: body.reason,
      updatedById,
      actorRole,
      branchId,
    })
  }

  async createOrderForGuest({
    guestId,
    orderItems,
    createdById,
    voucherCode,
  }: {
    guestId: number
    orderItems: CreateNewOrderType
    createdById: number
    voucherCode?: string
  }) {
    try {
      return await this.sharedOrdersRepo.CreateOrdersForGuest({ guestId, orderItems, createdById, voucherCode })
    } catch (error) {
      console.log('[ERROR.ORDER-REPO]', error)

      throw error
    }
  }
  async payOrdersByGuest({
    guestId,
    updatedById,
    method = 'CASH',
    note,
  }: {
    guestId: number
    updatedById: number
    method?: PayableMethod
    note?: string
  }) {
    try {
      return await this.ordersRepo.payOrdersByGuest({ guestId, updatedById, method, note })
    } catch (error) {
      throw error
    }
  }
}
