import { depositExitTreatment } from './reservation-deposit'
import { depositKind, depositKindType, reservationStatus } from '@/shared/constants/reservation.constant'

describe('depositExitTreatment - tiền cọc đi đâu khi lượt đặt bàn kết thúc xấu (ticket #03)', () => {
  it('cọc bảo đảm: khách huỷ thì mất cọc, ghi là phạt cọc', () => {
    expect(depositExitTreatment({ status: reservationStatus.CANCELLED, kind: depositKind.SECURITY })).toBe('FORFEIT')
  })

  it('cọc bảo đảm: khách không tới cũng mất cọc — cùng một luật, không phải hai', () => {
    expect(depositExitTreatment({ status: reservationStatus.NO_SHOW, kind: depositKind.SECURITY })).toBe('FORFEIT')
  })

  it('trả trước: huỷ thì hoàn tiền, không phải phạt', () => {
    expect(depositExitTreatment({ status: reservationStatus.CANCELLED, kind: depositKind.PREPAYMENT })).toBe('REFUND')
  })

  it('trả trước: không tới thì cũng hoàn — tiền ấy là tiền của khách, không phải của quán', () => {
    expect(depositExitTreatment({ status: reservationStatus.NO_SHOW, kind: depositKind.PREPAYMENT })).toBe('REFUND')
  })

  it('lượt chưa kết thúc xấu thì chưa đụng tới tiền cọc', () => {
    for (const status of [
      reservationStatus.PENDING,
      reservationStatus.DEPOSITED,
      reservationStatus.CONFIRMED,
      reservationStatus.CHECKED_IN,
      reservationStatus.COMPLETED,
    ]) {
      for (const kind of [depositKind.SECURITY, depositKind.PREPAYMENT]) {
        expect(depositExitTreatment({ status, kind })).toBe('NONE')
      }
    }
  })

  it('giá trị cọc lạ thì hoàn tiền — không tự giữ tiền của khách vì một giá trị mình không hiểu', () => {
    expect(depositExitTreatment({ status: reservationStatus.CANCELLED, kind: 'UNKNOWN' as depositKindType })).toBe('REFUND')
    expect(depositExitTreatment({ status: reservationStatus.NO_SHOW, kind: 'UNKNOWN' as depositKindType })).toBe('REFUND')
  })
})
