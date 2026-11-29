import { Prisma } from '@prisma/client'
import { computeOrderMoney } from './order-money'

/**
 * Tien phai tinh bang Decimal, khong dung number (Float) — xem ADR 0001 D5.
 * Phu phi: phi phuc vu tinh tren (subtotal - discount), khong tinh tren tip/tax.
 * Tip khoan lam: luon truyen 0, nhung cong thuc van giu so hang.
 */
describe('computeOrderMoney', () => {
  it('tong co ban: 2 mon x so luong', () => {
    const money = computeOrderMoney({
      lines: [
        { price: 45000, quantity: 2 },
        { price: 30000, quantity: 1 },
      ],
    })

    expect(money.subtotal.toString()).toBe('120000')
    expect(money.grandTotal.toString()).toBe('120000')
    expect(money.discountTotal.toString()).toBe('0')
    expect(money.serviceChargeAmount.toString()).toBe('0')
  })

  it('giam gia truoc, phi phuc vu tinh tren phan con lai', () => {
    const money = computeOrderMoney({
      lines: [{ price: 100000, quantity: 1 }],
      discountTotal: 20000,
      serviceChargeRate: 5,
    })

    expect(money.subtotal.toString()).toBe('100000')
    expect(money.discountTotal.toString()).toBe('20000')
    expect(money.serviceChargeAmount.toString()).toBe('4000') // 5% của 80.000
    expect(money.grandTotal.toString()).toBe('84000')
  })

  it('lam tron ve dong nguyen (VND khong co don vi le)', () => {
    const money = computeOrderMoney({
      lines: [{ price: 33.33, quantity: 3 }],
      serviceChargeRate: 10,
    })

    expect(money.subtotal.toString()).toBe('99.99')
    expect(money.serviceChargeAmount.toString()).toBe('10')
    expect(money.grandTotal.toString()).toBe('110')
  })

  it('thue va tip cong vao tong, khong chiu phi phuc vu', () => {
    const money = computeOrderMoney({
      lines: [{ price: 200000, quantity: 1 }],
      serviceChargeRate: 10,
      taxTotal: 15000,
      tipAmount: 5000,
    })

    expect(money.serviceChargeAmount.toString()).toBe('20000')
    expect(money.taxTotal.toString()).toBe('15000')
    expect(money.tipAmount.toString()).toBe('5000')
    expect(money.grandTotal.toString()).toBe('240000')
  })

  it('khong dung number: tra ve Decimal', () => {
    const money = computeOrderMoney({ lines: [{ price: 1000, quantity: 1 }] })
    expect(Prisma.Decimal.isDecimal(money.grandTotal)).toBe(true)
  })

  it('giam gia lon hon subtotal thi tong khong am', () => {
    const money = computeOrderMoney({
      lines: [{ price: 50000, quantity: 1 }],
      discountTotal: 70000,
    })

    expect(money.grandTotal.toString()).toBe('0')
  })
})

/**
 * VAT (chốt với chủ dự án): cấu hình theo CHI NHÁNH, snapshot vào đơn.
 * - pricesIncludeTax = true  (mặc định VN): giá menu đã gồm VAT -> TRÍCH thuế ra, tổng không đổi
 * - pricesIncludeTax = false             : giá menu chưa gồm VAT -> CỘNG thuế lên trên
 */
describe('computeOrderMoney — VAT', () => {
  it('giá đã gồm VAT 8%: trích thuế từ hoá đơn, tổng giữ nguyên', () => {
    const money = computeOrderMoney({
      lines: [{ price: 108_000, quantity: 1 }],
      taxRate: 8,
      pricesIncludeTax: true,
    })

    expect(money.grandTotal.toString()).toBe('108000')
    expect(money.taxTotal.toFixed(2)).toBe('8000.00')
    // doanh thu thuần = 108.000 - 8.000
    expect(money.revenue.toFixed(2)).toBe('100000.00')
    // Nợ = Có: revenue + tax = grandTotal
    expect(money.revenue.add(money.taxTotal).toString()).toBe(money.grandTotal.toString())
  })

  it('giá chưa gồm VAT 10%: cộng thuế lên trên', () => {
    const money = computeOrderMoney({
      lines: [{ price: 100_000, quantity: 1 }],
      taxRate: 10,
      pricesIncludeTax: false,
    })

    expect(money.taxTotal.toFixed(2)).toBe('10000.00')
    expect(money.grandTotal.toFixed(2)).toBe('110000.00')
    expect(money.revenue.toFixed(2)).toBe('100000.00')
  })

  it('VAT tính trên (tiền món sau giảm giá + phí phục vụ)', () => {
    const money = computeOrderMoney({
      lines: [{ price: 100_000, quantity: 1 }],
      discountTotal: 10_000,
      serviceChargeRate: 5,
      taxRate: 8,
      pricesIncludeTax: false,
    })
    // 90.000 + 5% = 94.500 -> VAT 8% = 7.560 -> tổng 102.060
    expect(money.serviceChargeAmount.toFixed(2)).toBe('4500.00')
    expect(money.taxTotal.toFixed(2)).toBe('7560.00')
    expect(money.grandTotal.toFixed(2)).toBe('102060.00')
  })

  it('VAT trích ra khi giá đã gồm: chia thuế về đúng nguồn (món / phí phục vụ)', () => {
    const money = computeOrderMoney({
      lines: [{ price: 100_000, quantity: 1 }],
      serviceChargeRate: 5,
      taxRate: 10,
      pricesIncludeTax: true,
    })
    // bill 105.000 đã gồm VAT 10% -> thuế = 105.000/110*10 = 9.545,45 -> làm tròn 9.545 đồng
    expect(money.grandTotal.toFixed(2)).toBe('105000.00')
    expect(money.taxTotal.toFixed(2)).toBe('9545.00')
    // VAT của phí phục vụ KHÔNG được trừ vào doanh thu món
    expect(money.revenue.add(money.serviceNet).add(money.taxTotal).toFixed(2)).toBe('105000.00')
  })

  it('giá đã gồm VAT + có phí: doanh thu món và phí đều đã trừ phần VAT của chính nó', () => {
    const money = computeOrderMoney({
      lines: [{ price: 100_000, quantity: 1 }],
      serviceChargeRate: 10,
      taxRate: 8,
      pricesIncludeTax: true,
    })
    // bill 110.000 đã gồm VAT 8% -> thuế 8.148; chia theo nguồn: món 7.407, phí 741
    expect(money.grandTotal.toString()).toBe('110000')
    expect(money.taxTotal.toString()).toBe('8148')
    expect(money.revenue.toString()).toBe('92593')
    expect(money.serviceNet.toString()).toBe('9259')
    expect(money.revenue.add(money.serviceNet).add(money.taxTotal).toString()).toBe('110000')
  })

  it('taxRate = 0 -> không có thuế (chi nhánh chưa cấu hình)', () => {
    const money = computeOrderMoney({ lines: [{ price: 60_000, quantity: 1 }], taxRate: 0 })
    expect(money.taxTotal.toString()).toBe('0')
    expect(money.grandTotal.toString()).toBe('60000')
  })

  it('số thue cho san (taxTotal) van uu tien — tuong thich code cu', () => {
    const money = computeOrderMoney({ lines: [{ price: 100_000, quantity: 1 }], taxTotal: 8_000, taxRate: 10 })
    expect(money.taxTotal.toString()).toBe('8000')
    expect(money.grandTotal.toString()).toBe('108000')
  })
})

/**
 * VAT theo TỪNG MÓN: cơm 8%, bia/rượu 10%.
 *
 * Mọi ca dưới đây kiểm thêm ba bất biến, vì đó là thứ sổ cái và phiếu in dựa vào:
 * 1. Σ thuế của các nhóm = `taxTotal` (phiếu in xong không lệch sổ);
 * 2. `revenue + serviceNet + taxTotal + tip = grandTotal` (bút toán cân từ đầu);
 * 3. tính lại từ dòng món ra đúng số đã lưu (không phụ thuộc cấu hình chi nhánh hiện tại).
 */
describe('computeOrderMoney — nhiều mức thuế', () => {
  const invariants = (money: ReturnType<typeof computeOrderMoney>) => {
    const taxByGroups = money.taxLines.reduce((total, group) => total.add(group.tax), new Prisma.Decimal(0))
    expect(taxByGroups.toString()).toBe(money.taxTotal.toString())
    expect(money.revenue.add(money.serviceNet).add(money.taxTotal).add(money.tipAmount).toString()).toBe(
      money.grandTotal.toString(),
    )
  }

  it('cơm 8% + bia 10%, giá đã gồm VAT: thuế mỗi món theo mức của nó', () => {
    const money = computeOrderMoney({
      lines: [
        { price: 100_000, quantity: 1, taxRate: 8 },
        { price: 50_000, quantity: 1, taxRate: 10 },
      ],
      taxRate: 8,
      pricesIncludeTax: true,
    })

    // 100.000/108*8 = 7.407; 50.000/110*10 = 4.545
    expect(money.taxTotal.toString()).toBe('11952')
    expect(money.grandTotal.toString()).toBe('150000')
    expect(money.taxLines.map((group) => [group.rate.toString(), group.base.toString(), group.tax.toString()])).toEqual([
      ['10', '50000', '4545'],
      ['8', '100000', '7407'],
    ])
    expect(money.revenue.toString()).toBe('138048')
    invariants(money)
  })

  it('cơm 8% + bia 10%, giá CHƯA gồm VAT: cộng thuế lên trên theo từng mức', () => {
    const money = computeOrderMoney({
      lines: [
        { price: 100_000, quantity: 1, taxRate: 8 },
        { price: 50_000, quantity: 1, taxRate: 10 },
      ],
      taxRate: 8,
      pricesIncludeTax: false,
    })

    expect(money.taxTotal.toString()).toBe('13000') // 8.000 + 5.000
    expect(money.grandTotal.toString()).toBe('163000')
    expect(money.revenue.toString()).toBe('150000')
    invariants(money)
  })

  it('giảm giá chia về từng nhóm theo tỉ lệ doanh số, tổng không lệch một đồng', () => {
    const money = computeOrderMoney({
      lines: [
        { price: 100_000, quantity: 1, taxRate: 8 },
        { price: 50_000, quantity: 1, taxRate: 10 },
      ],
      discountTotal: 30_000,
      taxRate: 8,
      pricesIncludeTax: true,
    })

    // 120.000 còn lại: nhóm 8% = 80.000, nhóm 10% = 40.000
    expect(money.taxLines.map((group) => [group.rate.toString(), group.base.toString(), group.tax.toString()])).toEqual([
      ['10', '40000', '3636'],
      ['8', '80000', '5926'],
    ])
    expect(money.taxTotal.toString()).toBe('9562')
    expect(money.grandTotal.toString()).toBe('120000')
    invariants(money)
  })

  it('phí phục vụ chịu mức mặc định của đơn và gộp vào dòng cùng mức trên phiếu', () => {
    const money = computeOrderMoney({
      lines: [
        { price: 100_000, quantity: 1, taxRate: 8 },
        { price: 50_000, quantity: 1, taxRate: 10 },
      ],
      serviceChargeRate: 5,
      taxRate: 8,
      pricesIncludeTax: true,
    })

    // phí 7.500 chịu 8% = 556, cộng vào dòng 8% (7.407) thành 7.963
    expect(money.taxLines.map((group) => [group.rate.toString(), group.base.toString(), group.tax.toString()])).toEqual([
      ['10', '50000', '4545'],
      ['8', '107500', '7963'],
    ])
    expect(money.taxTotal.toString()).toBe('12508')
    expect(money.grandTotal.toString()).toBe('157500')
    expect(money.serviceNet.toString()).toBe('6904')
    invariants(money)
  })

  it('mọi dòng cùng một mức LẠ: dùng mức của dòng, không phải mức mặc định', () => {
    const perLine = computeOrderMoney({
      lines: [
        { price: 100_000, quantity: 1, taxRate: 10 },
        { price: 50_000, quantity: 1, taxRate: 10 },
      ],
      taxRate: 8,
      pricesIncludeTax: true,
    })
    const wholeOrder = computeOrderMoney({
      lines: [{ price: 150_000, quantity: 1 }],
      taxRate: 10,
      pricesIncludeTax: true,
    })

    expect(perLine.taxTotal.toString()).toBe(wholeOrder.taxTotal.toString())
    expect(perLine.taxRate.toString()).toBe('10')
    invariants(perLine)
  })

  it('dòng khai đúng mức mặc định thì y hệt đơn không khai mức (không đổi số đơn cũ)', () => {
    const withRates = computeOrderMoney({
      lines: [
        { price: 100_000, quantity: 1, taxRate: 8 },
        { price: 50_000, quantity: 1, taxRate: 8 },
      ],
      serviceChargeRate: 5,
      taxRate: 8,
      pricesIncludeTax: true,
    })
    const legacy = computeOrderMoney({
      lines: [
        { price: 100_000, quantity: 1 },
        { price: 50_000, quantity: 1 },
      ],
      serviceChargeRate: 5,
      taxRate: 8,
      pricesIncludeTax: true,
    })

    expect(withRates.taxTotal.toString()).toBe(legacy.taxTotal.toString())
    expect(withRates.grandTotal.toString()).toBe(legacy.grandTotal.toString())
    expect(withRates.revenue.toString()).toBe(legacy.revenue.toString())
    expect(withRates.taxLines).toHaveLength(1)
  })

  it('dòng đã huỷ món (giá 0) không sinh nhóm thuế rỗng', () => {
    const money = computeOrderMoney({
      lines: [
        { price: 100_000, quantity: 1, taxRate: 8 },
        { price: 0, quantity: 1, taxRate: 10 },
      ],
      taxRate: 8,
      pricesIncludeTax: true,
    })

    expect(money.taxLines).toHaveLength(1)
    expect(money.taxLines[0].rate.toString()).toBe('8')
    invariants(money)
  })
})
