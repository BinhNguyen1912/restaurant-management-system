import { nextReservationStatus, reservationActionsFor } from './reservation-state'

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
