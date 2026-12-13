import { BadRequestException } from '@nestjs/common'
import { Prisma } from '@prisma/client'

import { splitTaxByBase } from '@/shared/service/order-money'

/** Tiền của 1 đơn đã bóc tách (ADR 0001 D6). tip luôn 0 — khoan làm. */
export type OrderMoneyParts = {
  grandTotal: Prisma.Decimal.Value
  subtotal: Prisma.Decimal.Value
  discountTotal: Prisma.Decimal.Value
  serviceChargeAmount: Prisma.Decimal.Value
  taxTotal: Prisma.Decimal.Value
  tipAmount?: Prisma.Decimal.Value
  /**
   * Giá menu đã gồm VAT chưa — lấy từ `Order.pricesIncludeTax` (cột snapshot của đơn).
   * Không truyền (bút toán cũ, dữ liệu backfill) thì suy ra từ `grandTotal`.
   */
  pricesIncludeTax?: boolean
}

export type LedgerLineSpec = {
  accountCode: string
  direction: 'DEBIT' | 'CREDIT'
  amount: Prisma.Decimal
}

/**
 * Tài khoản nhận tiền khi khách trả.
 *
 * `STAFF_RECEIVABLE` là ca khách trả qua tài khoản CỦA NHÂN VIÊN (chuyển khoản/ví điện tử vào tài
 * khoản cá nhân hoặc tài khoản khác của quán): tiền CHƯA vào két nên không được ghi Nợ CASH. Đây là
 * khoản phải thu từ nhân viên, đối ứng với nghiệp vụ nộp lại tiền sau đó.
 *
 * Ghi nhầm ca này thành CASH sẽ làm `expectedCash` của ca cao hơn tiền đếm thật và sinh khoản
 * "thiếu quỹ" giả, quy trách nhiệm cho nhân viên về số tiền đang nằm trong tài khoản họ.
 */
export type PaymentAccount = 'CASH' | 'VNPAY_CLEARING' | 'STAFF_RECEIVABLE'

const ZERO = new Prisma.Decimal(0)

/**
 * Lệch tối đa được phép đẩy vào `ROUNDING_ADJUSTMENT`: 1 đồng, đúng bằng sai số làm tròn của VND.
 * Lớn hơn nghĩa là số trên đơn không khớp nhau — ghi sổ thì bút toán vẫn "cân" nhưng doanh thu
 * đã bị bịa thêm/giấu đi, nên thà chặn lại còn hơn ghi (M2 #4).
 */
const MAX_ROUNDING = new Prisma.Decimal(1)

/**
 * Sổ cái chỉ nhận số nguyên đồng (CK_LedgerLine_amount: amount > 0 AND amount = round(amount)).
 * VND không có đơn vị lẻ nên làm tròn về đồng ở đây, phần chênh đi vào ROUNDING_ADJUSTMENT.
 */
const d = (value: Prisma.Decimal.Value | undefined | null): Prisma.Decimal =>
  value === undefined || value === null ? new Prisma.Decimal(0) : new Prisma.Decimal(value).toDecimalPlaces(0)

/**
 * Sinh các dòng bút toán cho 1 đơn đã thu tiền.
 *
 * Quy tắc (ADR 0001 D6):
 * - Nợ tiền (CASH / VNPAY_CLEARING) = `grandTotal` trừ phần cọc đã dùng — đúng số tiền khách trả tại quầy
 * - Nợ `DEPOSIT_LIABILITY` = phần cọc đã nhận trước đó, nay mới thành doanh thu
 * - Có doanh thu món = (subtotal − discount) − phần VAT nằm trong tiền món
 * - Có phí phục vụ = phí − phần VAT nằm trong phí (khi giá menu đã gồm thuế)
 * - Phần chênh còn lại (làm tròn) ghi vào `ROUNDING_ADJUSTMENT` để bút toán LUÔN cân — nhưng chỉ
 *   chấp nhận lệch ≤ 1đ; lệch lớn hơn ném `Error.LedgerRoundingTooLarge` chứ không giấu vào sổ.
 * - Có `TIP_PAYABLE` = tip: tiền khách thưởng là nợ phải trả nhân viên, KHÔNG phải doanh thu của
 *   quán. Trước đây tip không ghi sổ nên nó rơi vào `ROUNDING_ADJUSTMENT` — tài khoản chỉ được
 *   phép lệch ≤ 1đ làm tròn, gặp đơn có tip là sai bản chất.
 *
 * Hàm này cam kết: Σ Nợ = Σ Có = `grandTotal`, cọc chỉ đổi chỗ ghi nợ chứ không đổi tổng.
 */
export function buildOrderLedgerLines(
  parts: OrderMoneyParts,
  paidInto: PaymentAccount,
  options?: { depositSettled?: Prisma.Decimal.Value },
): LedgerLineSpec[] {
  const grandTotal = d(parts.grandTotal)
  if (grandTotal.lessThanOrEqualTo(0)) return []

  const depositSettled = d(options?.depositSettled)
  // Cọc đã nhận trước đó là nợ với khách: chỉ phần còn lại mới là tiền thu tại quầy.
  const settled = depositSettled.greaterThan(0) ? Prisma.Decimal.min(depositSettled, grandTotal) : ZERO
  const cashCollected = grandTotal.minus(settled)

  const lines: LedgerLineSpec[] = []
  if (cashCollected.greaterThan(0)) lines.push({ accountCode: paidInto, direction: 'DEBIT', amount: cashCollected })
  if (settled.greaterThan(0)) lines.push({ accountCode: 'DEPOSIT_LIABILITY', direction: 'DEBIT', amount: settled })

  const service = d(parts.serviceChargeAmount)
  const tax = d(parts.taxTotal)
  const tip = d(parts.tipAmount)

  // Doanh thu KHÔNG gồm VAT. Khi giá menu đã gồm thuế, VAT nằm rải trong cả tiền món và phí
  // phục vụ (phí phục vụ cũng chịu VAT) — phải chia thuế về đúng nguồn, nếu không doanh thu món
  // bị trừ cả phần VAT của phí, còn `SERVICE_CHARGE` thì ghi khống đúng phần đó.
  const goodsBase = Prisma.Decimal.max(d(parts.subtotal).minus(d(parts.discountTotal)), ZERO)
  const billBeforeTax = goodsBase.add(service)
  // Đơn tạo trước khi có cột `pricesIncludeTax`: suy ra từ tổng — giá đã gồm thuế thì
  // grandTotal đúng bằng tiền món + phí, chưa gồm thì đã cộng thêm thuế.
  const pricesIncludeTax = parts.pricesIncludeTax ?? grandTotal.minus(tip).equals(billBeforeTax)
  const { goodsVat, serviceVat } = pricesIncludeTax
    ? splitTaxByBase(goodsBase, service, tax)
    : { goodsVat: ZERO, serviceVat: ZERO }

  const revenue = goodsBase.minus(goodsVat)
  const serviceNet = service.minus(serviceVat)
  if (revenue.greaterThan(0)) lines.push({ accountCode: 'REVENUE_FOOD', direction: 'CREDIT', amount: revenue })

  if (serviceNet.greaterThan(0)) lines.push({ accountCode: 'SERVICE_CHARGE', direction: 'CREDIT', amount: serviceNet })

  if (tax.greaterThan(0)) lines.push({ accountCode: 'TAX_PAYABLE', direction: 'CREDIT', amount: tax })

  // Tip là nợ phải trả nhân viên: ghi riêng để không bị coi là doanh thu hay sai số làm tròn.
  if (tip.greaterThan(0)) lines.push({ accountCode: 'TIP_PAYABLE', direction: 'CREDIT', amount: tip })

  const credited = lines
    .filter((line) => line.direction === 'CREDIT')
    .reduce((total, line) => total.add(line.amount), ZERO)

  const difference = grandTotal.minus(credited)
  const rounding = difference.toDecimalPlaces(0)
  // Sai số làm tròn ≤ 1đ thì ghi nhận cho bút toán cân; lớn hơn là số liệu đơn không khớp nhau,
  // chặn trước khi chạm sổ. Không sinh dòng 0 đồng (DB cấm `amount > 0`).
  if (rounding.abs().greaterThan(MAX_ROUNDING)) {
    throw new BadRequestException('Error.LedgerRoundingTooLarge')
  }
  if (!rounding.isZero()) {
    lines.push({
      accountCode: 'ROUNDING_ADJUSTMENT',
      direction: rounding.greaterThan(0) ? 'CREDIT' : 'DEBIT',
      amount: rounding.abs(),
    })
  }

  return lines
}
