import { Prisma, ReservationStatus } from '@prisma/client'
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

/**
 * Những lượt đang chiếm bàn **ngay tại thời điểm `at`** (ticket #04).
 *
 * Khung giờ `[start, start + thời lượng)` đang chạy quanh `at` khi `start ≤ at < start + thời lượng`,
 * tức `at − thời lượng < start ≤ at`. Đầu dưới **mở**: lượt `17:00–19:00` vừa nhả bàn lúc 19:00 thì
 * không còn giữ bàn của lượt 19:00. Đầu trên **đóng**: khách tới đúng giờ vẫn đang giữ bàn.
 *
 * Khác `reservationOverlapRange`: hàm kia trả lời "hai lượt có chồng lấn không" cho lúc **tạo** lượt
 * mới; hàm này trả lời "cái bàn có đang bận không" cho lúc **phục vụ tại chỗ**.
 */
export function reservationHeldAtRange(at: Date): { gt: Date; lte: Date } {
  return { gt: new Date(at.getTime() - reservationSlotMinutes * 60_000), lte: at }
}

/**
 * Trạng thái còn **giữ chỗ cho khách chưa tới** — cổng phục vụ tại chỗ (ticket #04).
 *
 * Khác `reservationSlotHoldingStatuses` đúng một chỗ: `CHECKED_IN` không nằm ở đây. Khách đã vào
 * bàn thì cái bàn là của họ — chặn đơn của chính họ là đuổi khách của mình khỏi bàn. Còn lượt
 * `PENDING`/`DEPOSITED`/`CONFIRMED` thì bàn vẫn đang chờ người khác tới.
 */
export const reservationSeatingBlockStatuses: reservationStatusType[] = [
  reservationStatus.PENDING,
  reservationStatus.DEPOSITED,
  reservationStatus.CONFIRMED,
]

/**
 * Điều kiện "bàn này đang bị một lượt giữ" để ba đường phục vụ tại chỗ dùng chung.
 *
 * Trước đây cả ba đọc cờ `TableNode.status = RESERVED`, mà cờ đó bật cho **mọi** lượt chưa kết thúc
 * chứ không biết giờ: đặt một lượt cho tuần sau là cái bàn biến khỏi danh sách phục vụ ngay hôm nay.
 * Hệ quả là lễ tân không xếp được khách vãng lai vào bàn có lượt buổi tối, và khách quét QR tại bàn
 * của mình bị từ chối chỉ vì tối nay bàn đó có lượt khác.
 *
 * Trả về `Prisma.ReservationWhereInput` chứ không phải một hàm chạy truy vấn: ba chỗ gọi đang ở ba
 * loại client khác nhau (`PrismaService`, `Prisma.TransactionClient`), nên chỉ chia sẻ phần luật.
 */
export function activeHoldWhere(tableNodeId: number, at: Date = new Date()): Prisma.ReservationWhereInput {
  const { gt, lte } = reservationHeldAtRange(at)
  return {
    tableNodeId,
    deletedAt: null,
    status: { in: reservationSeatingBlockStatuses as ReservationStatus[] },
    reservationTime: { gt, lte },
  }
}

/**
 * Giờ quán nhận khách đặt bàn trực tuyến, theo giờ địa phương của chi nhánh.
 *
 * Vì sao là hằng số chứ không phải cột trong `Branch`: schema chưa có giờ mở/đóng, và bịa ra một
 * cột cho một giá trị mọi chi nhánh cùng dùng là thêm việc bảo trì mà không thêm thông tin. Con số
 * này là nghiệp vụ của quán (mở 07:00, đóng 23:00, khung cuối là 21:00–23:00), không phải cấu hình
 * kỹ thuật.
 *
 * Trước đây đường tra khung giờ sinh 24 giờ/ngày, nên trang đặt bàn mời khách chọn 01:00, 03:00,
 * 05:00 — những giờ không ai phục vụ. Khi nào `Branch` có giờ mở/đóng riêng thì thay hằng số này
 * bằng dữ liệu của chi nhánh, giữ nguyên chỗ gọi.
 */
export const PUBLIC_SERVICE_WINDOW = {
  /** Khung sớm nhất có thể bắt đầu (07:00). */
  openHour: 7,
  /**
   * Khung muộn nhất phải KẾT THÚC trước mốc này: khung `[start, start + 120ph)` nên với `closeHour`
   * 23 thì khung cuối là 21:00–23:00. Đặt ở đây để đọc ra đúng ý "đóng cửa lúc 23:00".
   */
  closeHour: 23,
} as const
