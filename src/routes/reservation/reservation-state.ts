import { reservationStatus, reservationStatusType } from '@/shared/constants/reservation.constant'

/**
 * Vòng đời một lượt đặt bàn — một chiều, không có đường tắt (ticket #01).
 *
 * Trước đây `ReservationStatus` có 7 trạng thái nhưng mã nguồn chỉ ghi được 2 (`DEPOSITED` khi
 * thanh toán cọc xong, `CANCELLED` khi thanh toán cọc hỏng); bốn trạng thái còn lại khai trong
 * schema mà không có đường nào tới. Lễ tân vì thế vẫn ghi sổ ngoài hệ thống.
 *
 * Quy ước: chỉ đổi trạng thái bằng **hành động nghiệp vụ**, không bằng một `PATCH status` tự do —
 * "khách không tới" và "hoàn tất" cùng là một lần UPDATE nhưng là hai chuyện khác nhau, và tiền
 * của lượt đặt bàn bám theo đúng chuyện nào đã xảy ra.
 */
export const reservationAction = {
  /** lễ tân gọi xác nhận với khách */
  CONFIRM: 'CONFIRM',
  /** khách đã ngồi vào bàn */
  CHECK_IN: 'CHECK_IN',
  /** quá giờ mà khách không tới */
  NO_SHOW: 'NO_SHOW',
  /** bữa ăn xong */
  COMPLETE: 'COMPLETE',
  /** huỷ lượt đặt bàn (kể cả khi khách đã vào bàn rồi về giữa bữa) */
  CANCEL: 'CANCEL',
} as const

export type reservationActionType = (typeof reservationAction)[keyof typeof reservationAction]

const TRANSITIONS: Record<reservationActionType, { from: reservationStatusType[]; to: reservationStatusType }> = {
  CONFIRM: {
    from: [reservationStatus.PENDING, reservationStatus.DEPOSITED],
    to: reservationStatus.CONFIRMED,
  },
  CHECK_IN: {
    from: [reservationStatus.CONFIRMED, reservationStatus.DEPOSITED],
    to: reservationStatus.CHECKED_IN,
  },
  NO_SHOW: {
    from: [reservationStatus.PENDING, reservationStatus.DEPOSITED, reservationStatus.CONFIRMED],
    to: reservationStatus.NO_SHOW,
  },
  COMPLETE: {
    from: [reservationStatus.CHECKED_IN],
    to: reservationStatus.COMPLETED,
  },
  CANCEL: {
    from: [
      reservationStatus.PENDING,
      reservationStatus.DEPOSITED,
      reservationStatus.CONFIRMED,
      reservationStatus.CHECKED_IN,
    ],
    to: reservationStatus.CANCELLED,
  },
}

/**
 * Trạng thái sau khi thực hiện `action`, hoặc `null` nếu chuyển sai chiều.
 *
 * Tham số nhận `string` có chủ ý: dữ liệu trong DB có thể mang trạng thái cũ/hành động lạ, và câu
 * trả lời đúng cho "không biết" là **từ chối**, không phải đoán bừa rồi ghi.
 */
export function nextReservationStatus(action: string, from: string): reservationStatusType | null {
  const transition = TRANSITIONS[action as reservationActionType]
  if (!transition) return null
  if (!transition.from.includes(from as reservationStatusType)) return null
  return transition.to
}

/** Các hành động còn bấm được ở trạng thái hiện tại — FE dùng để chỉ hiện nút hợp lệ. */
export function reservationActionsFor(status: string): reservationActionType[] {
  return (Object.keys(TRANSITIONS) as reservationActionType[]).filter((action) =>
    TRANSITIONS[action].from.includes(status as reservationStatusType),
  )
}

/** Đây có phải trạng thái cuối không (không còn hành động nào). */
export function isTerminalReservationStatus(status: string): boolean {
  return reservationActionsFor(status).length === 0
}
