import { OPEN_ORDER_STATUSES, UNPAID_ORDER_STATUSES } from '@/shared/constants/order.constant'
import { OrderStatus } from '@/shared/constants/order.constant'

/**
 * "Đã lên món" đẩy đơn sang `COMPLETED`, và `COMPLETED` đứng TRƯỚC `PAID` trong bảng chuyển trạng
 * thái. Nghĩa là một đơn phục vụ xong vẫn CHƯA thu tiền.
 *
 * Lỗi thật đã xảy ra: bốn chỗ trong hệ thống định nghĩa "đơn chưa thu tiền" là
 * `[PENDING, CONFIRMED, PREPARING, READY]` — không có `COMPLETED`. Nên vừa bấm "Đã lên món" là đơn
 * biến mất khỏi:
 *   - danh sách đơn chờ thanh toán (`payOrders`),
 *   - kiểm tra "còn đơn chưa thu" khi đóng bàn (đóng được bàn còn nợ!),
 *   - `missing-payments` (đơn đã phục vụ mà chưa có bút toán),
 *   - báo cáo doanh thu (tính `COMPLETED` là doanh thu dù chưa thu đồng nào).
 *
 * Trong DB local đã có 3 đơn `COMPLETED` với `Payment.status = PENDING`.
 *
 * Vì vậy danh sách này phải là MỘT hằng số dùng chung, và phải có `COMPLETED`.
 */
describe('trạng thái đơn CHƯA thu tiền', () => {
  it('gồm cả COMPLETED — đơn đã phục vụ nhưng chưa trả tiền', () => {
    expect(UNPAID_ORDER_STATUSES).toContain(OrderStatus.COMPLETED)
  })

  it('gồm mọi trạng thái trước khi thu tiền', () => {
    for (const status of [OrderStatus.PENDING, OrderStatus.CONFIRMED, OrderStatus.PREPARING, OrderStatus.READY, OrderStatus.COMPLETED]) {
      expect(UNPAID_ORDER_STATUSES).toContain(status)
    }
  })

  it('KHÔNG gồm PAID và CANCELLED — hai trạng thái đã đóng sổ', () => {
    expect(UNPAID_ORDER_STATUSES).not.toContain(OrderStatus.PAID)
    expect(UNPAID_ORDER_STATUSES).not.toContain(OrderStatus.CANCELLED)
  })

  it('đơn còn mở trên bàn cũng gồm COMPLETED (khách phục vụ xong vẫn đang ngồi)', () => {
    expect(OPEN_ORDER_STATUSES).toContain(OrderStatus.COMPLETED)
    expect(OPEN_ORDER_STATUSES).not.toContain(OrderStatus.PAID)
    expect(OPEN_ORDER_STATUSES).not.toContain(OrderStatus.CANCELLED)
  })

  it('PAID là trạng thái đóng sổ duy nhất đã thu tiền', () => {
    const paid = Object.values(OrderStatus).filter(
      (status) => !UNPAID_ORDER_STATUSES.includes(status as never) && status !== OrderStatus.CANCELLED,
    )
    expect(paid).toEqual([OrderStatus.PAID])
  })
})
