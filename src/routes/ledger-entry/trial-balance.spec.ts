import { Prisma } from '@prisma/client'
import { buildTrialBalanceRow, isAbnormalBalance } from '@/routes/ledger-entry/trial-balance'

/**
 * Bảng cân đối phát sinh là công cụ KIỂM CHỨNG hạch toán, nên bản thân nó phải đúng trước.
 *
 * Trọng tâm là `isAbnormalBalance`: nếu phân loại sai dấu, bảng sẽ chỉ đúng chỗ không có lỗi và
 * bỏ qua chỗ có lỗi — tệ hơn là không có bảng, vì người dùng tin vào dấu tick xanh.
 */
describe('isAbnormalBalance (bảng cân đối phát sinh)', () => {
  const d = (value: number | string) => new Prisma.Decimal(value)

  describe('ASSET / EXPENSE tăng bằng Nợ', () => {
    it('số dư dương là bình thường', () => {
      expect(isAbnormalBalance('ASSET', d(1_000_000))).toBe(false)
      expect(isAbnormalBalance('EXPENSE', d(500_000))).toBe(false)
    })

    it('số dư âm là bất thường — đúng lỗi INVENTORY bị ghi Có nhiều hơn Nợ', () => {
      expect(isAbnormalBalance('ASSET', d(-1_009_292_568))).toBe(true)
      expect(isAbnormalBalance('EXPENSE', d(-3_940_000))).toBe(true)
    })
  })

  describe('LIABILITY / EQUITY / REVENUE tăng bằng Có', () => {
    it('số dư âm là bình thường', () => {
      expect(isAbnormalBalance('LIABILITY', d(-45_500_000))).toBe(false)
      expect(isAbnormalBalance('EQUITY', d(-10_000))).toBe(false)
      expect(isAbnormalBalance('REVENUE', d(-2_000_000))).toBe(false)
    })

    it('số dư dương là bất thường', () => {
      expect(isAbnormalBalance('LIABILITY', d(45_500_000))).toBe(true)
      expect(isAbnormalBalance('REVENUE', d(100_000))).toBe(true)
    })
  })

  it('số dư bằng 0 không bao giờ bất thường, ở mọi loại tài khoản', () => {
    for (const type of ['ASSET', 'LIABILITY', 'EQUITY', 'REVENUE', 'EXPENSE'] as const) {
      expect(isAbnormalBalance(type, d(0))).toBe(false)
    }
  })
})

describe('buildTrialBalanceRow (công thức số dư)', () => {
  it('cuối kỳ = đầu kỳ + Nợ − Có', () => {
    const row = buildTrialBalanceRow({
      code: 'CASH',
      name: 'Tiền mặt',
      type: 'ASSET',
      opening: 1_000_000,
      debit: 500_000,
      credit: 200_000,
    })

    expect(row.closing.toFixed(0)).toBe('1300000')
    expect(row.abnormal).toBe(false)
  })

  it('Có nhiều hơn Nợ đẩy tài sản sang âm và bật cờ bất thường', () => {
    const row = buildTrialBalanceRow({
      code: 'INVENTORY',
      name: 'Kho hàng',
      type: 'ASSET',
      opening: 230_000,
      debit: 0,
      credit: 1_013_469_568,
    })

    expect(row.closing.isNegative()).toBe(true)
    expect(row.abnormal).toBe(true)
  })

  it('đầu kỳ âm kéo theo cuối kỳ: chỉ báo sai khi sai thật', () => {
    // Nợ phải trả: đầu kỳ -100.000 là bình thường (đang nợ), phát sinh Nợ 100.000 tất toán về 0.
    const settled = buildTrialBalanceRow({
      code: 'SUPPLIER_PAYABLE',
      name: 'Phải trả nhà cung cấp',
      type: 'LIABILITY',
      opening: -100_000,
      debit: 100_000,
      credit: 0,
    })
    expect(settled.closing.toFixed(0)).toBe('0')
    expect(settled.abnormal).toBe(false)

    // Trả nhiều hơn nợ => dư Nợ trên tài khoản nợ phải trả => bất thường.
    const overpaid = buildTrialBalanceRow({
      code: 'SUPPLIER_PAYABLE',
      name: 'Phải trả nhà cung cấp',
      type: 'LIABILITY',
      opening: -100_000,
      debit: 150_000,
      credit: 0,
    })
    expect(overpaid.closing.toFixed(0)).toBe('50000')
    expect(overpaid.abnormal).toBe(true)
  })

  it('số lẻ thập phân không sinh sai số float', () => {
    const row = buildTrialBalanceRow({
      code: 'CASH',
      name: 'Tiền mặt',
      type: 'ASSET',
      opening: '0.10',
      debit: '0.20',
      credit: 0,
    })
    expect(row.closing.toFixed(2)).toBe('0.30')
  })
})
