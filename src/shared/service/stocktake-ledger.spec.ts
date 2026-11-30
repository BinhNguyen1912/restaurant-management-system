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

  it('hao hụt ngoài phiên: giá trị = số lượng × giá vốn, một cặp dòng thiếu hàng', () => {
    expect(wasteValue(1.5, '12000.25').toFixed(2)).toBe('18000.38')

    const entry = buildWasteLines(1.5, '12000.25')
    expect(entry).toHaveLength(2)
    expect(sum(entry, 'DEBIT').toFixed(2)).toBe('18000.38')
    expect(sum(entry, 'CREDIT').toFixed(2)).toBe('18000.38')
  })

  it('nguyên liệu chưa khai giá vốn (0) thì không sinh bút toán 0 đồng', () => {
    expect(buildWasteLines(2, 0)).toHaveLength(0)
    expect(buildAdjustmentLines(computeVarianceLines([{ ingredientId: 1, countedQty: 0, bookQtyAtClose: 3, unitCost: 0 }]))).toHaveLength(0)
  })
})
