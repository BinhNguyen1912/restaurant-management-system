import { Prisma } from '@prisma/client'

import {
  buildAdjustmentLines,
  buildWasteLines,
  computeVarianceLine,
  computeVarianceLines,
  wasteValue,
} from '@/shared/service/stocktake-ledger'

/**
 * Phép tính tiền của kiểm kê (ticket #06, F3). Unit test vì đây là chỗ dễ sai nhất và không cần DB:
 * chênh lệch, quy tròn, và chiều của bút toán.
 */
describe('stocktake-ledger', () => {
  const sum = (lines: { direction: 'DEBIT' | 'CREDIT'; amount: Prisma.Decimal }[], direction: 'DEBIT' | 'CREDIT') =>
    lines
      .filter((line) => line.direction === direction)
      .reduce((total, line) => total.plus(line.amount), new Prisma.Decimal(0))

  it('chênh lệch = số đếm - tồn sổ lúc chốt, không phải lúc mở phiên', () => {
    // tồn sổ lúc chốt đã trừ phần bán trong lúc kiểm kê: đếm 8, sổ còn 8 -> không lệch
    const line = computeVarianceLine({ ingredientId: 1, countedQty: 8, bookQtyAtClose: 8, unitCost: 25_000 })
    expect(line.variance).toBe(0)
    expect(line.value.toFixed(2)).toBe('0.00')
  })

  it('thiếu hàng ra giá trị âm theo giá vốn tại lúc chốt', () => {
    const line = computeVarianceLine({ ingredientId: 1, countedQty: 7.5, bookQtyAtClose: 10, unitCost: '12500.50' })
    expect(line.variance).toBe(-2.5)
    expect(line.value.toFixed(2)).toBe('-31251.25')
  })

  it('quy tròn số lượng về 3 chữ số để không lệch 0.30000000000004 kiểu float', () => {
    const line = computeVarianceLine({ ingredientId: 1, countedQty: 0.1 + 0.2, bookQtyAtClose: 0, unitCost: 1000 })
    expect(line.variance).toBe(0.3)
    expect(line.value.toFixed(2)).toBe('300.00')
  })

  it('thiếu: Nợ hao hụt / Có tồn kho, gộp nhiều nguyên liệu thành một cặp dòng', () => {
    const lines = computeVarianceLines([
      { ingredientId: 1, countedQty: 9, bookQtyAtClose: 10, unitCost: 10_000 },
      { ingredientId: 2, countedQty: 4, bookQtyAtClose: 5, unitCost: 20_000 },
    ])
    const entry = buildAdjustmentLines(lines)

    expect(entry).toHaveLength(2)
    expect(sum(entry, 'DEBIT').toFixed(2)).toBe('30000.00')
    expect(sum(entry, 'CREDIT').toFixed(2)).toBe('30000.00')
    expect(entry[0]).toMatchObject({ accountCode: 'INVENTORY_SHRINKAGE', direction: 'DEBIT' })
    expect(entry[1]).toMatchObject({ accountCode: 'INVENTORY', direction: 'CREDIT' })
  })

  it('thừa: đảo chiều bút toán', () => {
    const entry = buildAdjustmentLines(
      computeVarianceLines([{ ingredientId: 1, countedQty: 12, bookQtyAtClose: 10, unitCost: 5000 }]),
    )

    expect(entry[0]).toMatchObject({ accountCode: 'INVENTORY', direction: 'DEBIT' })
    expect(entry[1]).toMatchObject({ accountCode: 'INVENTORY_SHRINKAGE', direction: 'CREDIT' })
    expect(sum(entry, 'DEBIT').toFixed(2)).toBe('10000.00')
  })

  it('vừa thiếu vừa thừa: hai cặp dòng, sổ vẫn cân', () => {
    const entry = buildAdjustmentLines(
      computeVarianceLines([
        { ingredientId: 1, countedQty: 9, bookQtyAtClose: 10, unitCost: 10_000 },
        { ingredientId: 2, countedQty: 6, bookQtyAtClose: 5, unitCost: 4000 },
      ]),
    )

    expect(entry).toHaveLength(4)
    expect(sum(entry, 'DEBIT').toFixed(2)).toBe(sum(entry, 'CREDIT').toFixed(2))
    expect(sum(entry, 'DEBIT').toFixed(2)).toBe('14000.00')
  })

  it('không lệch đồng nào thì không sinh bút toán', () => {
    const entry = buildAdjustmentLines(
      computeVarianceLines([{ ingredientId: 1, countedQty: 5, bookQtyAtClose: 5, unitCost: 7000 }]),
    )
    expect(entry).toHaveLength(0)
  })

  it('hao hụt ngoài phiên: giá trị tính toán giữ 2 chữ số, dòng bút toán về đồng nguyên', () => {
    // Giá trị để báo cáo/lưu ở StockWaste: giữ đủ hào.
    expect(wasteValue(1.5, '12000.25').toFixed(2)).toBe('18000.38')

    // Dòng bút toán: sổ cái chỉ nhận đồng nguyên, nên 18.000,38 -> 18.000.
    const entry = buildWasteLines(1.5, '12000.25')
    expect(entry).toHaveLength(2)
    expect(sum(entry, 'DEBIT').toFixed(0)).toBe('18000')
    expect(sum(entry, 'CREDIT').toFixed(0)).toBe('18000')
  })

  /*
   * Sổ cái CHỈ nhận đồng nguyên: migration `ledger_two_phase` đặt
   * `CHECK (amount > 0 AND amount = round(amount))`. Giá vốn nguyên liệu là `Decimal(14,2)` nên giá trị
   * hao hụt gần như luôn có phần lẻ (1,5 × 12.000,25 = 18.000,38). Trước đây builder trả đúng số lẻ đó
   * nên chốt kiểm kê / ghi hao hụt KHÔNG BAO GIỜ ghi được sổ — chết ở DB.
   *
   * Chốt: dòng bút toán phải là đồng nguyên, còn GIÁ TRỊ TÍNH TOÁN (lưu ở `StocktakeLine`,
   * `StockWaste.value`) vẫn giữ 2 chữ số để báo cáo hao hụt không bị lệch số.
   */
  it('dòng bút toán hao hụt luôn là đồng nguyên dù giá vốn lẻ', () => {
    const entry = buildWasteLines(1.5, '12000.25')
    expect(entry).toHaveLength(2)
    for (const line of entry) {
      expect(line.amount.equals(line.amount.toDecimalPlaces(0))).toBe(true)
    }
    // 18.000,38 -> 18.000 đồng nguyên, hai bên vẫn cân
    expect(sum(entry, 'DEBIT').toFixed(0)).toBe('18000')
    expect(sum(entry, 'CREDIT').toFixed(0)).toBe('18000')
  })

  it('dòng bút toán kiểm kê luôn là đồng nguyên dù giá vốn lẻ', () => {
    const entry = buildAdjustmentLines(
      computeVarianceLines([{ ingredientId: 1, countedQty: 1, bookQtyAtClose: 0, unitCost: '12000.25' }]),
    )
    expect(entry).toHaveLength(2)
    for (const line of entry) {
      expect(line.amount.equals(line.amount.toDecimalPlaces(0))).toBe(true)
    }
    expect(sum(entry, 'DEBIT').equals(sum(entry, 'CREDIT'))).toBe(true)
  })

  it('giá trị tính toán vẫn giữ 2 chữ số (không mất tiền trong báo cáo)', () => {
    expect(wasteValue(1.5, '12000.25').toFixed(2)).toBe('18000.38')
    const [line] = computeVarianceLines([{ ingredientId: 1, countedQty: 1.5, bookQtyAtClose: 0, unitCost: '12000.25' }])
    expect(line.value.toFixed(2)).toBe('18000.38')
  })

  it('nguyên liệu chưa khai giá vốn (0) thì không sinh bút toán 0 đồng', () => {
    expect(buildWasteLines(2, 0)).toHaveLength(0)
    expect(buildAdjustmentLines(computeVarianceLines([{ ingredientId: 1, countedQty: 0, bookQtyAtClose: 3, unitCost: 0 }]))).toHaveLength(0)
  })
})
