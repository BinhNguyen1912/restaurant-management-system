import { moneyOutputSchema } from '@/shared/models/shared-money.model'
import { OrderStatus, PaymentStatus, TypeToOrderStatus } from '@/shared/constants/order.constant'
import { guestSchema } from '@/shared/models/shared-guest.model'
import { PaymentShema } from '@/shared/models/shared-payment.model'
import { ProductSchema, ProductSKUSnapshotSchema } from '@/shared/models/shared-product.model'
import { tableNodeSchema } from '@/shared/models/shared-tableNode.model'
import z from 'zod'

export const OrderQuerySchema = z.object({
  page: z.coerce.number().default(1),
  limit: z.coerce.number().default(10),
  search: z.string().optional(),
  status: z
    .enum([
      OrderStatus.PENDING,
      OrderStatus.CONFIRMED,
      OrderStatus.PREPARING,
      OrderStatus.COMPLETED,
      OrderStatus.CANCELLED,
      OrderStatus.READY,
      OrderStatus.PAID,
    ])
    .optional(),
  type: z.enum([TypeToOrderStatus.ONLINE, TypeToOrderStatus.AT_TABLE, TypeToOrderStatus.RESERVATION]).optional(),
  createdAt: z
    .string()
    .transform((val) => new Date(val))
    .optional(),
  updatedAt: z
    .string()
    .transform((val) => new Date(val))
    .optional(),
  fromDate: z.string().optional(),
  toDate: z.string().optional(),
  tableNodeId: z.coerce.number().int().positive().optional(),
})
export const OrderItemSchema = z.object({
  id: z.number(),
  productName: z.string(),
  skuValue: z.string(),
  skuId: z.number(),
  orderId: z.number(),
  createdAt: z.string().transform((val) => new Date(val)),
  image: z.string(),
  productId: z.number(),
  productTranslations: z.array(z.any()),
  quantity: z.number(),
  skuPrice: moneyOutputSchema,
  /** VAT (%) snapshot của dòng món — `null` = theo mức của đơn (`Order.taxRate`) */
  taxRate: moneyOutputSchema.nullable().optional(),
  /** huỷ món tại dòng (xem ProductSKUSnapshot.voidedAt) — thiếu ở đây là FE không biết dòng đã huỷ */
  voidedAt: z.coerce.date().nullable().optional(),
  voidedById: z.number().nullable().optional(),
  voidReason: z.string().nullable().optional(),
  /** trạng thái bếp của dòng (ticket #11) — chi tiết đơn phải thấy món bếp đã xong */
  kitchenStatus: z.enum(['PENDING', 'COOKING', 'READY']).optional(),
  sentToKitchenAt: z.coerce.date().nullable().optional(),
})

export const OrderGuestSchema = guestSchema.extend({
  tableNode: tableNodeSchema.nullable(),
})

export const OrderPaymentSchema = PaymentShema.pick({
  method: true,
  amount: true,
  status: true,
})

export const OrderTableNodeSchema = z.object({
  id: z.number(),
  name: z.string(),
})

export const OrderDetailSchema = z.object({
  id: z.number(),
  userId: z.number().nullable(),
  guestId: z.number().nullable(),
  reservationId: z.number().nullable(),
  paymentId: z.number(),
  tableNodeId: z.number().nullable(),
  status: z.enum([
    OrderStatus.PENDING,
    OrderStatus.CONFIRMED,
    OrderStatus.PREPARING,
    OrderStatus.READY,
    OrderStatus.COMPLETED,
    OrderStatus.CANCELLED,
    OrderStatus.PAID,
  ]),
  voucherSnapshotId: z.number().nullable(),
  type: z.enum([TypeToOrderStatus.ONLINE, TypeToOrderStatus.AT_TABLE, TypeToOrderStatus.RESERVATION]),
  /**
   * Tiền của đơn. Thiếu khối này thì `@ZodSerializerDto` CẮT SẠCH khỏi response (Prisma vẫn đọc
   * đủ cột qua `include`), nên phiếu tính tiền in ra `NaN đ` vì `Number(undefined)` — đúng lỗi
   * đã thấy trên trình duyệt thật. Các cột này NOT NULL kèm default trong schema nên khai báo
   * dạng bắt buộc là an toàn.
   */
  subtotal: z.number(),
  discountTotal: z.number(),
  serviceChargeRate: z.number(),
  serviceChargeAmount: z.number(),
  taxRate: z.number(),
  /**
   * Giá menu đã gồm VAT chưa — đọc từ SNAPSHOT trên đơn, không phải từ chi nhánh: đây là thứ
   * quyết định `taxTotal` được trích ra hay cộng lên, nên FE in phiếu phải thấy đúng giá trị đã
   * dùng lúc tính tiền.
   */
  pricesIncludeTax: z.boolean(),
  tipAmount: z.number(),
  taxTotal: z.number(),
  grandTotal: z.number(),
  currency: z.string(),
  receiver: z.any().nullable(),
  deletedAt: z.date().nullable(),
  createdById: z.number().nullable(),
  updatedById: z.number().nullable(),
  deletedById: z.number().nullable(),
  createdAt: z.date(),
  updatedAt: z.date(),
  createdBy: z
    .object({
      name: z.string(),
      id: z.number(),
    })
    .nullable(),
  guest: guestSchema
    .omit({
      refreshToken: true,
      refreshTokenExpiresAt: true,
    })
    .nullable(),
  payment: OrderPaymentSchema,
  tableNode: OrderTableNodeSchema.nullable(),
  items: z.array(ProductSKUSnapshotSchema),
})

export const OrdersListResSchema = z.object({
  data: z.array(OrderDetailSchema),
  limit: z.number(),
  page: z.number(),
  totalItems: z.number(),
  totalPages: z.number(),
})

export const OrderIdParamSchema = z.object({
  id: z.coerce.number().int().positive(),
})

/** Huỷ MỘT MÓN: `id` = đơn, `itemId` = dòng món (ProductSKUSnapshot.id) trong đơn đó */
export const VoidOrderItemParamSchema = z.object({
  id: z.coerce.number().int().positive(),
  itemId: z.coerce.number().int().positive(),
})

export const VoidOrderItemBodySchema = z.object({
  /** Lý do — bắt buộc: hoá đơn nhỏ hơn số món khách gọi phải giải trình được */
  reason: z.string().trim().min(1, 'Huỷ món phải ghi lý do').max(255),
})

/**
 * Chuyển đơn sang bàn khác. Cố tình KHÔNG có trường tiền nào trong body: chuyển bàn không phải
 * cách sửa hoá đơn, tiền của đơn giữ nguyên ở bàn mới.
 */
export const TransferOrderTableBodySchema = z.object({
  tableNodeId: z.number().int().positive('Bàn đích không hợp lệ'),
  /** Lý do (không bắt buộc): "khách xin bàn gần cửa" — ghi vào nhật ký để đối soát */
  reason: z.string().trim().max(255).optional(),
})

/**
 * Gộp đơn: đơn ở `:id` bị HUỶ và món dồn sang `targetOrderId`.
 *
 * Không có trường tiền nào trong body: gộp đơn không phải cách sửa hoá đơn — tiền của đơn
 * đích luôn được tính lại từ món. Chỉ `targetOrderId` và lý do.
 */
export const MergeOrdersBodySchema = z.object({
  targetOrderId: z.number().int().positive('Đơn nhận món không hợp lệ'),
  /** Lý do (không bắt buộc): "hai bàn nhập chung" — ghi vào nhật ký để đối soát */
  reason: z.string().trim().max(255).optional(),
})

/**
 * Kết quả huỷ một món: đơn SAU khi tính lại tiền.
 *
 * Không dùng `OrderDetailSchema`: include của đường ghi không có `payment`/`createdBy`, và trả về
 * đúng những trường quầy thu ngân cần để vẽ lại tổng tiền.
 */
export const VoidOrderItemResSchema = z.object({
  order: z.object({
    id: z.number(),
    status: z.enum([
      OrderStatus.PENDING,
      OrderStatus.CONFIRMED,
      OrderStatus.PREPARING,
      OrderStatus.READY,
      OrderStatus.COMPLETED,
      OrderStatus.CANCELLED,
      OrderStatus.PAID,
    ]),
    subtotal: moneyOutputSchema,
    discountTotal: moneyOutputSchema,
    // Là cột Decimal: phải qua `moneyOutputSchema` để Prisma.Decimal -> number, không thì
    // `@ZodSerializerDto` ném ZodSerializationException (500).
    serviceChargeRate: moneyOutputSchema,
    serviceChargeAmount: moneyOutputSchema,
    // Thiếu hai trường này thì FE nhận được tiền nhưng KHÔNG biết VAT mấy % / giá đã gồm thuế
    // chưa, nên phiếu sau khi huỷ món không in được dòng "VAT 8% (đã gồm trong giá)".
    taxRate: moneyOutputSchema,
    pricesIncludeTax: z.boolean(),
    taxTotal: moneyOutputSchema,
    grandTotal: moneyOutputSchema,
    items: z.array(ProductSKUSnapshotSchema),
  }),
})

export const GuestIdParamSchema = z.object({
  guestId: z.coerce.number().int().positive(),
})

/**
 * Thu tiền các đơn đang mở của một khách.
 *
 * Trước đây là `GET /orders/pay-orders-by-guest/:guestId` — một endpoint GHI tiền nhưng khai báo
 * GET, nên bị prefetch/retry/crawler gọi hộ và không có body để ghi rõ phương thức thu. Chỉ nhận
 * `CASH`; VNPay đi qua luồng tạo URL thanh toán riêng (có webhook xác nhận).
 */
/**
 * Các cách khách có thể tr� tại quầy mà KHÔNG đi qua VNPay.
 *
 * `TRANSFER` (chuyển khoản) và `CARD` (thẻ) gắn liền với tài khoản nhân tiền
 * riêng của quán/nhân viên: tiền chưa vào két, nên ghi Nợ STAFF_RECEIVABLE và tất toán
 * khi nhân viên nộp lại. VNPay không nằm trong đây vì nó có webhook xác nhận riêng.
 */
export const PAYABLE_METHODS = ['CASH', 'TRANSFER', 'CARD'] as const
export type PayableMethod = (typeof PAYABLE_METHODS)[number]

export const PayGuestOrdersSchema = z.object({
  method: z.enum(PAYABLE_METHODS).default('CASH'),
  /** ghi chú thu tiền (tuỳ chọn) — vào audit log */
  note: z.string().trim().max(255).optional(),
})
export type OrderQueryType = z.infer<typeof OrderQuerySchema>
export type OrderItemType = z.infer<typeof OrderItemSchema>
export type OrderGuestType = z.infer<typeof OrderGuestSchema>
export type OrderPaymentType = z.infer<typeof OrderPaymentSchema>
export type OrderTableNodeType = z.infer<typeof OrderTableNodeSchema>
export type OrderDetailType = z.infer<typeof OrderDetailSchema>
export type OrdersListResType = z.infer<typeof OrdersListResSchema>
export type OrderIdParamType = z.infer<typeof OrderIdParamSchema>
export type GuestIdParamType = z.infer<typeof GuestIdParamSchema>
export type PayGuestOrdersType = z.infer<typeof PayGuestOrdersSchema>
export type VoidOrderItemParamType = z.infer<typeof VoidOrderItemParamSchema>
export type VoidOrderItemBodyType = z.infer<typeof VoidOrderItemBodySchema>
export type TransferOrderTableBodyType = z.infer<typeof TransferOrderTableBodySchema>
export type MergeOrdersBodyType = z.infer<typeof MergeOrdersBodySchema>
export type VoidOrderItemResType = z.infer<typeof VoidOrderItemResSchema>
