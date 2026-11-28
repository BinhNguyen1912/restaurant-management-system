export const reservationStatus = {
  PENDING: 'PENDING',
  CONFIRMED: 'CONFIRMED',
  CHECKED_IN: 'CHECKED_IN',
  COMPLETED: 'COMPLETED',
  CANCELLED: 'CANCELLED',
  NO_SHOW: 'NO_SHOW',
  DEPOSITED: 'DEPOSITED',
} as const
export type reservationStatusType = (typeof reservationStatus)[keyof typeof reservationStatus]

/**
 * Bản chất khoản cọc của lượt đặt bàn — quyết định cách hạch toán khi khách bỏ đơn.
 *
 * - `SECURITY` (cọc bảo đảm thực hiện hợp đồng, Điều 328 BLDS 2015): khách không tới thì mất
 *   cọc; đó là **phạt cọc**, không phải giá của hàng hoá/dịch vụ đã bán ⇒ không xuất hoá đơn,
 *   không tính GTGT.
 * - `PREPAYMENT` (trả trước tiền dịch vụ): là **doanh thu nhận trước** ⇒ phải xuất hoá đơn và
 *   tính GTGT như bán hàng bình thường.
 *
 * Cùng một số tiền, hai cách ghi, hai nghĩa thuế khác nhau — nên đây là dữ liệu chứ không phải
 * suy đoán của kế toán sau này.
 */
export const depositKind = {
  SECURITY: 'SECURITY',
  PREPAYMENT: 'PREPAYMENT',
} as const
export type depositKindType = (typeof depositKind)[keyof typeof depositKind]
