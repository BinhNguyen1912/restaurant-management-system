import {
  activeHoldWhere,
  reservationHeldAtRange,
  reservationOverlapRange,
  reservationSeatingBlockStatuses,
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

/**
 * Bàn có đang bị một lượt giữ **ngay lúc này** không (ticket #04).
 *
 * Cờ `TableNode.status = RESERVED` không biết giờ: đặt một lượt cho tuần sau là cái bàn biến khỏi
 * danh sách phục vụ tại chỗ ngay hôm nay, nên lễ tân không xếp được khách vãng lai vào bàn có lượt
 * buổi tối. Câu hỏi đúng không phải "bàn có cờ không" mà "có khách nào đang giữ khung giờ này không".
 */
describe('bàn có đang bị một lượt giữ ngay lúc này không', () => {
  it('chỉ khung giờ đang chạy mới giữ bàn: lượt bắt đầu trong (at − 120 phút, at]', () => {
    const range = reservationHeldAtRange(at(19))
    expect(range.gt).toEqual(at(17))
    expect(range.lte).toEqual(at(19))

    const holds = (start: Date) => start > range.gt && start <= range.lte
    // khách tới đúng giờ, hoặc tới trước đó chưa hết 2 giờ
    expect(holds(at(19))).toBe(true)
    expect(holds(at(18, 30))).toBe(true)
    expect(holds(at(17, 1))).toBe(true)
    // 17:00 + 2 giờ = 19:00: lượt trước vừa nhả bàn
    expect(holds(at(17))).toBe(false)
    // lượt 19:30 chưa tới giờ: bàn còn phục vụ khách vãng lai được
    expect(holds(at(19, 30))).toBe(false)
  })

  it('điều kiện truy vấn chỉ bắt lượt còn giữ bàn, chưa xoá, của đúng bàn đó', () => {
    expect(activeHoldWhere(7, at(19))).toEqual({
      tableNodeId: 7,
      deletedAt: null,
      status: { in: ['PENDING', 'DEPOSITED', 'CONFIRMED'] },
      reservationTime: { gt: at(17), lte: at(19) },
    })
  })

  it('khách đã vào bàn thì bàn là của họ: CHECKED_IN không chặn phục vụ tại chỗ', () => {
    // khách của lượt đặt bàn ngồi vào bàn rồi gọi món; chặn ở đây là đuổi khách của mình ra khỏi bàn
    expect(reservationSeatingBlockStatuses).not.toContain('CHECKED_IN')
    expect(reservationSeatingBlockStatuses).not.toContain('CANCELLED')
    expect(reservationSeatingBlockStatuses).not.toContain('NO_SHOW')
    expect(reservationSeatingBlockStatuses).not.toContain('COMPLETED')
  })
})
