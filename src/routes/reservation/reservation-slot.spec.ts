import {
  reservationOverlapRange,
  reservationSlotHoldingStatuses,
  reservationSlotMinutes,
  reservationSlotWindow,
} from './reservation-slot'

const at = (hour: number, minute = 0) => new Date(2026, 11, 2, hour, minute, 0, 0)

describe('khung giờ một lượt đặt bàn chiếm của cái bàn', () => {
  it('khung giờ bắt đầu lúc khách tới và dài đúng thời lượng phục vụ', () => {
    const { start, end } = reservationSlotWindow(at(19))
    expect(start).toEqual(at(19))
    expect(end).toEqual(at(21))
    expect(end.getTime() - start.getTime()).toBe(reservationSlotMinutes * 60_000)
  })

  it('khoảng chồng lấn để hai đầu mở: chạm mép là hai lượt kế tiếp, không phải chồng lấn', () => {
    // lượt 19:00–21:00 chồng lấn với mọi lượt bắt đầu trong (17:00, 21:00)
    const range = reservationOverlapRange(at(19))
    expect(range.gt).toEqual(at(17))
    expect(range.lt).toEqual(at(21))

    const overlaps = (t: Date) => t > range.gt && t < range.lt
    expect(overlaps(at(19))).toBe(true)
    expect(overlaps(at(18, 1))).toBe(true)
    expect(overlaps(at(20, 59))).toBe(true)
    // 17:00 + 2 giờ = 19:00 ⇒ khách trước vừa đứng lên
    expect(overlaps(at(17))).toBe(false)
    expect(overlaps(at(21))).toBe(false)
    expect(overlaps(at(22))).toBe(false)
  })

  it('chỉ lượt còn giữ bàn mới chiếm giờ', () => {
    // huỷ / khách không tới / đã ăn xong: khung giờ đó trả lại cho quán
    expect([...reservationSlotHoldingStatuses].sort()).toEqual(['CHECKED_IN', 'CONFIRMED', 'DEPOSITED', 'PENDING'])
  })
})
