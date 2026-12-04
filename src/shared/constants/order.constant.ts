export const OrderStatus = {
  PENDING: 'PENDING',
  CONFIRMED: 'CONFIRMED',
  PREPARING: 'PREPARING',
  COMPLETED: 'COMPLETED',
  CANCELLED: 'CANCELLED',
  READY: 'READY',
  PAID: 'PAID',
} as const
export type OrderStatusType = (typeof OrderStatus)[keyof typeof OrderStatus]

/**
 * Đơn còn đang phục vụ trên bàn (chưa đóng sổ).
 *
 * CÓ `COMPLETED`: "đã lên món" xong thì khách vẫn ngồi ăn và trả tiền sau. Chỉ `PAID` (đã thu) và
 * `CANCELLED` (đã huỷ) mới thôi là đơn đang mở.
 */
export const OPEN_ORDER_STATUSES: OrderStatusType[] = [
  OrderStatus.PENDING,
  OrderStatus.CONFIRMED,
  OrderStatus.PREPARING,
  OrderStatus.READY,
  OrderStatus.COMPLETED,
]

/**
 * Đơn CHƯA THU TIỀN — tập dùng chung cho mọi chỗ hỏi "còn nợ không?".
 *
 * Vì sao phải là một hằng số: chỗ thu tiền, chỗ đóng bàn, chỗ dò thanh toán thiếu và báo cáo doanh
 * thu đều phải trả lời cùng một câu. Trước đây mỗi nơi tự viết
 * `[PENDING, CONFIRMED, PREPARING, READY]` — thiếu `COMPLETED`. Hậu quả thật: bấm "Đã lên món" là đơn
 * biến khỏi danh sách chờ thanh toán và **bàn đóng được dù còn nợ**. DB local đã có 3 đơn như vậy.
 *
 * `COMPLETED` nằm TRƯỚC `PAID` trong bảng chuyển trạng thái: phục vụ xong ≠ đã thu tiền.
 */
export const UNPAID_ORDER_STATUSES: OrderStatusType[] = [...OPEN_ORDER_STATUSES]

export const TypeToOrderStatus = {
  ONLINE: 'ONLINE',
  AT_TABLE: 'AT_TABLE',
  RESERVATION: 'RESERVATION',
} as const
export type TypeToOrderStatusType = (typeof TypeToOrderStatus)[keyof typeof TypeToOrderStatus]

export const PaymentStatus = {
  SUCCESS: 'SUCCESS',
  FAILED: 'FAILED',
  PENDING: 'PENDING',
  REFUNDED: 'REFUNDED',
  PARTIALLY_REFUNDED: 'PARTIALLY_REFUNDED',
} as const
export type PaymentStatusType = (typeof PaymentStatus)[keyof typeof PaymentStatus]

/** Cach thu tien (ADR 0001 D6) */
export const PaymentMethod = {
  CASH: 'CASH',
  VNPAY: 'VNPAY',
  CARD: 'CARD',
  TRANSFER: 'TRANSFER',
} as const
export type PaymentMethodType = (typeof PaymentMethod)[keyof typeof PaymentMethod]
