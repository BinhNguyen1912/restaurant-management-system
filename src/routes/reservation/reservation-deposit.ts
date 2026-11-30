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
 * Lượt chưa thu được đồng cọc nào thì số dư bằng 0 và không bút toán nào được ghi — chốt chặn nằm
 * ở sổ, không ở cột `depositAmount` của lượt.
 */
export function depositExitTreatment({
  status,
  kind,
}: {
  status: reservationStatusType
  kind: depositKindType
}): depositExitTreatmentType {
  const isFailed = status === reservationStatus.CANCELLED || status === reservationStatus.NO_SHOW
  if (!isFailed) return 'NONE'
  // Chỉ `SECURITY` mới là mất cọc. Mọi giá trị khác — kể cả giá trị lạ do dữ liệu cũ — đi theo
  // hướng trả lại tiền: không hiểu bản chất khoản cọc thì không được tự giữ tiền của khách.
  return kind === depositKind.SECURITY ? 'FORFEIT' : 'REFUND'
}
