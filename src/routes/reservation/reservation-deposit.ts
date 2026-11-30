import { depositKind, depositKindType, reservationStatus, reservationStatusType } from '@/shared/constants/reservation.constant'

export type depositExitTreatmentType = 'FORFEIT' | 'REFUND' | 'NONE'

/**
 * Lượt đặt bàn kết thúc xấu thì tiền cọc đi đâu (ticket #03).
 *
 * Cái quyết định cách ghi tiền là **bản chất khoản cọc**, không phải việc khách gọi báo huỷ hay
 * lặng lẽ không tới — cả hai đều là khách bỏ quán, và luật thuế không đổi theo cách họ báo:
 *
 * - `SECURITY` (cọc bảo đảm, Điều 328 BLDS): mất cọc. Đó là **phạt cọc**, không phải giá dịch vụ
 *   ⇒ không doanh thu, không hoá đơn, không GTGT.
 * - `PREPAYMENT` (trả trước tiền dịch vụ): tiền ấy vẫn là tiền của khách ⇒ hoàn lại.
 *
 * Trả `NONE` cho mọi trạng thái khác: lượt còn sống thì chưa có chuyện gì để ghi, và lượt đã
 * `COMPLETED` thì tiền cọc đã đi theo hoá đơn từ trước.
 *
 * Số tiền **không** phải tham số của quyết định: hàm chỉ nói *cách*, còn *bao nhiêu* đọc từ sổ
 * (`LedgerPostingService.reservationDepositLiability`) vì cọc có thể đã được tất toán một phần.
 */
export function depositExitTreatment({
  status,
  kind,
  depositAmount,
}: {
  status: reservationStatusType
  kind: depositKindType
  depositAmount: number | null
}): depositExitTreatmentType {
  const isFailed = status === reservationStatus.CANCELLED || status === reservationStatus.NO_SHOW
  if (!isFailed) return 'NONE'
  if (depositAmount === null || depositAmount <= 0) return 'NONE'
  return kind === depositKind.PREPAYMENT ? 'REFUND' : 'FORFEIT'
}
