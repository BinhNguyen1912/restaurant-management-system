import { Prisma } from '@prisma/client'

export type OrderMoneyLine = {
  price: Prisma.Decimal.Value
  quantity: number
  /**
   * VAT (%) của RIÊNG dòng món. Bỏ trống thì dùng `taxRate` của đơn (mức của chi nhánh).
   *
   * Mức thuế là thuộc tính của LOẠI HÀNG chứ không của quán: bia/rượu 10%, đồ ăn 8%. Gộp cả đơn
   * vào một mức nghĩa là quán thu thiếu thuế của bia hoặc thu thừa của cơm.
   */
  taxRate?: Prisma.Decimal.Value | null
}

/**
 * Một mức thuế trên phiếu: doanh số chịu mức đó và số thuế đã tính.
 * Tổng `tax` của mọi nhóm LUÔN bằng `taxTotal` của đơn — phiếu in xong không được lệch sổ.
 */
export type TaxRateGroup = { rate: Prisma.Decimal; base: Prisma.Decimal; tax: Prisma.Decimal }

export type OrderMoneyInput = {
  lines: OrderMoneyLine[]
  discountTotal?: Prisma.Decimal.Value
  /** don vi %, vd 5 = 5% */
  serviceChargeRate?: Prisma.Decimal.Value
  /**
   * VAT (%) mặc định của đơn (mức của chi nhánh). Dùng cho dòng món không khai mức riêng và cho
   * phí phục vụ. Bo qua neu `pricesIncludeTax = true` (khi do VAT duoc TRICH RA tu gia menu).
   */
  taxRate?: Prisma.Decimal.Value
  /** Gia tren menu DA gom VAT chua (VN: thuong la da gom) */
  pricesIncludeTax?: boolean
  /** So tien thue co dinh (uu tien hon taxRate) — giu tuong thich voi code cu */
  taxTotal?: Prisma.Decimal.Value
  /** tip khoan lam: luon truyen 0 */
  tipAmount?: Prisma.Decimal.Value
}

export type OrderMoney = {
  subtotal: Prisma.Decimal
  discountTotal: Prisma.Decimal
  serviceChargeRate: Prisma.Decimal
  serviceChargeAmount: Prisma.Decimal
  /**
   * VAT (%) áp cho đơn: mức duy nhất của cả đơn nếu mọi dòng cùng mức (kể cả trường hợp mọi món
   * đều khai mức riêng giống nhau), ngược lại là mức mặc định của đơn. Mức THẬT của từng dòng nằm
   * trong `taxLines` và trong snapshot của dòng món.
   */
  taxRate: Prisma.Decimal
  taxTotal: Prisma.Decimal
  /** Thuế tách theo từng mức — phiếu in dùng để in "VAT 10%" và bảng tổng theo mức */
  taxLines: TaxRateGroup[]
  tipAmount: Prisma.Decimal
  /**
   * Doanh thu MÓN, đã trừ phần VAT nằm trong giá món — số ghi Có `REVENUE_FOOD`.
   * VAT của phí phục vụ KHÔNG trừ vào đây (xem `serviceNet`).
   */
  revenue: Prisma.Decimal
  /** Phí phục vụ đã trừ phần VAT của chính nó — số ghi Có `SERVICE_CHARGE` */
  serviceNet: Prisma.Decimal
  grandTotal: Prisma.Decimal
}

const ZERO = new Prisma.Decimal(0)
const TWO_PLACES = 2
/**
 * VND không có đơn vị lẻ: sổ cái CHỈ nhận số nguyên đồng (ràng buộc CK_LedgerLine_amount).
 * Nên thuế / phí / tổng phải làm tròn về đồng ngay khi tính đơn.
 */
const VND = 0
const HUNDRED = new Prisma.Decimal(100)

const toDecimal = (value?: Prisma.Decimal.Value | null): Prisma.Decimal =>
  value === undefined || value === null ? new Prisma.Decimal(0) : new Prisma.Decimal(value)

/**
 * Chia số VAT đã trích ra về đúng NGUỒN của nó: tiền món và phí phục vụ.
 *
 * Giá menu đã gồm VAT thì thuế nằm rải trong cả hai khoản — phí phục vụ cũng là giá tính
 * thuế (đúng luật VN). Gom hết VAT vào tiền món sẽ làm doanh thu món hụt đúng phần VAT của
 * phí và phí phục vụ bị ghi khống (tài khoản `SERVICE_CHARGE` cõng cả thuế).
 *
 * Chia theo tỉ lệ nguồn, phần dư (do làm tròn) dồn về phí để `goodsVat + serviceVat` LUÔN
 * bằng `taxTotal` — bút toán không được lệch một đồng.
 */
export function splitTaxByBase(
  goodsBase: Prisma.Decimal.Value,
  serviceChargeAmount: Prisma.Decimal.Value,
  taxTotal: Prisma.Decimal.Value,
): { goodsVat: Prisma.Decimal; serviceVat: Prisma.Decimal } {
  const base = toDecimal(goodsBase)
  const service = toDecimal(serviceChargeAmount)
  const tax = toDecimal(taxTotal).toDecimalPlaces(VND)
  const bill = base.add(service)

  if (tax.isZero() || bill.lessThanOrEqualTo(0)) return { goodsVat: ZERO, serviceVat: ZERO }

  const goodsVat = tax.mul(base).div(bill).toDecimalPlaces(VND)
  return { goodsVat, serviceVat: tax.minus(goodsVat) }
}

/** Thuế trên một khoản tiền: giá đã gồm thuế thì TRÍCH ra, chưa gồm thì CỘNG lên. */
function taxOnBase(base: Prisma.Decimal, rate: Prisma.Decimal, pricesIncludeTax: boolean): Prisma.Decimal {
  if (rate.lessThanOrEqualTo(0) || base.lessThanOrEqualTo(0)) return ZERO
  return pricesIncludeTax
    ? base.mul(rate).div(HUNDRED.add(rate)).toDecimalPlaces(VND)
    : base.mul(rate).div(HUNDRED).toDecimalPlaces(VND)
}

/**
 * Gom các dòng món theo mức thuế hiệu lực (`line.taxRate ?? defaultRate`).
 *
 * Sắp theo mức TĂNG DẦN: thứ tự này quyết định nhóm nào nhận phần dư khi chia giảm giá, nên phải
 * ổn định (cùng một đơn luôn ra cùng một kết quả, không phụ thuộc thứ tự gọi món).
 */
function collectRateGroups(lines: OrderMoneyLine[], defaultRate: Prisma.Decimal) {
  const totals = new Map<string, { rate: Prisma.Decimal; total: Prisma.Decimal }>()
  for (const line of lines) {
    const amount = toDecimal(line.price).mul(line.quantity)
    if (amount.lessThanOrEqualTo(0)) continue
    const rate = line.taxRate === undefined || line.taxRate === null ? defaultRate : toDecimal(line.taxRate)
    const key = rate.toString()
    const entry = totals.get(key) ?? { rate, total: ZERO }
    entry.total = entry.total.add(amount)
    totals.set(key, entry)
  }
  return [...totals.values()].sort((a, b) => a.rate.comparedTo(b.rate))
}

/**
 * Chia giảm giá về từng NHÓM thuế theo tỉ lệ doanh số của nhóm.
 *
 * Phần dư do làm tròn dồn vào nhóm cuối để Σ base = `taxableBase` đúng từng đồng — hụt một đồng ở
 * đây là tổng thuế các nhóm không còn khớp `taxTotal`, và bút toán sẽ phải nuốt phần lệch đó vào
 * tài khoản làm tròn (chỉ được phép ≤ 1đ).
 */
function allocateDiscountByRate(
  groups: { rate: Prisma.Decimal; total: Prisma.Decimal }[],
  subtotal: Prisma.Decimal,
  taxableBase: Prisma.Decimal,
): Map<string, Prisma.Decimal> {
  const bases = new Map<string, Prisma.Decimal>()
  if (groups.length === 0) return bases
  if (subtotal.lessThanOrEqualTo(0)) {
    for (const group of groups) bases.set(group.rate.toString(), ZERO)
    return bases
  }

  let assigned = ZERO
  groups.forEach((group, index) => {
    const base =
      index === groups.length - 1
        ? taxableBase.minus(assigned)
        : group.total.mul(taxableBase).div(subtotal).toDecimalPlaces(VND)
    assigned = assigned.add(base)
    bases.set(group.rate.toString(), base)
  })
  return bases
}

/**
 * Tinh tien cho 1 don (ADR 0001 D5/D6).
 *
 * Quy tac:
 * - subtotal = Σ (giá dòng × số lượng)
 * - phí phục vụ tính trên phần sau giảm giá: (subtotal - discount) × rate%
 * - thuế và tip cộng thẳng vào tổng, không chịu phí phục vụ
 * - giảm giá không được đẩy tổng xuống âm
 * - mọi phép tính bằng Decimal, làm tròn 2 chữ số
 *
 * VAT theo TỪNG MÓN:
 * - Mọi dòng cùng một mức (kể cả đơn cũ, dòng không khai mức) → công thức MỘT MỨC như trước, để số
 *   của những đơn đã ghi sổ không đổi một đồng nào.
 * - Nhiều mức → tính thuế theo từng nhóm trên phần doanh số của nhóm sau khi chia giảm giá; phí
 *   phục vụ chịu mức mặc định của đơn. `taxTotal` = Σ thuế các nhóm.
 * - `revenue` / `serviceNet` vẫn chia thuế về nguồn theo TỈ LỆ (`splitTaxByBase`) trong CẢ HAI
 *   trường hợp: đó đúng là cách `buildOrderLedgerLines` chia khi ghi sổ, nên đơn và sổ không thể
 *   lệch nhau ở đơn trộn mức.
 */
export function computeOrderMoney(input: OrderMoneyInput): OrderMoney {
  const subtotal = input.lines
    .reduce((total, line) => total.add(toDecimal(line.price).mul(line.quantity)), ZERO)
    .toDecimalPlaces(TWO_PLACES)

  const discountRaw = toDecimal(input.discountTotal).toDecimalPlaces(TWO_PLACES)
  const discountTotal = Prisma.Decimal.min(discountRaw, subtotal)

  const serviceChargeRate = toDecimal(input.serviceChargeRate)
  const taxableBase = subtotal.minus(discountTotal)
  const serviceChargeAmount = taxableBase
    .mul(serviceChargeRate)
    .div(100)
    .toDecimalPlaces(VND)

  const tipAmount = toDecimal(input.tipAmount).toDecimalPlaces(TWO_PLACES)
  const billBeforeTax = taxableBase.add(serviceChargeAmount)

  // VAT co 2 kieu (chot voi chu du an):
  //  1) Gia menu DA gom VAT  -> trich thue ra tu hoa don, tong khong doi
  //  2) Gia menu CHUA gom VAT -> cong thue len tren
  const defaultRate = toDecimal(input.taxRate)
  const pricesIncludeTax = input.pricesIncludeTax !== false
  const explicitTax = input.taxTotal === undefined || input.taxTotal === null ? null : toDecimal(input.taxTotal)

  const rateGroups = collectRateGroups(input.lines, defaultRate)
  /** Mức duy nhất của cả đơn; `null` khi đơn trộn nhiều mức thuế */
  const singleRate = rateGroups.length <= 1 ? (rateGroups[0]?.rate ?? defaultRate) : null

  let taxRate: Prisma.Decimal
  let taxTotal: Prisma.Decimal
  let grandTotal: Prisma.Decimal
  let revenue: Prisma.Decimal
  let serviceNet: Prisma.Decimal
  let taxLines: TaxRateGroup[]

  if (explicitTax !== null) {
    // Tuong thich code cu: so thue cho san (thue cong len tren)
    taxRate = singleRate ?? defaultRate
    taxTotal = explicitTax.toDecimalPlaces(VND)
    grandTotal = billBeforeTax.add(taxTotal).add(tipAmount).toDecimalPlaces(VND)
    revenue = taxableBase.toDecimalPlaces(VND)
    serviceNet = serviceChargeAmount
    taxLines = [{ rate: taxRate, base: billBeforeTax, tax: taxTotal }]
  } else if (singleRate !== null) {
    // MỘT mức thuế cho cả đơn (kể cả đơn không có dòng nào) — công thức cũ, giữ nguyên từng đồng.
    taxRate = singleRate
    if (pricesIncludeTax && taxRate.greaterThan(0)) {
      // Gia da gom VAT: thue TRICH RA tu hoa don = tong / (1 + rate) * rate
      grandTotal = billBeforeTax.add(tipAmount).toDecimalPlaces(VND)
      const divisor = HUNDRED.add(taxRate)
      taxTotal = billBeforeTax.mul(taxRate).div(divisor).toDecimalPlaces(VND)
      // Doanh thu = tien hang thuan - thue (dong nguyen, khop but toan). Thue cua PHI PHUC VU
      // khong duoc tru vao doanh thu mon: chia theo nguon.
      const { goodsVat, serviceVat } = splitTaxByBase(taxableBase, serviceChargeAmount, taxTotal)
      revenue = taxableBase.minus(goodsVat).toDecimalPlaces(VND)
      serviceNet = serviceChargeAmount.minus(serviceVat)
    } else {
      // Gia chua gom VAT: cong thue len tren
      taxTotal = billBeforeTax.mul(taxRate).div(100).toDecimalPlaces(VND)
      grandTotal = billBeforeTax.add(taxTotal).add(tipAmount).toDecimalPlaces(VND)
      revenue = taxableBase.toDecimalPlaces(VND)
      serviceNet = serviceChargeAmount
    }
    taxLines = [{ rate: taxRate, base: billBeforeTax, tax: taxTotal }]
  } else {
    // NHIỀU mức thuế: thuế tính theo TỪNG NHÓM doanh số.
    taxRate = defaultRate
    const bases = allocateDiscountByRate(rateGroups, subtotal, taxableBase)
    const byRate = new Map<string, TaxRateGroup>()

    let goodsTax = ZERO
    for (const group of rateGroups) {
      const key = group.rate.toString()
      const base = bases.get(key) ?? ZERO
      const tax = taxOnBase(base, group.rate, pricesIncludeTax)
      goodsTax = goodsTax.add(tax)
      byRate.set(key, { rate: group.rate, base, tax })
    }

    // Phí phục vụ là giá tính thuế của DỊCH VỤ ăn uống, không phải của món: chịu mức mặc định của
    // đơn. Gộp vào dòng cùng mức để phiếu chỉ in một dòng cho mỗi mức thuế.
    const serviceTax = taxOnBase(serviceChargeAmount, defaultRate, pricesIncludeTax)
    const serviceKey = defaultRate.toString()
    const serviceGroup = byRate.get(serviceKey)
    byRate.set(serviceKey, {
      rate: defaultRate,
      base: (serviceGroup?.base ?? ZERO).add(serviceChargeAmount),
      tax: (serviceGroup?.tax ?? ZERO).add(serviceTax),
    })

    taxTotal = goodsTax.add(serviceTax)
    taxLines = [...byRate.values()].sort((a, b) => b.rate.comparedTo(a.rate))

    const { goodsVat, serviceVat } = pricesIncludeTax
      ? splitTaxByBase(taxableBase, serviceChargeAmount, taxTotal)
      : { goodsVat: ZERO, serviceVat: ZERO }
    revenue = taxableBase.minus(goodsVat).toDecimalPlaces(VND)
    serviceNet = serviceChargeAmount.minus(serviceVat)
    grandTotal = (pricesIncludeTax ? billBeforeTax : billBeforeTax.add(taxTotal)).add(tipAmount).toDecimalPlaces(VND)
  }

  return {
    subtotal,
    discountTotal,
    serviceChargeRate,
    serviceChargeAmount,
    taxRate,
    taxTotal,
    taxLines,
    tipAmount,
    revenue,
    serviceNet,
    grandTotal,
  }
}
