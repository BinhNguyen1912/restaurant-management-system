import { Prisma } from '@prisma/client'
import { buildOrderLedgerLines } from './order-ledger-lines'

/**
 * Đơn của lượt đặt bàn đã có cọc, khách trả NỐT bằng VNPay.
 *
 * Lỗi thật đã gặp (audit): nhánh VNPay ghi doanh thu theo `grandTotal` ĐẦY ĐỦ, rồi gọi thêm
 * `settleReservationDeposit` để chuyển cọc thành doanh thu LẦN NỮA. Với hoá đơn 1.000.000 và cọc
 * 200.000, doanh thu ghi 1.200.000 trong khi khách chỉ ăn 1.000.000 — sổ cân nhưng báo lãi khống.
 *
 * Nhánh tiền mặt không có lỗi này vì cọc được đưa NGAY vào chính bút toán bán hàng
 * (`depositSettled` → Nợ DEPOSIT_LIABILITY), không có bút toán tất toán riêng.
 *
 * Test dưới đây khoá hợp đồng của builder — nền móng mà nhánh VNPay phải dùng lại: cọc nằm trong
 * cùng bút toán, tổng doanh thu đúng bằng doanh thu thật của hoá đơn, không nhân đôi.
 */
describe('VNPay + cọc: builder phải hạch toán cọc trong CÙNG bút toán (không tất toán lần hai)', () => {
  const invoice = 1_000_000
  const deposit = 200_000
  const parts = {
    grandTotal: invoice,
    subtotal: invoice,
    discountTotal: 0,
    serviceChargeAmount: 0,
    taxTotal: 0,
  }

  const revenueOf = (lines: { accountCode: string; direction: 'DEBIT' | 'CREDIT'; amount: Prisma.Decimal }[]) =>
    lines
      .filter((line) => line.accountCode === 'REVENUE_FOOD' && line.direction === 'CREDIT')
      .reduce((total, line) => total.add(line.amount), new Prisma.Decimal(0))
      .minus(
        lines
          .filter((line) => line.accountCode === 'REVENUE_FOOD' && line.direction === 'DEBIT')
          .reduce((total, line) => total.add(line.amount), new Prisma.Decimal(0)),
      )

  it('doanh thu ghi đúng 1.000.000, KHÔNG phải 1.200.000', () => {
    const lines = buildOrderLedgerLines(parts, 'VNPAY_CLEARING', { depositSettled: deposit })

    expect(String(revenueOf(lines))).toBe(String(invoice))
  })

  it('tiền VNPay thu thêm chỉ là phần còn lại sau cọc (800.000)', () => {
    const lines = buildOrderLedgerLines(parts, 'VNPAY_CLEARING', { depositSettled: deposit })

    const clearing = lines.find((line) => line.accountCode === 'VNPAY_CLEARING' && line.direction === 'DEBIT')
    expect(String(clearing?.amount)).toBe(String(invoice - deposit))
  })

  it('cọc chuyển từ nợ khách sang doanh thu trong cùng bút toán (Nợ DEPOSIT_LIABILITY)', () => {
    const lines = buildOrderLedgerLines(parts, 'VNPAY_CLEARING', { depositSettled: deposit })

    const liability = lines.find((line) => line.accountCode === 'DEPOSIT_LIABILITY')
    expect(liability).toMatchObject({ direction: 'DEBIT' })
    expect(String(liability?.amount)).toBe(String(deposit))
  })

  it('tổng Nợ = tổng Có = grandTotal, không phát sinh dòng thừa', () => {
    const lines = buildOrderLedgerLines(parts, 'VNPAY_CLEARING', { depositSettled: deposit })

    const debit = lines
      .filter((line) => line.direction === 'DEBIT')
      .reduce((total, line) => total.add(line.amount), new Prisma.Decimal(0))
    const credit = lines
      .filter((line) => line.direction === 'CREDIT')
      .reduce((total, line) => total.add(line.amount), new Prisma.Decimal(0))
    expect(String(debit)).toBe(String(invoice))
    expect(String(credit)).toBe(String(invoice))
  })
})
