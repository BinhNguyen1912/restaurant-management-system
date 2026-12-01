import { Prisma } from '@prisma/client'

/**
 * Chia một hoá đơn (các đơn còn mở của một khách/bàn) thành nhiều phần để mỗi người trả riêng
 * (ticket #05, F4).
 *
 * Hàm này chỉ làm TOÁN, không chạm database: mọi bất biến về tiền được kiểm bằng unit test trước khi
 * có ai đó thu tiền thật. Lý do tách riêng: đây đúng là chỗ đã từng lệch 1 đồng ở đợt VAT theo mức
 * (`docs/prod-readiness-plan.md` §0.1 #50) — sai một đồng ở đây thì sổ và phiếu của khách cùng sai,
 * mà không ai thấy.
 *
 * Quy tắc phân bổ:
 *
 * - Mỗi phần được chia theo **tỉ lệ** trên từng đơn, không tính lại tiền của đơn: giảm giá, phí phục
 *   vụ, VAT đều lấy từ cột của đơn rồi chia theo trọng số của phần.
 * - **Phần dư dồn về phần CUỐI** của từng đơn, từng cột. Nhờ vậy Σ các phần = số gốc **tới từng
 *   đồng** cho từng cột, không chỉ cho tổng.
 * - `grandTotal` của phần được DỰNG từ chính các cột của phần (tiền món sau giảm + phí + VAT nếu VAT
 *   cộng thêm), không chia riêng cột tổng. Nhờ vậy bút toán của phần cân đúng ngay, không phải đẩy
 *   đồng lẻ vào `ROUNDING_ADJUSTMENT` — tài khoản đó chỉ được phép lệch ≤ 1 đồng và không được dùng
 *   để giấu sai số của phép chia.
 * - Vì `grandTotal` dựng từ cột, hàm **từ chối** tách khi số của đơn không thoả danh tính
 *   `tổng = tiền món sau giảm + phí (+ VAT nếu chưa gồm)` — thà chặn còn hơn chia một tổng không
 *   khớp chính các cột của nó.
 * - Trọng số: tách theo món thì là tiền món mà phần đó chọn; chia đều theo khách thì mỗi phần bằng
 *   nhau. Trọng số bằng 0 hết (đơn không có món nào, chỉ có thuế/phí) thì chia đều theo số phần.
 * - Tách theo món: các món **không được chọn** dồn vào phần cuối. Không món nào bị bỏ rơi, nên không
 *   có đường "thu xong các phần mà hoá đơn vẫn còn món chưa ai trả".
 * - Mỗi phần chỉ mang **VAT tổng**, không mang bảng VAT theo mức: chia thêm một tầng nữa là thêm một
 *   chỗ nữa để lệch 1 đồng giữa "Σ theo mức" và "VAT của phần". Bảng theo mức vẫn in trên phiếu của
 *   đơn (tính lại từ món lúc cấp phiếu), đúng nơi cơ quan thuế đối chiếu.
 */

export type SplitMode = 'BY_ITEMS' | 'BY_GUESTS'

/** Một đơn trong hoá đơn cần tách — chụp lại số ĐÃ CHỐT của đơn, không tính lại. */
export type SplitOrderInput = {
  orderId: number
  subtotal: Prisma.Decimal.Value
  discountTotal: Prisma.Decimal.Value
  serviceChargeAmount: Prisma.Decimal.Value
  taxTotal: Prisma.Decimal.Value
  grandTotal: Prisma.Decimal.Value
  /** Giá menu đã gồm VAT chưa — quyết định `tổng` có cộng thêm VAT hay không */
  pricesIncludeTax: boolean
  /** Tip luôn 0 trong hệ thống này; có tip thì không tách (tip là nợ riêng của nhân viên) */
  tipAmount?: Prisma.Decimal.Value
  /** Dòng món CÒN SỐNG của đơn (dòng đã huỷ món không lên phần nào) */
  lines: { itemId: number; quantity: number; price: Prisma.Decimal.Value }[]
}

/** Phần khách chọn cho một lần tách theo món. */
export type SplitSelection = { orderId: number; items: { itemId: number; quantity: number }[] }

/** Tiền của một phần TRÊN MỘT đơn — đơn vị ghi sổ và in phiếu vẫn là đơn. */
export type SplitPartOrder = {
  orderId: number
  subtotal: Prisma.Decimal
  discountTotal: Prisma.Decimal
  serviceChargeAmount: Prisma.Decimal
  taxTotal: Prisma.Decimal
  grandTotal: Prisma.Decimal
  /** Món của phần này (tách theo món). `null` = chia đều theo khách, tiền không quy về món nào. */
  lines: { itemId: number; quantity: number }[] | null
}

export type SplitPart = {
  /** 1..n — phần cuối là phần nhận phần dư làm tròn */
  index: number
  amount: Prisma.Decimal
  orders: SplitPartOrder[]
}

export type SplitInput = {
  orders: SplitOrderInput[]
  mode: SplitMode
  /** Tách theo món: các phần 1..m khách chọn; phần cuối tự nhận món còn lại. */
  selections?: SplitSelection[]
  /** Tách theo số khách. */
  partCount?: number
}

type PartLines = { itemId: number; quantity: number }[][] | null

const ZERO = new Prisma.Decimal(0)

const d = (value: Prisma.Decimal.Value | null | undefined): Prisma.Decimal =>
  value === null || value === undefined ? ZERO : new Prisma.Decimal(value)

/** Chia đều khi không có trọng số nào dùng được; phần dư về phần cuối. */
function equalShares(total: Prisma.Decimal, count: number): Prisma.Decimal[] {
  const each = total.div(count).toDecimalPlaces(0)
  const shares = Array.from({ length: count - 1 }, () => each)
  shares.push(total.minus(each.mul(count - 1)))
  return shares
}

/**
 * Chia một cột tiền theo trọng số. Phần tử CUỐI luôn nhận phần dư, nên Σ = `total` chính xác — kể cả
 * khi `total` không chia hết cho trọng số.
 */
function allocateByWeight(total: Prisma.Decimal, weights: Prisma.Decimal[]): Prisma.Decimal[] {
  if (weights.length === 0) return []
  if (weights.length === 1) return [total]
  const sum = weights.reduce((acc, weight) => acc.add(weight), ZERO)
  if (sum.lessThanOrEqualTo(0)) return equalShares(total, weights.length)

  const shares: Prisma.Decimal[] = []
  let allocated = ZERO
  weights.forEach((weight, index) => {
    if (index === weights.length - 1) {
      shares.push(total.minus(allocated))
      return
    }
    const share = total.mul(weight).div(sum).toDecimalPlaces(0)
    shares.push(share)
    allocated = allocated.add(share)
  })
  return shares
}

function assertSelectionsValid(orders: SplitOrderInput[], selections: SplitSelection[]): void {
  const liveByOrder = new Map<number, Map<number, number>>()
  for (const order of orders) {
    const byItem = new Map<number, number>()
    for (const line of order.lines) byItem.set(line.itemId, (byItem.get(line.itemId) ?? 0) + line.quantity)
    liveByOrder.set(order.orderId, byItem)
  }

  const takenByOrder = new Map<number, Map<number, number>>()
  for (const selection of selections) {
    const live = liveByOrder.get(selection.orderId)
    if (!live) throw new Error('Error.SplitItemNotInOrder')
    const taken = takenByOrder.get(selection.orderId) ?? new Map<number, number>()

    for (const item of selection.items) {
      const available = live.get(item.itemId)
      if (available === undefined) throw new Error('Error.SplitItemNotInOrder')
      if (!Number.isInteger(item.quantity) || item.quantity <= 0) throw new Error('Error.SplitQuantityInvalid')
      const alreadyTaken = taken.get(item.itemId) ?? 0
      if (alreadyTaken + item.quantity > available) throw new Error('Error.SplitQuantityExceedsLine')
      taken.set(item.itemId, alreadyTaken + item.quantity)
    }
    takenByOrder.set(selection.orderId, taken)
  }
}

/** Món còn lại của đơn sau khi các phần trước đã lấy — phần cuối nhận hết. */
function leftoverLines(order: SplitOrderInput, taken: Map<number, number> | undefined) {
  const result: { itemId: number; quantity: number }[] = []
  for (const line of order.lines) {
    const remaining = line.quantity - (taken?.get(line.itemId) ?? 0)
    if (remaining > 0) result.push({ itemId: line.itemId, quantity: remaining })
  }
  return result
}

function guestPartLines(partCount: number | undefined): PartLines[] {
  if (!Number.isInteger(partCount) || (partCount ?? 0) < 2) throw new Error('Error.SplitPartCountInvalid')
  return Array.from({ length: partCount as number }, () => null)
}

function itemPartLines(orders: SplitOrderInput[], selections: SplitSelection[]): PartLines[] {
  if (selections.length === 0) throw new Error('Error.SplitNoSelection')
  assertSelectionsValid(orders, selections)

  const takenByOrder = new Map<number, Map<number, number>>()
  const parts: PartLines[] = []
  for (const selection of selections) {
    parts.push(orders.map((order) => (order.orderId === selection.orderId ? selection.items.map((item) => ({ ...item })) : [])))
    const taken = takenByOrder.get(selection.orderId) ?? new Map<number, number>()
    for (const item of selection.items) taken.set(item.itemId, (taken.get(item.itemId) ?? 0) + item.quantity)
    takenByOrder.set(selection.orderId, taken)
  }
  // Phần cuối: món còn lại của MỌI đơn. Nhờ nó Σ các phần luôn phủ hết hoá đơn.
  parts.push(orders.map((order) => leftoverLines(order, takenByOrder.get(order.orderId))))
  return parts
}

function weightOfLines(order: SplitOrderInput, lines: { itemId: number; quantity: number }[]): Prisma.Decimal {
  const priceByItem = new Map<number, Prisma.Decimal>()
  for (const line of order.lines) priceByItem.set(line.itemId, d(line.price))
  return lines.reduce((sum, line) => sum.add((priceByItem.get(line.itemId) ?? ZERO).mul(line.quantity)), ZERO)
}

/**
 * Dựng các phần của hoá đơn. Ném `Error.*` khi đầu vào không dựng được phần nào (món không thuộc đơn,
 * số lượng vượt dòng, phần rỗng, số của đơn không khớp danh tính tiền) — không bao giờ trả về một kế
 * hoạch chia thiếu tiền.
 */
export function buildSplitParts({ orders, mode, selections, partCount }: SplitInput): SplitPart[] {
  if (orders.length === 0) throw new Error('Error.SplitNoOrders')

  const partLines = mode === 'BY_GUESTS' ? guestPartLines(partCount) : itemPartLines(orders, selections ?? [])

  // Trọng số theo TỪNG (phần, đơn): phần chỉ chọn món của đơn A thì không được chia tiền của đơn B.
  // Với tách theo khách, mọi trọng số bằng nhau nên mỗi người chịu đúng 1/n mỗi đơn.
  const weightsPerOrder: Prisma.Decimal[][] = orders.map((order, orderIndex) =>
    partLines.map((lines) => (lines ? weightOfLines(order, lines[orderIndex] ?? []) : new Prisma.Decimal(1))),
  )

  const parts: SplitPart[] = partLines.map((_, partIndex) => ({
    index: partIndex + 1,
    amount: ZERO,
    orders: [],
  }))

  orders.forEach((order, orderIndex) => {
    const weights = weightsPerOrder[orderIndex]
    const discount = d(order.discountTotal)
    const subtotal = d(order.subtotal)
    const service = d(order.serviceChargeAmount)
    const tax = d(order.taxTotal)
    const tip = d(order.tipAmount)

    if (tip.greaterThan(0)) throw new Error('Error.SplitUnsupportedTip')
    const goodsBase = subtotal.minus(discount)
    if (goodsBase.lessThan(0)) throw new Error('Error.OrderMoneyInconsistent')
    // Danh tính tiền của đơn: tổng = tiền món sau giảm + phí + VAT (chỉ khi giá chưa gồm thuế).
    const expectedTotal = goodsBase.add(service).add(order.pricesIncludeTax ? ZERO : tax)
    if (!expectedTotal.equals(d(order.grandTotal))) throw new Error('Error.OrderMoneyInconsistent')

    const discounts = allocateByWeight(discount, weights)
    const goodsBases = allocateByWeight(goodsBase, weights)
    const services = allocateByWeight(service, weights)
    const taxes = allocateByWeight(tax, weights)

    parts.forEach((part, partIndex) => {
      const cell: SplitPartOrder = {
        orderId: order.orderId,
        // `subtotal = tiền món trước giảm`, dựng lại từ hai cột đã chia để phần không tự mâu thuẫn
        subtotal: goodsBases[partIndex].add(discounts[partIndex]),
        discountTotal: discounts[partIndex],
        serviceChargeAmount: services[partIndex],
        taxTotal: taxes[partIndex],
        grandTotal: goodsBases[partIndex]
          .add(services[partIndex])
          .add(order.pricesIncludeTax ? ZERO : taxes[partIndex]),
        lines: partLines[partIndex] ? (partLines[partIndex] as { itemId: number; quantity: number }[][])[orderIndex] : null,
      }
      part.orders.push(cell)
      part.amount = part.amount.add(cell.grandTotal)
    })
  })

  for (const part of parts) {
    if (part.amount.lessThanOrEqualTo(0)) throw new Error('Error.SplitPartEmpty')
  }
  return parts
}
