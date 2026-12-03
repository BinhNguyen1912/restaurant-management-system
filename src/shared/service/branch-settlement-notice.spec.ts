import { Logger } from '@nestjs/common'

import { notifyBranchSettlement } from '@/shared/service/branch-settlement-notice'
import { WS_EVENTS } from '@/shared/constants/others.constant'

/**
 * Thông báo "chi nhánh đã thu tiền" — hợp đồng của nó, không phải cách nó được gọi.
 *
 * Mỗi test dưới đây ứng với một cách hỏng đã thấy ở chỗ khác trong repo:
 *  - phát cho room toàn chuỗi ⇒ bếp chi nhánh khác nhận đơn không liên quan;
 *  - phát trong transaction ⇒ báo một việc còn có thể rollback;
 *  - để lỗi socket ném ra ⇒ thu ngân thấy "thu tiền thất bại" dù tiền đã vào sổ.
 */
describe('thông báo chi nhánh đã thu tiền', () => {
  it('phát tới room của đúng chi nhánh, kèm danh sách mã đơn', () => {
    const sent: { room: string; event: string; payload: any }[] = []
    const ok = notifyBranchSettlement({
      emit: (room, event, payload) => sent.push({ room, event, payload }),
      branchId: 2,
      orderIds: [41, 42],
    })

    expect(ok).toBe(true)
    expect(sent).toHaveLength(1)
    expect(sent[0].room).toBe('branch:2')
    expect(sent[0].event).toBe(WS_EVENTS.ORDER_STATUS_UPDATED)
    expect(sent[0].payload).toMatchObject({ branchId: 2, orderIds: [41, 42], status: 'PAID' })
  })

  it('không lộ nội dung đơn hay thông tin khách cho room chi nhánh', () => {
    const sent: { payload: any }[] = []
    notifyBranchSettlement({
      emit: (_room, _event, payload) => sent.push({ payload }),
      branchId: 2,
      orderIds: [41],
    })
    const serialized = JSON.stringify(sent[0].payload)
    expect(serialized).not.toContain('guest')
    expect(serialized).not.toContain('phone')
    expect(serialized).not.toContain('grandTotal')
  })

  it('socket lỗi thì không ném ra, chỉ ghi cảnh báo', () => {
    const warn = jest.fn()
    const ok = notifyBranchSettlement({
      emit: () => {
        throw new Error('transport down')
      },
      branchId: 2,
      orderIds: [41],
      logger: { warn } as unknown as Logger,
    })

    expect(ok).toBe(false)
    expect(warn).toHaveBeenCalledTimes(1)
    expect(String(warn.mock.calls[0][0])).toContain('41')
  })

  it('không có đơn nào thì không phát gì', () => {
    const emit = jest.fn()
    expect(notifyBranchSettlement({ emit, branchId: 2, orderIds: [] })).toBe(false)
    expect(emit).not.toHaveBeenCalled()
  })
})
