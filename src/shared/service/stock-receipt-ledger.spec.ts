import { Prisma } from '@prisma/client'
import { buildStockReceiptLines, receiptValue } from './stock-receipt-ledger'

/**
 * Bút toán nhập kho: `Nợ INVENTORY / Có SUPPLIER_PAYABLE`.
 *
 * Bối cảnh: trước đây nhập hàng chỉ tăng tồn kho mà không ghi sổ, trong khi bán hàng lại ghi giá vốn
 * `Nợ COGS / Có INVENTORY`. Kết quả là `INVENTORY` chỉ có vế Có, âm dần, và bảng cân đối không bao
 * giờ khớp với số tiền thật đã trả nhà cung cấp.
 */
describe('stock-receipt-ledger', () => {
  it('một lần nhập sinh đúng một cặp Nợ INVENTORY / Có SUPPLIER_PAYABLE', () => {
    const lines = buildStockReceiptLines(10, 12_000)

    expect(lines).toHaveLength(2)
    expect(lines[0]).toMatchObject({ accountCode: 'INVENTORY', direction: 'DEBIT' })
    expect(lines[1]).toMatchObject({ accountCode: 'SUPPLIER_PAYABLE', direction: 'CREDIT' })
    expect(String(lines[0].amount)).toBe('120000')
    expect(String(lines[1].amount)).toBe('120000')
  })

  it('giá trị lô = số lượng × đơn giá, quy về ĐỒNG NGUYÊN', () => {
    // 1.5 × 12.000,25 = 18.000,375 -> 18.000 (sổ cái chỉ nhận đồng nguyên)
    expect(String(receiptValue(1.5, '12000.25'))).toBe('18000')

    const lines = buildStockReceiptLines(1.5, '12000.25')
    for (const line of lines) {
      expect(line.amount.equals(line.amount.toDecimalPlaces(0))).toBe(true)
    }
  })

  it('số lượng lẻ có thể làm tròn LÊN: 0.5 × 25.000,5 = 12.500,25 -> 12.500', () => {
    expect(String(receiptValue(0.5, '25000.5'))).toBe('12500')
  })

  it('đơn giá 0 thì KHÔNG sinh bút toán 0 đồng', () => {
    expect(buildStockReceiptLines(5, 0)).toEqual([])
  })

  it('hai vế luôn bằng nhau, nên bút toán luôn cân', () => {
    const lines = buildStockReceiptLines(3, '9999.99')
    const debit = lines
      .filter((line) => line.direction === 'DEBIT')
      .reduce((total, line) => total.add(line.amount), new Prisma.Decimal(0))
    const credit = lines
      .filter((line) => line.direction === 'CREDIT')
      .reduce((total, line) => total.add(line.amount), new Prisma.Decimal(0))
    expect(debit.equals(credit)).toBe(true)
  })
})
