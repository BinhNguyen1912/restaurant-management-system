import {
  canApplyDeposit,
  canApplyPaymentFailure,
  nextReservationStatus,
  releasesReservedTable,
  reservationActionsFor,
} from './reservation-state'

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
    ALL_ACTIONS.flatMap((action) =>
      ALL_STATUSES.map((from) => ({ action, from })),
    ).filter((c) => !ALLOWED.some((row) => row.action === c.action && row.from.includes(c.from))),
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
  it('chỉ nhả khi không còn khách ngồi', () => {
    expect(releasesReservedTable('CANCELLED')).toBe(true)
    expect(releasesReservedTable('NO_SHOW')).toBe(true)
  })

  it('không nhả khi khách đã vào bàn hoặc đã ăn xong (đóng bàn là việc của luồng bàn)', () => {
    for (const status of ['PENDING', 'DEPOSITED', 'CONFIRMED', 'CHECKED_IN', 'COMPLETED']) {
      expect(releasesReservedTable(status)).toBe(false)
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
