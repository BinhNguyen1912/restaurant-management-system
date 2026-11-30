import { Prisma } from '@prisma/client'

import { computeOrderMoney } from '@/shared/service/order-money'
import { buildSplitParts, SplitOrderInput } from '@/shared/service/order-split'

/**
 * Cổng của ticket #05: **Σ các phần = hoá đơn gốc tới từng đồng**. Test từng phần riêng lẻ không
 * bắt được lỗi lệch 1 đồng khi cộng lại, nên mọi ca dưới đây đều đối chiếu TỔNG.
 */

type LineSpec = { itemId: number; price: number; quantity: number; taxRate: number }

const orderFrom = (
  orderId: number,
  lines: LineSpec[],
  extra: { discountTotal?: number; serviceChargeRate?: number; taxRate?: number; pricesIncludeTax?: boolean } = {},
): SplitOrderInput => {
  const money = computeOrderMoney({
    lines: lines.map((line) => ({ price: line.price, quantity: line.quantity, taxRate: line.taxRate })),
    discountTotal: extra.discountTotal ?? 0,
    serviceChargeRate: extra.serviceChargeRate ?? 0,
    taxRate: extra.taxRate ?? 8,
    pricesIncludeTax: extra.pricesIncludeTax ?? true,
  })
  return {
    orderId,
    subtotal: money.subtotal,
    discountTotal: money.discountTotal,
    serviceChargeAmount: money.serviceChargeAmount,
    taxTotal: money.taxTotal,
    grandTotal: money.grandTotal,
    pricesIncludeTax: extra.pricesIncludeTax ?? true,
    lines: lines.map((line) => ({ itemId: line.itemId, quantity: line.quantity, price: line.price })),
  }
}

const sum = (values: Prisma.Decimal[]): Prisma.Decimal => values.reduce((acc, value) => acc.add(value), new Prisma.Decimal(0))

/** Đối chiếu từng cột của từng đơn: Σ các phần phải bằng số gốc, không chỉ tổng tiền. */
const expectTotalsMatch = (orders: SplitOrderInput[], parts: ReturnType<typeof buildSplitParts>) => {
  for (const order of orders) {
    const cells = parts.map((part) => part.orders.find((cell) => cell.orderId === order.orderId)!)
    expect(cells.every((cell) => cell !== undefined)).toBe(true)
    expect(sum(cells.map((cell) => cell.subtotal)).toNumber()).toBe(new Prisma.Decimal(order.subtotal).toNumber())
    expect(sum(cells.map((cell) => cell.discountTotal)).toNumber()).toBe(new Prisma.Decimal(order.discountTotal).toNumber())
    expect(sum(cells.map((cell) => cell.serviceChargeAmount)).toNumber()).toBe(
      new Prisma.Decimal(order.serviceChargeAmount).toNumber(),
    )
    expect(sum(cells.map((cell) => cell.taxTotal)).toNumber()).toBe(new Prisma.Decimal(order.taxTotal).toNumber())
    expect(sum(cells.map((cell) => cell.grandTotal)).toNumber()).toBe(new Prisma.Decimal(order.grandTotal).toNumber())
  }
  // và tổng của cả hoá đơn
  expect(sum(parts.map((part) => part.amount)).toNumber()).toBe(
    sum(orders.map((order) => new Prisma.Decimal(order.grandTotal))).toNumber(),
  )
}

/** Hoá đơn trộn mức VAT — đúng ca đã từng lệch 1 đồng ở đợt VAT theo mức. */
const mixedVatOrder = (orderId = 1) =>
  orderFrom(
    orderId,
    [
      { itemId: 11, price: 25_000, quantity: 3, taxRate: 10 }, // bia
      { itemId: 12, price: 55_000, quantity: 2, taxRate: 8 }, // đồ ăn
    ],
    { discountTotal: 15_000, serviceChargeRate: 5 },
  )

describe('buildSplitParts — chia đều theo số khách', () => {
  it('hoá đơn trộn mức VAT chia 3 người: Σ các phần bằng gốc tới từng đồng', () => {
    const order = mixedVatOrder()
    const parts = buildSplitParts({ orders: [order], mode: 'BY_GUESTS', partCount: 3 })

    expect(parts).toHaveLength(3)
    expectTotalsMatch([order], parts)
  })

  it('tổng không chia hết cho số người: phần dư dồn về phần cuối, không mất đồng nào', () => {
    const order = orderFrom(1, [{ itemId: 1, price: 100_000, quantity: 1, taxRate: 8 }], { pricesIncludeTax: false })
    const parts = buildSplitParts({ orders: [order], mode: 'BY_GUESTS', partCount: 3 })

    const amounts = parts.map((part) => part.amount.toNumber())
    expect(amounts[0]).toBe(amounts[1])
    expect(amounts[2]).toBeGreaterThanOrEqual(amounts[0])
    expect(amounts.reduce((a, b) => a + b, 0)).toBe(108_000)
    expectTotalsMatch([order], parts)
  })

  it('mọi số người từ 2 tới 7 trên cùng một hoá đơn đều khớp tổng', () => {
    const order = mixedVatOrder()
    for (let count = 2; count <= 7; count += 1) {
      const parts = buildSplitParts({ orders: [order], mode: 'BY_GUESTS', partCount: count })
      expect(parts).toHaveLength(count)
      expectTotalsMatch([order], parts)
    }
  })

  it('hoá đơn nhiều đơn (nhiều lượt gọi món): chia đều vẫn khớp từng đơn', () => {
    const orders = [
      orderFrom(1, [{ itemId: 11, price: 25_000, quantity: 2, taxRate: 10 }]),
      orderFrom(2, [
        { itemId: 21, price: 65_000, quantity: 1, taxRate: 8 },
        { itemId: 22, price: 35_000, quantity: 3, taxRate: 8 },
      ]),
    ]
    const parts = buildSplitParts({ orders, mode: 'BY_GUESTS', partCount: 4 })
    expectTotalsMatch(orders, parts)
  })

  it('từ chối số phần vô lý', () => {
    const order = mixedVatOrder()
    expect(() => buildSplitParts({ orders: [order], mode: 'BY_GUESTS', partCount: 1 })).toThrow('Error.SplitPartCountInvalid')
    expect(() => buildSplitParts({ orders: [order], mode: 'BY_GUESTS' })).toThrow('Error.SplitPartCountInvalid')
  })
})

describe('buildSplitParts — tách theo món', () => {
  it('chọn một phần số lượng của một dòng: phần còn lại thuộc về phần cuối', () => {
    const order = orderFrom(1, [
      { itemId: 11, price: 25_000, quantity: 3, taxRate: 10 },
      { itemId: 12, price: 55_000, quantity: 2, taxRate: 8 },
    ])
    const parts = buildSplitParts({
      orders: [order],
      mode: 'BY_ITEMS',
      selections: [{ orderId: 1, items: [{ itemId: 11, quantity: 1 }] }],
    })

    expect(parts).toHaveLength(2)
    expect(parts[0].orders[0].lines).toEqual([{ itemId: 11, quantity: 1 }])
    // phần cuối nhận 2 bia còn lại + 2 món ăn — không món nào bị bỏ rơi
    expect(parts[1].orders[0].lines).toEqual([
      { itemId: 11, quantity: 2 },
      { itemId: 12, quantity: 2 },
    ])
    expectTotalsMatch([order], parts)
  })

  it('ba phần chọn tay trên hoá đơn trộn mức VAT: Σ vẫn bằng gốc', () => {
    const order = mixedVatOrder()
    const parts = buildSplitParts({
      orders: [order],
      mode: 'BY_ITEMS',
      selections: [
        { orderId: 1, items: [{ itemId: 11, quantity: 1 }] },
        { orderId: 1, items: [{ itemId: 12, quantity: 1 }] },
      ],
    })

    expect(parts).toHaveLength(3)
    expect(parts[2].orders[0].lines).toEqual([
      { itemId: 11, quantity: 2 },
      { itemId: 12, quantity: 1 },
    ])
    expectTotalsMatch([order], parts)
  })

  it('phần chọn món của đơn này không trả hộ tiền của đơn kia', () => {
    const orders = [
      orderFrom(1, [{ itemId: 11, price: 25_000, quantity: 1, taxRate: 10 }]),
      orderFrom(2, [{ itemId: 21, price: 100_000, quantity: 1, taxRate: 8 }]),
    ]
    const parts = buildSplitParts({
      orders,
      mode: 'BY_ITEMS',
      selections: [{ orderId: 1, items: [{ itemId: 11, quantity: 1 }] }],
    })

    // phần 1 là đúng đơn 1; đơn 2 dồn hết về phần cuối
    expect(parts[0].orders.find((cell) => cell.orderId === 1)!.grandTotal.toNumber()).toBe(new Prisma.Decimal(orders[0].grandTotal).toNumber())
    expect(parts[0].orders.find((cell) => cell.orderId === 2)!.grandTotal.toNumber()).toBe(0)
    expect(parts[1].orders.find((cell) => cell.orderId === 2)!.grandTotal.toNumber()).toBe(new Prisma.Decimal(orders[1].grandTotal).toNumber())
    expectTotalsMatch(orders, parts)
  })

  it('chọn hết mọi dòng vẫn còn phần cuối rỗng tiền -> từ chối, không tạo phần 0 đồng', () => {
    const order = orderFrom(1, [{ itemId: 11, price: 25_000, quantity: 1, taxRate: 10 }])
    expect(() =>
      buildSplitParts({
        orders: [order],
        mode: 'BY_ITEMS',
        selections: [{ orderId: 1, items: [{ itemId: 11, quantity: 1 }] }],
      }),
    ).toThrow('Error.SplitPartEmpty')
  })

  it('từ chối món không thuộc đơn, số lượng vượt dòng, số lượng không nguyên', () => {
    const order = orderFrom(1, [{ itemId: 11, price: 25_000, quantity: 2, taxRate: 10 }])

    expect(() =>
      buildSplitParts({ orders: [order], mode: 'BY_ITEMS', selections: [{ orderId: 1, items: [{ itemId: 99, quantity: 1 }] }] }),
    ).toThrow('Error.SplitItemNotInOrder')

    expect(() =>
      buildSplitParts({ orders: [order], mode: 'BY_ITEMS', selections: [{ orderId: 1, items: [{ itemId: 11, quantity: 3 }] }] }),
    ).toThrow('Error.SplitQuantityExceedsLine')

    expect(() =>
      buildSplitParts({ orders: [order], mode: 'BY_ITEMS', selections: [{ orderId: 1, items: [{ itemId: 11, quantity: 1.5 }] }] }),
    ).toThrow('Error.SplitQuantityInvalid')
  })

  it('cùng một món chọn ở hai phần: vượt tổng số lượng của dòng thì bị chặn', () => {
    const order = orderFrom(1, [{ itemId: 11, price: 25_000, quantity: 2, taxRate: 10 }])
    expect(() =>
      buildSplitParts({
        orders: [order],
        mode: 'BY_ITEMS',
        selections: [
          { orderId: 1, items: [{ itemId: 11, quantity: 2 }] },
          { orderId: 1, items: [{ itemId: 11, quantity: 1 }] },
        ],
      }),
    ).toThrow('Error.SplitQuantityExceedsLine')
  })

  it('hoá đơn nhiều đơn chọn theo món: khớp tổng từng đơn', () => {
    const orders = [
      orderFrom(1, [
        { itemId: 11, price: 25_000, quantity: 4, taxRate: 10 },
        { itemId: 12, price: 40_000, quantity: 1, taxRate: 8 },
      ]),
      orderFrom(2, [{ itemId: 21, price: 120_000, quantity: 2, taxRate: 8 }], { serviceChargeRate: 5, discountTotal: 10_000 }),
    ]
    const parts = buildSplitParts({
      orders,
      mode: 'BY_ITEMS',
      selections: [
        { orderId: 1, items: [{ itemId: 11, quantity: 2 }] },
        { orderId: 1, items: [{ itemId: 12, quantity: 1 }] },
        { orderId: 2, items: [{ itemId: 21, quantity: 1 }] },
      ],
    })

    expect(parts).toHaveLength(4)
    expectTotalsMatch(orders, parts)
  })
})

describe('buildSplitParts — từng phần phải tự cân (bút toán không phải vá đồng nào)', () => {
  it('mỗi phần: tổng = tiền món sau giảm + phí (+ VAT khi giá chưa gồm thuế)', () => {
    for (const pricesIncludeTax of [true, false]) {
      const order = orderFrom(
        1,
        [
          { itemId: 11, price: 25_000, quantity: 3, taxRate: 10 },
          { itemId: 12, price: 55_000, quantity: 2, taxRate: 8 },
        ],
        { discountTotal: 15_000, serviceChargeRate: 5, pricesIncludeTax },
      )
      const parts = buildSplitParts({ orders: [order], mode: 'BY_GUESTS', partCount: 3 })

      for (const part of parts) {
        const cell = part.orders[0]
        const expected = cell.subtotal
          .minus(cell.discountTotal)
          .add(cell.serviceChargeAmount)
          .add(pricesIncludeTax ? new Prisma.Decimal(0) : cell.taxTotal)
        // lệch 0 đồng: sổ cái chỉ cho phép ≤ 1 đồng ở ROUNDING_ADJUSTMENT, không được dùng nó để vá
        expect(cell.grandTotal.toNumber()).toBe(expected.toNumber())
      }
    }
  })

  it('đơn có tip: từ chối tách (tip là nợ phải trả nhân viên, chia theo tỉ lệ là sai bản chất)', () => {
    const order = orderFrom(1, [{ itemId: 11, price: 100_000, quantity: 1, taxRate: 8 }])
    expect(() => buildSplitParts({ orders: [{ ...order, tipAmount: 20_000 }], mode: 'BY_GUESTS', partCount: 2 })).toThrow(
      'Error.SplitUnsupportedTip',
    )
  })

  it('số của đơn không khớp danh tính tiền (bị sửa tay): từ chối, không chia một tổng không khớp cột', () => {
    const order = orderFrom(1, [{ itemId: 11, price: 100_000, quantity: 1, taxRate: 8 }])
    expect(() =>
      buildSplitParts({
        orders: [{ ...order, grandTotal: new Prisma.Decimal(order.grandTotal).add(1) }],
        mode: 'BY_GUESTS',
        partCount: 2,
      }),
    ).toThrow('Error.OrderMoneyInconsistent')
  })
})
