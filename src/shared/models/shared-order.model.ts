import { moneyOutputSchema } from '@/shared/models/shared-money.model'
import { OrderStatus, TypeToOrderStatus } from '@/shared/constants/order.constant'
import { guestSchema } from '@/shared/models/shared-guest.model'
import { ProductSchema, ProductSKUSnapshotSchema } from '@/shared/models/shared-product.model'
import z from 'zod'
import { UserSchema } from './shared-user.model'

export const OrderSchema = z.object({
  id: z.number(),
  tableNodeId: z.number().nullable(),
  paymentId: z.number(),
  userId: z.number().nullable(),
  guestId: z.number().nullable(),
  reservationId: z.number().nullable(),
  status: z.enum([
    OrderStatus.PENDING,
    OrderStatus.COMPLETED,
    OrderStatus.CANCELLED,
    OrderStatus.CONFIRMED,
    OrderStatus.PREPARING,
    OrderStatus.READY,
    OrderStatus.PAID,
  ]),
  voucherSnapshotId: z.number().nullable(),
  type: z.enum([TypeToOrderStatus.AT_TABLE, TypeToOrderStatus.ONLINE, TypeToOrderStatus.RESERVATION]),
  createdById: z.number().nullable(),
  updatedById: z.number().nullable(),
  deletedById: z.number().nullable(),
  deletedAt: z.date().nullable(),
  createdAt: z.date(),
  updatedAt: z.date(),
})

export const OrderItemSchema = z
  .object({
    skuId: z.coerce.number(),
    quantity: z.coerce.number().optional(),
  })
  .transform((val) => ({
    skuId: val.skuId,
    quantity: val.quantity ?? val.quantity ?? 0,
  }))

export const OrderResSchema = OrderSchema.extend({
  items: z.array(
    z.object({
      id: z.number(),
      skuValue: z.string(),
      image: z.string(),
      productName: z.string(),
      quantity: z.number(),
      skuPrice: moneyOutputSchema,
      /** VAT (%) snapshot của dòng món — `null` = theo mức của đơn */
      taxRate: moneyOutputSchema.nullable().optional(),
      productTranslations: z.any().optional(),
      /** huỷ món tại dòng (xem ProductSKUSnapshot.voidedAt) */
      voidedAt: z.coerce.date().nullable().optional(),
      voidedById: z.number().nullable().optional(),
      voidReason: z.string().nullable().optional(),
      /** trạng thái bếp của dòng (ticket #11) — màn hình chi tiết đơn phải thấy món đã xong */
      kitchenStatus: z.enum(['PENDING', 'COOKING', 'READY']).optional(),
      sentToKitchenAt: z.coerce.date().nullable().optional(),
      product: ProductSchema.extend({
        productSKUSnapshots: z.array(ProductSKUSnapshotSchema),
      }).nullable(),
    }),
  ),
  guest: guestSchema
    .omit({
      refreshToken: true,
      refreshTokenExpiresAt: true,
    })
    .nullable()
    .optional(),
  user: UserSchema.omit({
    totpSecret: true,
  })
    .nullable()
    .optional(),
  tableNode: z
    .object({
      name: z.string(),
    })
    .nullable(),
})
export const CreateNewOrderSchema = z.array(OrderItemSchema)

/**
 * Đổi trạng thái đơn qua `PUT /orders/:id` — **KHÔNG** cho đặt PAID/COMPLETED.
 *
 * Vì sao: đường này chỉ ghi `order.status`, **không** tạo `Payment`, **không** ghi bút toán sổ cái,
 * **không** tính giá vốn. Mà báo cáo/ca két/sổ quỹ đều đọc từ sổ cái, nên một đơn bị "đánh dấu đã
 * trả tiền" ở đây sẽ **biến mất khỏi doanh thu** mà tiền mặt vẫn nằm trong két — lệch sổ không ai
 * thấy. Trạng thái "đã trả" chỉ được đặt bởi luồng thanh toán (`/orders/pay-*`, VNPay IPN).
 * STAFF có quyền PUT /orders nên lỗ hổng này reachable bằng một tài khoản nhân viên bình thường.
 */
export const UpdateOrderSchema = z.object({
  status: z.enum([
    OrderStatus.PENDING,
    OrderStatus.CONFIRMED,
    OrderStatus.PREPARING,
    OrderStatus.READY,
    OrderStatus.CANCELLED,
  ]),
  /**
   * Số lượng của MỘT dòng. Tuỳ chọn vì cùng DTO phục vụ cả **huỷ đơn**: bắt buộc gửi kèm thì
   * `PUT` chỉ-đổi-trạng-thái không tồn tại, và đường huỷ đơn đã thu (⇒ hoàn tiền, sinh bút toán
   * đảo) không ai gọi tới được. Gửi `quantity` mà thiếu `skuId` thì service chặn
   * (`Error.SkuRequiredWhenChangingQuantity`).
   */
  quantity: z.number().optional(),
  skuId: z.number().optional(),
  /**
   * Lý do — BẮT BUỘC khi huỷ đơn (kiểm ở service, để câu lỗi rõ ràng).
   * Ghi vào audit log để giải trình khi đối soát lệch (ticket #10).
   */
  reason: z.string().trim().max(500).optional(),
  /**
   * Giảm giá áp thêm trên đơn (đồng). Có giá trị thì BE tính lại tiền và ghi audit
   * `ORDER_DISCOUNT_CHANGED` với before/after — không cho sửa tiền mà không có dấu vết.
   */
  discountTotal: z.coerce.number().min(0).optional(),
})
export const UpdateOrderResSchema = z.object({
  order: OrderResSchema,
  socketId: z.string(),
})

/**
 * Kết quả chuyển bàn.
 *
 * Không dùng `UpdateOrderResSchema`: `OrderResSchema` không khai báo `tableNode`, nên
 * `@ZodSerializerDto` cắt mất bàn và FE không biết đơn đã sang bàn nào. Trả đúng thứ cần biết,
 * kèm `fromTableReleased` để thu ngân biết bàn cũ đã trống hay còn khách.
 */
export const TransferOrderTableResSchema = z.object({
  orderId: z.number(),
  tableNodeId: z.number(),
  tableName: z.string(),
  fromTableReleased: z.boolean(),
  socketId: z.string(),
})
export type TransferOrderTableResType = z.infer<typeof TransferOrderTableResSchema>

/**
 * Kết quả gộp đơn.
 *
 * `grandTotal` là tổng MỚI của đơn sống sót — không có nó thì thu ngân phải mở lại đơn để
 * biết khách trả bao nhiêu, dễ thu theo con số đã in trên phiếu cũ. `sourceTableReleased`
 * cùng nghĩa với bên chuyển bàn: bàn của đơn bị gộp đã trống hay còn khách.
 */
export const MergeOrdersResSchema = z.object({
  sourceOrderId: z.number(),
  targetOrderId: z.number(),
  /** số DÒNG MÓN còn sống đã dồn sang đơn đích (dòng đã huỷ món ở lại đơn nguồn) */
  movedLines: z.number(),
  grandTotal: z.string(),
  sourceTableReleased: z.boolean(),
})
export type MergeOrdersResType = z.infer<typeof MergeOrdersResSchema>
export type OrderType = z.infer<typeof OrderSchema>
export type OrderResType = z.infer<typeof OrderResSchema>
// export type GuestCreateNewOrder = z.infer<typeof GuestCreateNewOrderSchema>
// export type GuestCreateNewOrderType = GuestCreateNewOrder
export type CreateNewOrderType = z.infer<typeof CreateNewOrderSchema>
export type UpdateOrderType = z.infer<typeof UpdateOrderSchema>
export type UpdateOrderResType = z.infer<typeof UpdateOrderResSchema>
