import {
  canApplyDeposit,
  canApplyPaymentFailure,
  isReservationClosed,
  nextReservationStatus,
  releasesReservedTable,
  reservationActionsFor,
} from './reservation-state'
import { reservationSlotHoldingStatuses } from './reservation-slot'
import { reservationStatusType } from '@/shared/constants/reservation.constant'
import { ReservationStatus } from '@prisma/client'

/**
 * Ma trận vòng đời đặt bàn (ticket #01).
 *
 * Bảng dưới đây là NGUỒN SỰ THẬT viết tay từ nghiệp vụ lễ tân, không suy ra từ code:
 * - `PENDING`  : khách vừa đặt, chưa xác nhận.
 * - `DEPOSITED`: đã thu cọc (chỉ VNPay/handler đặt được vào trạng thái này).
 * - `CONFIRMED`: lễ tân đã xác nhận với khách.
 * - `CHECKED_IN`: khách đã ngồi vào bàn.
 * - `COMPLETED`, `CANCELLED`, `NO_SHOW`: trạng thái cuối.
 */
const ALLOWED: { action: string; from: string[]; to: string }[] = [
  { action: 'CONFIRM', from: ['PENDING', 'DEPOSITED'], to: 'CONFIRMED' },
  { action: 'CHECK_IN', from: ['CONFIRMED', 'DEPOSITED'], to: 'CHECKED_IN' },
  { action: 'NO_SHOW', from: ['PENDING', 'DEPOSITED', 'CONFIRMED'], to: 'NO_SHOW' },
  { action: 'COMPLETE', from: ['CHECKED_IN'], to: 'COMPLETED' },
  // Huỷ được cả khi khách đã vào bàn: khách đi về giữa bữa là chuyện có thật, và tiền của
  // lượt đó phải xử lý được (nhánh tiền nằm ở ticket #03).
  { action: 'CANCEL', from: ['PENDING', 'DEPOSITED', 'CONFIRMED', 'CHECKED_IN'], to: 'CANCELLED' },
]

const ALL_STATUSES = ['PENDING', 'DEPOSITED', 'CONFIRMED', 'CHECKED_IN', 'COMPLETED', 'CANCELLED', 'NO_SHOW']
const ALL_ACTIONS = ['CONFIRM', 'CHECK_IN', 'NO_SHOW', 'COMPLETE', 'CANCEL']

describe('ma trận chuyển trạng thái đặt bàn', () => {
  it.each(ALLOWED.flatMap((row) => row.from.map((from) => ({ action: row.action, from, to: row.to }))))(
    '$from --$action-> $to',
    ({ action, from, to }) => {
      expect(nextReservationStatus(action as any, from as any)).toBe(to)
    },
  )

  it.each(
    ALL_ACTIONS.flatMap((action) => ALL_STATUSES.map((from) => ({ action, from }))).filter(
      (c) => !ALLOWED.some((row) => row.action === c.action && row.from.includes(c.from)),
    ),
  )('$from --$action-> bị từ chối', ({ action, from }) => {
    expect(nextReservationStatus(action as any, from as any)).toBeNull()
  })

  it('trạng thái cuối không còn hành động nào', () => {
    for (const terminal of ['COMPLETED', 'CANCELLED', 'NO_SHOW'] as const) {
      expect(reservationActionsFor(terminal)).toEqual([])
      for (const action of ALL_ACTIONS) {
        expect(nextReservationStatus(action as any, terminal)).toBeNull()
      }
    }
  })

  it('chỉ cho khách vào bàn từ lượt đã xác nhận hoặc đã cọc', () => {
    expect(reservationActionsFor('PENDING')).not.toContain('CHECK_IN')
    expect(reservationActionsFor('CONFIRMED')).toContain('CHECK_IN')
    expect(reservationActionsFor('DEPOSITED')).toContain('CHECK_IN')
  })

  it('hành động lạ không làm gì cả (không đoán bừa)', () => {
    expect(nextReservationStatus('TELEPORT' as any, 'PENDING' as any)).toBeNull()
  })
})

/**
 * Nhả bàn không phải chuyện của riêng ai: nếu quy tắc nằm rải ở nơi ghi trạng thái thì các đường
 * ghi khác nhau sẽ nhả bàn khác nhau, và có đường quên nhả ⇒ bàn chết vĩnh viễn.
 */
describe('bàn được nhả khi lượt đi tới trạng thái kết thúc nào', () => {
  it('nhả khi lượt không còn giữ khung giờ: huỷ, không tới, đã ăn xong', () => {
    expect(releasesReservedTable('CANCELLED')).toBe(true)
    expect(releasesReservedTable('NO_SHOW')).toBe(true)
    // Khác ticket #01: ăn xong cũng trả khung giờ lại cho quán (xem reservation-slot.ts), nên cờ
    // bàn phải tắt theo — nếu không, bàn vừa phục vụ xong vẫn hiện "đã đặt trước" với mọi người.
    expect(releasesReservedTable('COMPLETED')).toBe(true)
  })

  it('không nhả khi khách còn giữ khung giờ', () => {
    const holding: reservationStatusType[] = ['PENDING', 'DEPOSITED', 'CONFIRMED', 'CHECKED_IN']
    for (const status of holding) {
      expect(releasesReservedTable(status)).toBe(false)
    }
  })

  it('luật nhả bàn đúng bằng phần bù của luật giữ khung giờ', () => {
    // Hai luật này từng viết riêng và đã lệch nhau (COMPLETED trả giờ mà không trả cờ bàn).
    const allStatuses: reservationStatusType[] = [
      'PENDING',
      'DEPOSITED',
      'CONFIRMED',
      'CHECKED_IN',
      'CANCELLED',
      'NO_SHOW',
      'COMPLETED',
    ]
    for (const status of allStatuses) {
      expect(releasesReservedTable(status)).toBe(!reservationSlotHoldingStatuses.includes(status))
    }
  })
})

/**
 * Đường ghi của thanh toán cọc. IPN VNPay có thể về muộn hoặc gửi lại, nên "cứ ghi DEPOSITED" là
 * cách hồi sinh một lượt đã huỷ/đã hoàn tất.
 */
describe('thanh toán cọc chỉ ghi được khi lượt còn chờ', () => {
  it('nhận cọc cho lượt còn chờ, và cho IPN gửi lại', () => {
    expect(canApplyDeposit('PENDING')).toBe(true)
    expect(canApplyDeposit('DEPOSITED')).toBe(true)
  })

  it('không nhận cọc cho lượt đã đi tiếp hoặc đã kết thúc', () => {
    for (const status of ['CONFIRMED', 'CHECKED_IN', 'COMPLETED', 'CANCELLED', 'NO_SHOW']) {
      expect(canApplyDeposit(status)).toBe(false)
    }
  })

  it('chỉ huỷ lượt vì cọc hỏng khi lượt còn chờ', () => {
    expect(canApplyPaymentFailure('PENDING')).toBe(true)
    for (const status of ['DEPOSITED', 'CONFIRMED', 'CHECKED_IN', 'COMPLETED', 'CANCELLED', 'NO_SHOW']) {
      expect(canApplyPaymentFailure(status)).toBe(false)
    }
  })
})

/**
 * Cọc về muộn chỉ được hoàn khi lượt đã đóng (ticket #03).
 *
 * Danh sách đọc từ enum Prisma, không chép tay: thêm một trạng thái thứ 8 mà quên khai báo thì nó
 * rơi vào nhánh "giữ cọc" của handler — im lặng giữ tiền của khách — và không có gì bắt được. Test
 * này bắt buộc người thêm trạng thái phải quyết định nó thuộc nhóm nào.
 */
describe('lượt đã đóng mới được hoàn cọc về muộn', () => {
  const allStatuses = Object.values(ReservationStatus) as reservationStatusType[]

  it('chỉ huỷ, khách không tới và đã hoàn tất là đã đóng', () => {
    expect([...allStatuses.filter(isReservationClosed)].sort()).toEqual(['CANCELLED', 'COMPLETED', 'NO_SHOW'])
  })

  it('mọi trạng thái còn lại đều là lượt còn sống, không trạng thái nào vừa đóng vừa chờ cọc', () => {
    expect([...allStatuses.filter((status) => !isReservationClosed(status))].sort()).toEqual([
      'CHECKED_IN',
      'CONFIRMED',
      'DEPOSITED',
      'PENDING',
    ])
    for (const status of allStatuses) {
      expect(isReservationClosed(status) && canApplyDeposit(status)).toBe(false)
    }
  })
})
