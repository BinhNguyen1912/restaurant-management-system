import { depositExitTreatment } from './reservation-deposit'
import { depositKind, reservationStatus } from '@/shared/constants/reservation.constant'

describe('depositExitTreatment - tiền cọc đi đâu khi lượt đặt bàn kết thúc xấu (ticket #03)', () => {
  it('cọc bảo đảm: khách huỷ thì mất cọc, ghi là phạt cọc', () => {
    expect(
      depositExitTreatment({
        status: reservationStatus.CANCELLED,
        kind: depositKind.SECURITY,
        depositAmount: 200_000,
      }),
    ).toBe('FORFEIT')
  })

  it('cọc bảo đảm: khách không tới cũng mất cọc — cùng một luật, không phải hai', () => {
    expect(
      depositExitTreatment({
        status: reservationStatus.NO_SHOW,
        kind: depositKind.SECURITY,
        depositAmount: 200_000,
      }),
    ).toBe('FORFEIT')
  })

  it('trả trước: huỷ thì hoàn tiền, không phải phạt', () => {
    expect(
      depositExitTreatment({
        status: reservationStatus.CANCELLED,
        kind: depositKind.PREPAYMENT,
        depositAmount: 200_000,
      }),
    ).toBe('REFUND')
  })

  it('trả trước: không tới thì cũng hoàn — tiền ấy là tiền của khách, không phải của quán', () => {
    expect(
      depositExitTreatment({
        status: reservationStatus.NO_SHOW,
        kind: depositKind.PREPAYMENT,
        depositAmount: 200_000,
      }),
    ).toBe('REFUND')
  })

  it('lượt chưa kết thúc xấu thì chưa đụng tới tiền cọc', () => {
    for (const status of [
      reservationStatus.PENDING,
      reservationStatus.DEPOSITED,
      reservationStatus.CONFIRMED,
      reservationStatus.CHECKED_IN,
      reservationStatus.COMPLETED,
    ]) {
      expect(depositExitTreatment({ status, kind: depositKind.SECURITY, depositAmount: 200_000 })).toBe('NONE')
    }
  })

  it('lượt không có cọc thì không ghi gì, dù huỷ hay không tới', () => {
    for (const depositAmount of [null, 0]) {
      for (const kind of [depositKind.SECURITY, depositKind.PREPAYMENT]) {
        expect(depositExitTreatment({ status: reservationStatus.CANCELLED, kind, depositAmount })).toBe('NONE')
      }
    }
  })
})
