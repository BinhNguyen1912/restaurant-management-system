/**
 * Trạng thái đơn đi theo TRẠNG THÁI MÓN, không phải người dùng tự bấm.
 *
 * Yêu cầu nghiệp vụ: bếp bấm xong món thì đơn phải "sẵn sàng lên món"; khi bưng ra (lên món) thì
 * đơn hoàn tất. Trước đây hai bên rời nhau hoàn toàn — `KitchenRepo.updateStatus` chỉ ghi
 * `ProductSKUSnapshot.kitchenStatus` và cố ý không đụng `Order.status` — nên đơn đứng nguyên ở
 * `PENDING` dù bếp đã làm xong từ lâu, còn người dùng thì phải tự đổi tay trong trang Orders
 * (chọn thẳng `READY`/`COMPLETED` ⇒ `Error.InvalidStatusTransition`).
 *
 * Vì vậy suy ra trạng thái đơn từ các dòng món, và chỉ suy ra theo hướng TIẾN. Hai điều cố ý:
 *
 *  1. **Không lùi, không nhảy cóc qua bước chưa làm.** Đơn chỉ tới `PREPARING` khi có món đang làm,
 *     chỉ tới `READY` khi MỌI dòng còn sống đã `READY`. Một đơn còn dòng `PENDING` thì ở lại
 *     `PREPARING` — "sẵn sàng lên món" mà còn món chưa nấu là nói dối người bưng.
 *  2. **Chỉ trên các dòng còn sống.** Dòng đã huỷ món (`voidedAt`) không giữ đơn ở lại phía sau;
 *     nếu không, huỷ một món trong đơn 5 món làm đơn không bao giờ lên `READY`.
 *
 * `COMPLETED` và `PAID` KHÔNG suy ra được: chúng thuộc về nghiệp vụ phục vụ/thu tiền, và bảng
 * chuyển trạng thái giữ luật "chỉ thanh toán mới đặt được PAID" (xem `error.InvalidStatusTransition`).
 */

export type ItemStatus = 'PENDING' | 'COOKING' | 'READY'

const RANK: Record<string, number> = {
  PENDING: 0,
  CONFIRMED: 1,
  PREPARING: 2,
  READY: 3,
  COMPLETED: 4,
  PAID: 5,
  CANCELLED: 6,
}

/**
 * Suy ra trạng thái đơn từ các dòng món.
 *
 * @param current trạng thái hiện tại của đơn
 * @param items   các dòng món CÒN SỐNG (`voidedAt = null`) của đơn
 * @param options `served` = đã lên món hết ⇒ `COMPLETED`
 * @returns trạng thái mới, hoặc `null` khi không có gì để đổi
 */
export function deriveOrderStatusFromItems(
  current: string,
  items: { kitchenStatus: ItemStatus }[],
  options: { served?: boolean } = {},
): string | null {
  // Đơn đã đóng sổ là trạng thái cuối: bếp làm thêm không được "hồi sinh" đơn đã huỷ/đã thu.
  if (current === 'CANCELLED' || current === 'PAID') return null

  if (options.served) {
    // "Lên món" chỉ có nghĩa khi mọi món đã xong. Còn món đang làm thì đây là bấm nhầm.
    const allReady = items.length > 0 && items.every((item) => item.kitchenStatus === 'READY')
    if (!allReady) return null
    return current === 'COMPLETED' ? null : 'COMPLETED'
  }

  if (current === 'COMPLETED') return null
  if (items.length === 0) return null

  const allReady = items.every((item) => item.kitchenStatus === 'READY')
  const anyStarted = items.some((item) => item.kitchenStatus !== 'PENDING')

  let next: string
  if (allReady) next = 'READY'
  else if (anyStarted) next = 'PREPARING'
  else next = 'PENDING'

  // Chỉ tiến: bếp mở lại một món (không có trong luồng, nhưng dữ liệu cũ thì có) không được kéo
  // đơn từ READY về PREPARING — người phục vụ đang bưng món ra.
  return (RANK[next] ?? 0) > (RANK[current] ?? 0) ? next : null
}

/**
 * Nhãn hiển thị cho người dùng, tách khỏi `Order.status` để "sẵn sàng lên món" và "hoàn tất" đọc ra
 * đúng việc phải làm.
 */
export const ORDER_STATUS_LABEL: Record<string, string> = {
  PENDING: 'Chờ xác nhận',
  CONFIRMED: 'Đã xác nhận',
  PREPARING: 'Đang chuẩn bị',
  READY: 'Sẵn sàng lên món',
  COMPLETED: 'Hoàn tất',
  PAID: 'Đã thanh toán',
  CANCELLED: 'Đã huỷ',
}
