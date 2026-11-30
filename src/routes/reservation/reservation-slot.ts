import { reservationStatus, reservationStatusType } from '@/shared/constants/reservation.constant'

/**
 * Khung giờ một lượt đặt bàn chiếm của cái bàn (ticket #02 / plan §F1 lát cắt 2).
 *
 * Trước đây bàn được giữ bằng cờ `TableNode.status = RESERVED`, không hề biết giờ: đặt một lượt
 * cho tuần sau là cái bàn biến mất khỏi bản đồ ngay hôm nay, và ngược lại hai khách vẫn có thể
 * cùng "giữ" một bàn ở hai khung giờ chồng nhau vì không có gì kiểm tra.
 *
 * Thời lượng phục vụ là hằng số chứ không phải trường nhập: chưa ai nhập, và một ô trống/sai đơn vị
 * (phút hay giờ?) làm cả ràng buộc vô nghĩa. Muốn có lượt dài hơn (đặt tiệc) thì thêm cột thời
 * lượng + validate — khi đó `reservationOverlapRange` phải đổi theo, vì nó dựa vào việc MỌI lượt
 * cùng dài bằng nhau.
 */
export const reservationSlotMinutes = 120

/**
 * Trạng thái còn giữ khung giờ của bàn.
 *
 * Huỷ và khách không tới thì khung giờ đó trả lại cho quán; đã ăn xong thì bàn cũng trống, nên ba
 * trạng thái này không chiếm giờ. Còn `CHECKED_IN` vẫn chiếm: khách đang ngồi, bàn chưa về.
 */
export const reservationSlotHoldingStatuses: reservationStatusType[] = [
  reservationStatus.PENDING,
  reservationStatus.DEPOSITED,
  reservationStatus.CONFIRMED,
  reservationStatus.CHECKED_IN,
]

/** Khoảng thời gian `[start, start + thời lượng)` mà một lượt đặt bàn giữ bàn. */
export function reservationSlotWindow(start: Date): { start: Date; end: Date } {
  return { start, end: new Date(start.getTime() + reservationSlotMinutes * 60_000) }
}

/**
 * Khoảng `reservationTime` của những lượt có thể chồng lấn với một lượt bắt đầu ở `start`.
 *
 * Hai khung nửa mở chạm mép (`19:00–21:00` và `21:00–23:00`) là hai lượt kế tiếp, không chồng lấn,
 * nên hai đầu khoảng đều **mở**: `start - thời lượng < reservationTime < start + thời lượng`.
 */
export function reservationOverlapRange(start: Date): { gt: Date; lt: Date } {
  const { end } = reservationSlotWindow(start)
  return { gt: new Date(start.getTime() - reservationSlotMinutes * 60_000), lt: end }
}
