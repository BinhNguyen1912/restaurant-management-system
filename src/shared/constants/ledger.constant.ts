/**
 * Các loại bút toán **thu tiền thật** và tài khoản nhận tiền tương ứng.
 *
 * Một nguồn duy nhất cho cả 3 nơi: đối soát theo kỳ (`reconciliation.service`), phát hiện payment
 * chưa có bút toán (`ledger-entry.repo.paymentsWithoutEntry`) và kiểm tra toàn vẹn sổ. Trước đây
 * mỗi nơi hard-code `['ORDER_PAID_CASH','ORDER_PAID_VNPAY']`, nên bút toán **đặt cọc**
 * (`RESERVATION_DEPOSIT`, cũng `refId = paymentId`) bị coi là thiếu ⇒ ngày nào cũng báo lệch giả.
 */
export const RECEIVING_REF_TYPES = {
  ORDER_PAID_CASH: 'CASH',
  ORDER_PAID_VNPAY: 'VNPAY_CLEARING',
  RESERVATION_DEPOSIT: 'VNPAY_CLEARING',
  /*
   * Khách trả qua tài khoản NHÂN VIÊN (chuyển khoản/ví điện tử): tiền đã thu thật, nhưng vào
   * `STAFF_RECEIVABLE` chứ không vào `CASH`. Thiếu dòng này thì hai chỗ vỡ:
   *  - kiểm tra toàn vẹn coi payment đó là "đã thu mà chưa ghi sổ" → báo động giả mỗi ngày;
   *  - đối soát tiền mặt đem số này so với tài khoản CASH → lệch có hệ thống đúng bằng số tiền
   *    khách chuyển khoản.
   */
  ORDER_PAID_STAFF_ACCOUNT: 'STAFF_RECEIVABLE',
} as const

export type ReceivingRefType = keyof typeof RECEIVING_REF_TYPES

export const RECEIVING_REF_TYPE_LIST = Object.keys(RECEIVING_REF_TYPES) as ReceivingRefType[]
