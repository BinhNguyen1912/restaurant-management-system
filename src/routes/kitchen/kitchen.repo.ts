import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common'
import { KitchenItemStatus, OrderStatus, Prisma } from '@prisma/client'

import { AuditLogService } from '@/shared/service/audit-log.service'
import { PrismaService } from '@/shared/service/prisma.service'
import { KitchenItemStatusType, KitchenItemType } from '@/routes/kitchen/kitchen.model'

/** Trạng thái bếp đi MỘT chiều; chỉ số trong mảng là thứ tự tiến, không phải thứ tự enum. */
const KITCHEN_FLOW: KitchenItemStatus[] = ['PENDING', 'COOKING', 'READY']

/** Đơn đã đóng sổ thì không ai được đẩy món đi tiếp (bếp làm thêm là làm không công). */
const CLOSED_ORDER_STATUSES: OrderStatus[] = [OrderStatus.PAID, OrderStatus.COMPLETED, OrderStatus.CANCELLED]

const KITCHEN_ITEM_SELECT = {
  id: true,
  orderId: true,
  productName: true,
  skuValue: true,
  quantity: true,
  kitchenStatus: true,
  sentToKitchenAt: true,
  voidedAt: true,
  order: {
    select: {
      id: true,
      status: true,
      branchId: true,
      guestId: true,
      tableNode: { select: { name: true } },
      guest: { select: { name: true } },
    },
  },
} satisfies Prisma.ProductSKUSnapshotSelect

type KitchenItemRow = Prisma.ProductSKUSnapshotGetPayload<{ select: typeof KITCHEN_ITEM_SELECT }>

@Injectable()
export class KitchenRepo {
  constructor(
    private readonly prismaService: PrismaService,
    private readonly auditLogService: AuditLogService,
  ) {}

  /**
   * Dòng món → dòng của màn hình bếp.
   *
   * `sentToKitchenAt` nullable ở schema nhưng KHÔNG BAO GIỜ null khi đã vào đây: truy vấn lọc sẵn.
   * Vẫn kiểm tra lại thay vì `!` — một dòng lọt vào màn hình bếp mà không có giờ gửi thì màn hình
   * sẽ hiện "chờ null phút", lỗi khó truy hơn hẳn một dòng bị bỏ.
   */
  private toKitchenItem(row: KitchenItemRow): KitchenItemType | null {
    if (!row.order || !row.sentToKitchenAt) return null
    return {
      id: row.id,
      orderId: row.orderId ?? row.order.id,
      orderStatus: row.order.status,
      branchId: row.order.branchId,
      tableName: row.order.tableNode?.name ?? null,
      guestName: row.order.guest?.name ?? null,
      productName: row.productName,
      skuValue: row.skuValue,
      quantity: row.quantity,
      kitchenStatus: row.kitchenStatus,
      sentToKitchenAt: row.sentToKitchenAt,
    }
  }

  /**
   * Snapshot cho màn hình bếp.
   *
   * Chỉ lấy dòng đã gửi bếp, chưa huỷ, của đơn CHƯA đóng sổ. Đơn đã thu tiền/đã huỷ không còn trên
   * bàn nên món của nó cũng không được nằm trong cột "Xong" — nếu không, sau một tuần màn hình bếp
   * đầy món của những bàn đã về từ lâu.
   */
  async snapshot({ branchId }: { branchId?: number }): Promise<KitchenItemType[]> {
    const rows = await this.prismaService.productSKUSnapshot.findMany({
      where: {
        sentToKitchenAt: { not: null },
        voidedAt: null,
        order: {
          deletedAt: null,
          status: { notIn: CLOSED_ORDER_STATUSES },
          ...(branchId ? { branchId } : {}),
        },
      },
      orderBy: [{ sentToKitchenAt: 'asc' }, { id: 'asc' }],
      // Trần cứng: một quán đông nhất cũng không có 500 món đang làm; cắt im lặng 500 dòng còn hơn
      // treo màn hình bếp bằng một truy vấn không đáy.
      take: 500,
      select: KITCHEN_ITEM_SELECT,
    })

    return rows.map((row) => this.toKitchenItem(row)).filter((item): item is KitchenItemType => item !== null)
  }

  /**
   * Đổi trạng thái MỘT dòng món.
   *
   * Khoá dòng trong transaction rồi mới so trạng thái: hai người bấm cùng lúc (một "đang làm", một
   * "xong") thì người sau đọc số ĐÃ ghi, không phải cùng đọc `PENDING` rồi cùng ghi đè.
   */
  async updateStatus({
    itemId,
    status,
    branchId,
    actorId,
    actorRole,
  }: {
    itemId: number
    status: KitchenItemStatusType
    /** phạm vi chi nhánh của người gọi; `undefined` = ADMIN thao tác mọi chi nhánh */
    branchId?: number
    actorId: number
    actorRole?: string | null
  }): Promise<{
    item: KitchenItemType
    branchId: number
    changed: boolean
    before?: KitchenItemStatus
    /** khách của đơn — cần để báo trạng thái món về màn hình khách */
    guestId: number | null
  }> {
    return this.prismaService.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<{ id: number }[]>`
        SELECT "id" FROM "ProductSKUSnapshot" WHERE "id" = ${itemId} FOR UPDATE
      `
      if (locked.length === 0) throw new NotFoundException('Error.KitchenItemNotFound')

      const row = await tx.productSKUSnapshot.findUnique({ where: { id: itemId }, select: KITCHEN_ITEM_SELECT })
      if (!row) throw new NotFoundException('Error.KitchenItemNotFound')

      // Thứ tự kiểm tra là cố ý: "đã huỷ" và "chưa gửi bếp" phải trả lời được TRƯỚC khi dựng dòng
      // màn hình bếp — dòng chưa gửi không có hình dạng của một dòng bếp, nên dựng trước sẽ ra 404
      // "không tìm thấy", che mất lý do thật ("món này chưa gửi bếp").
      if (row.voidedAt) throw new BadRequestException('Error.KitchenItemAlreadyVoided')
      if (!row.sentToKitchenAt) throw new BadRequestException('Error.KitchenItemNotSent')

      const item = this.toKitchenItem(row)
      if (!item) throw new NotFoundException('Error.KitchenItemNotFound')

      // Chi nhánh: bếp của quán này không được bấm món của quán khác. Trả "không tìm thấy" chứ
      // không "không có quyền" — không xác nhận là món đó có tồn tại ở nơi khác.
      if (branchId && item.branchId !== branchId) throw new NotFoundException('Error.KitchenItemNotFound')

      if (CLOSED_ORDER_STATUSES.includes(item.orderStatus as OrderStatus)) {
        throw new BadRequestException('Error.KitchenOrderClosed')
      }

      const current = item.kitchenStatus
      if (current === status) {
        // Bấm hai lần (hoặc hai máy bấm cùng lúc) là chuyện thường ở bếp: trả nguyên trạng, không
        // ghi audit trùng, không phát sự kiện làm màn hình kia nhấp nháy.
        return { item, branchId: item.branchId, changed: false, guestId: row.order?.guestId ?? null }
      }
      if (KITCHEN_FLOW.indexOf(status) < KITCHEN_FLOW.indexOf(current)) {
        throw new BadRequestException('Error.KitchenStatusCannotGoBack')
      }

      await tx.productSKUSnapshot.update({
        where: { id: itemId },
        data: { kitchenStatus: status as KitchenItemStatus },
      })

      await this.auditLogService.record(
        {
          actorId,
          actorRole: actorRole ?? null,
          action: 'KITCHEN_ITEM_STATUS_CHANGED',
          entityType: 'ORDER',
          entityId: item.orderId,
          before: { itemId, kitchenStatus: current },
          after: { itemId, kitchenStatus: status },
          branchId: item.branchId,
        },
        tx,
      )

      return {
        item: { ...item, kitchenStatus: status },
        branchId: item.branchId,
        changed: true,
        before: current,
        guestId: row.order?.guestId ?? null,
      }
    })
  }

  /**
   * Gửi bếp một đơn (hoặc vài dòng vừa gọi thêm).
   *
   * Đây là cổng duy nhất đặt `sentToKitchenAt`; trước đó món không tồn tại với bếp. Cả đơn đi trong
   * một transaction: in phiếu bếp rồi mới phát hiện nửa số món không gửi được là cả bàn chờ.
   */
  async sendToKitchen({
    orderId,
    itemIds,
    branchId,
    actorId,
    actorRole,
  }: {
    orderId: number
    itemIds?: number[]
    branchId?: number
    actorId: number
    actorRole?: string | null
  }): Promise<{
    items: KitchenItemType[]
    branchId: number
    order: {
      id: number
      tableName: string | null
      guestName: string | null
      branchName: string
    }
    sentAt: Date
    sentByName: string
  }> {
    const result = await this.prismaService.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<{ id: number }[]>`SELECT "id" FROM "Order" WHERE "id" = ${orderId} FOR UPDATE`
      if (locked.length === 0) throw new NotFoundException('Error.OrderNotFound')

      const order = await tx.order.findFirst({
        where: { id: orderId, deletedAt: null, ...(branchId ? { branchId } : {}) },
        select: {
          id: true,
          status: true,
          branchId: true,
          tableNode: { select: { name: true } },
          guest: { select: { name: true } },
          branch: { select: { name: true } },
          items: {
            select: {
              id: true,
              productName: true,
              skuValue: true,
              quantity: true,
              voidedAt: true,
              sentToKitchenAt: true,
            },
          },
        },
      })
      if (!order) throw new NotFoundException('Error.OrderNotFound')
      if (CLOSED_ORDER_STATUSES.includes(order.status)) {
        throw new BadRequestException(
          order.status === OrderStatus.CANCELLED ? 'Error.OrderCancelledCannotChange' : 'Error.OrderAlreadyPaidCannotChangeMoney',
        )
      }

      const requested = itemIds?.length ? new Set(itemIds) : null
      if (requested) {
        for (const id of requested) {
          const found = order.items.find((row) => row.id === id)
          // Dòng của đơn khác, hoặc dòng đã bị xoá khỏi màn hình: nói thẳng thay vì bỏ qua im lặng
          if (!found) throw new BadRequestException('Error.OrderItemNotFound')
          if (found.voidedAt) throw new BadRequestException('Error.OrderItemAlreadyVoided')
        }
      }

      const candidates = order.items.filter(
        (row) => !row.voidedAt && !row.sentToKitchenAt && (!requested || requested.has(row.id)),
      )
      if (candidates.length === 0) {
        // Món đã gửi trước đó thì bỏ qua (bấm hai lần không phải lỗi); không còn gì MỚI mới là lỗi.
        throw new BadRequestException('Error.KitchenNothingToSend')
      }

      const sentAt = new Date()
      await tx.productSKUSnapshot.updateMany({
        where: { id: { in: candidates.map((row) => row.id) } },
        data: { sentToKitchenAt: sentAt, kitchenStatus: KitchenItemStatus.PENDING },
      })

      await this.auditLogService.record(
        {
          actorId,
          actorRole: actorRole ?? null,
          action: 'KITCHEN_ITEM_SENT',
          entityType: 'ORDER',
          entityId: orderId,
          after: {
            sentAt: sentAt.toISOString(),
            items: candidates.map((row) => ({ itemId: row.id, productName: row.productName, quantity: row.quantity })),
          },
          branchId: order.branchId,
        },
        tx,
      )

      return {
        sentAt,
        orderId: order.id,
        branchId: order.branchId,
        status: order.status,
        tableName: order.tableNode?.name ?? null,
        guestName: order.guest?.name ?? null,
        branchName: order.branch.name,
        sent: candidates,
      }
    })

    // Đọc lại qua đúng bộ chọn của màn hình bếp: payload phát đi và payload của snapshot phải cùng
    // hình dạng, nếu không màn hình nhận sự kiện sẽ chèn dòng thiếu trường.
    const items = await this.snapshot({ branchId: result.branchId })
    const wanted = new Set(result.sent.map((row) => row.id))
    const sentByName = await this.displayName(actorId)

    return {
      items: items.filter((item) => wanted.has(item.id)),
      branchId: result.branchId,
      order: {
        id: result.orderId,
        tableName: result.tableName,
        guestName: result.guestName,
        branchName: result.branchName,
      },
      sentAt: result.sentAt,
      sentByName,
    }
  }

  private async displayName(actorId: number): Promise<string> {
    const user = await this.prismaService.user.findUnique({ where: { id: actorId }, select: { name: true } })
    return user?.name ?? `Nhân viên #${actorId}`
  }
}
