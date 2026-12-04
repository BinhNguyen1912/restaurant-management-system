import { deriveOrderStatusFromItems, type ItemStatus } from '@/shared/shared-repository/order-status-machine'
import { ALLOWED_TRANSITIONS } from '@/shared/shared-repository/shared-orders.repo'
import { OrderStatus } from '@/shared/constants/order.constant'

/**
 * Regression (audit trước prod): trước đây chỉ chặn đích `PAID`/`COMPLETED`, nên
 * `CANCELLED → PREPARING` (đơn đã huỷ "sống lại", bếp nhận lại món đã huỷ) và `PENDING → READY`
 * (bỏ qua bếp) đều hợp lệ, còn `PAID → CANCELLED` thì huỷ được mà **không** sinh bút toán đảo.
 */
describe('ALLOWED_TRANSITIONS', () => {
  it('đơn đã HUỶ là trạng thái cuối, không có cạnh đi ra', () => {
    expect(ALLOWED_TRANSITIONS[OrderStatus.CANCELLED]).toEqual([])
  })

  it('không nhảy cóc qua bếp: PENDING không tới thẳng READY/COMPLETED', () => {
    expect(ALLOWED_TRANSITIONS[OrderStatus.PENDING]).not.toContain(OrderStatus.READY)
    expect(ALLOWED_TRANSITIONS[OrderStatus.PENDING]).not.toContain(OrderStatus.COMPLETED)
  })

  it('PAID chỉ được huỷ (qua luồng hoàn tiền), không quay lại trạng thái chế biến', () => {
    expect(ALLOWED_TRANSITIONS[OrderStatus.PAID]).toEqual([OrderStatus.CANCELLED])
  })

  it('mọi trạng thái đều có luật, không có trạng thái nào rơi vào undefined', () => {
    for (const status of Object.values(OrderStatus)) {
      expect(ALLOWED_TRANSITIONS[status]).toBeDefined()
    }
  })
})

/**
 * Yêu cầu nghiệp vụ: "bếp xong món thì đơn phải sẵn sàng lên món; khi lên món thì cập nhật hoàn tất".
 *
 * `deriveOrderStatusFromItems` là seam của luật đó: một hàm thuần, không DB, biết đơn đang ở đâu và
 * các dòng món đang thế nào thì trả về trạng thái kế tiếp. Trước đây không có seam nào như vậy nên
 * `Order.status` và `ProductSKUSnapshot.kitchenStatus` trôi rời nhau, và người dùng phải tự chọn
 * trạng thái tay trong trang Orders (chọn thẳng READY/COMPLETED ⇒ `Error.InvalidStatusTransition`).
 */
describe('deriveOrderStatusFromItems', () => {
  const items = (...statuses: ItemStatus[]) => statuses.map((kitchenStatus) => ({ kitchenStatus }))

  describe('bếp bấm xong món → đơn sẵn sàng lên món', () => {
    it('một món vừa COOKING → đơn đang chuẩn bị', () => {
      expect(deriveOrderStatusFromItems('PENDING', items('COOKING'))).toBe('PREPARING')
    })

    it('mọi món READY → đơn sẵn sàng lên món', () => {
      expect(deriveOrderStatusFromItems('PREPARING', items('READY', 'READY'))).toBe('READY')
    })

    it('còn một món chưa nấu thì đơn KHÔNG được lên sẵn sàng', () => {
      // Đây là điều dễ sai nhất: bấm xong 2/3 món mà đơn nhảy READY là người bưng tin nhầm.
      expect(deriveOrderStatusFromItems('PREPARING', items('READY', 'READY', 'PENDING'))).toBeNull()
    })

    it('món chưa ai đụng thì đơn vẫn chờ xác nhận, không tự nhích', () => {
      expect(deriveOrderStatusFromItems('PENDING', items('PENDING', 'PENDING'))).toBeNull()
    })
  })

  describe('lên món → đơn hoàn tất', () => {
    it('mọi món đã xong và đã lên món → hoàn tất', () => {
      expect(deriveOrderStatusFromItems('READY', items('READY'), { served: true })).toBe('COMPLETED')
    })

    it('còn món đang làm thì bấm lên món không có tác dụng', () => {
      expect(deriveOrderStatusFromItems('PREPARING', items('READY', 'COOKING'), { served: true })).toBeNull()
    })

    it('bấm lên món hai lần không đổi gì ở lần thứ hai', () => {
      expect(deriveOrderStatusFromItems('COMPLETED', items('READY'), { served: true })).toBeNull()
    })
  })

  describe('không lùi, không hồi sinh', () => {
    it('đơn đã huỷ là trạng thái cuối', () => {
      expect(deriveOrderStatusFromItems('CANCELLED', items('READY'))).toBeNull()
      expect(deriveOrderStatusFromItems('CANCELLED', items('READY'), { served: true })).toBeNull()
    })

    it('đơn đã thu tiền không bị bếp kéo ngược', () => {
      expect(deriveOrderStatusFromItems('PAID', items('COOKING'))).toBeNull()
    })

    it('đơn đã hoàn tất không quay lại đang chuẩn bị', () => {
      expect(deriveOrderStatusFromItems('COMPLETED', items('COOKING'))).toBeNull()
    })

    it('mở lại một món không kéo đơn từ sẵn sàng về đang chuẩn bị', () => {
      expect(deriveOrderStatusFromItems('READY', items('COOKING'))).toBeNull()
    })
  })

  describe('dòng đã huỷ món không giữ đơn ở lại', () => {
    it('mọi dòng còn sống đã xong thì đơn lên sẵn sàng', () => {
      // Dòng voidedAt đã bị lọc TRƯỚC khi gọi hàm này, nên ở đây chỉ còn dòng sống.
      expect(deriveOrderStatusFromItems('PREPARING', items('READY'))).toBe('READY')
    })

    it('đơn không còn dòng sống nào thì không suy ra gì', () => {
      expect(deriveOrderStatusFromItems('PREPARING', [])).toBeNull()
    })
  })
})
