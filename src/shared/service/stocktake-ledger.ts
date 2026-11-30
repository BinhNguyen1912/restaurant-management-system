import { Prisma } from '@prisma/client'

/**
 * Tính chênh lệch kiểm kê và dựng bút toán điều chỉnh tồn (ticket #06, F3).
 *
 * Tách khỏi Prisma để test được phép tính tiền mà không cần DB — đây là chỗ dễ sai nhất của cả vé.
 *
 * Hai bất biến:
 *
 * 1. **Chênh lệch đo tại LÚC CHỐT**, không phải lúc mở phiên. Quán vẫn bán trong lúc kiểm kê, nên
 *    lấy mốc mở phiên sẽ biến mọi món bán được trong lúc đếm thành "mất trộm".
 * 2. **Điều chỉnh không đụng `unitCost`.** Bút toán định giá theo giá vốn của nguyên liệu tại lúc
 *    chốt; nếu sửa `unitCost` thì COGS của kỳ sau nhảy theo, và đó là lỗi kế toán chứ không phải
 *    quyết định nghiệp vụ.
 */

/** Số lẻ của số lượng: cân kho đo tới gram, nên 3 chữ số thập phân là đủ và tránh 0.30000000000004 */
const QTY_SCALE = 1_000

export type CountedLine = {
  ingredientId: number
  /** số đếm thực tế trên kệ */
  countedQty: number
  /** tồn sổ đọc ngay trước khi ghi đè (đã trừ phần bán trong lúc kiểm kê) */
  bookQtyAtClose: number
  /** giá vốn 1 đơn vị tại lúc chốt */
  unitCost: Prisma.Decimal.Value
}

export type VarianceLine = {
  ingredientId: number
  countedQty: number
  bookQtyAtClose: number
  /** countedQty - bookQtyAtClose (âm = thiếu) */
  variance: number
  unitCost: Prisma.Decimal
  /** variance * unitCost, 2 chữ số thập phân (âm = thiếu giá trị) */
  value: Prisma.Decimal
}

export function roundQty(quantity: number): number {
  return Math.round(quantity * QTY_SCALE) / QTY_SCALE
}

/** Chênh lệch của một dòng; giá trị ra tiền theo giá vốn tại lúc chốt */
export function computeVarianceLine(line: CountedLine): VarianceLine {
  const unitCost = new Prisma.Decimal(line.unitCost ?? 0).toDecimalPlaces(2)
  const variance = roundQty(line.countedQty - line.bookQtyAtClose)
  const value = new Prisma.Decimal(variance).times(unitCost).toDecimalPlaces(2)
  return {
    ingredientId: line.ingredientId,
    countedQty: roundQty(line.countedQty),
    bookQtyAtClose: roundQty(line.bookQtyAtClose),
    variance,
    unitCost,
    value,
  }
}

export function computeVarianceLines(lines: CountedLine[]): VarianceLine[] {
  return lines.map(computeVarianceLine)
}

export type StockLedgerLine = {
  accountCode: 'INVENTORY' | 'INVENTORY_SHRINKAGE'
  direction: 'DEBIT' | 'CREDIT'
  amount: Prisma.Decimal
}

/**
 * Dựng bút toán điều chỉnh từ các dòng chênh lệch.
 *
 * Gộp theo tổng thay vì một cặp dòng cho mỗi nguyên liệu: chi tiết từng nguyên liệu đã nằm trong
 * `StocktakeLine` (số đếm, chênh lệch, giá trị), còn sổ cái chỉ cần đúng số tiền điều chỉnh và cân.
 * Không lệch đồng nào thì KHÔNG có bút toán (trả về mảng rỗng) — bút toán 0 đồng là nhiễu sổ.
 */
export function buildAdjustmentLines(lines: VarianceLine[]): StockLedgerLine[] {
  let shortage = new Prisma.Decimal(0)
  let surplus = new Prisma.Decimal(0)

  for (const line of lines) {
    if (line.value.isZero()) continue
    if (line.value.isNegative()) shortage = shortage.plus(line.value.abs())
    else surplus = surplus.plus(line.value)
  }

  const result: StockLedgerLine[] = []
  if (shortage.greaterThan(0)) {
    // thiếu hàng: chi phí hao hụt tăng, tồn kho giảm
    result.push({ accountCode: 'INVENTORY_SHRINKAGE', direction: 'DEBIT', amount: shortage.toDecimalPlaces(2) })
    result.push({ accountCode: 'INVENTORY', direction: 'CREDIT', amount: shortage.toDecimalPlaces(2) })
  }
  if (surplus.greaterThan(0)) {
    // đếm ra nhiều hơn sổ: tồn kho tăng, giảm chi phí hao hụt
    result.push({ accountCode: 'INVENTORY', direction: 'DEBIT', amount: surplus.toDecimalPlaces(2) })
    result.push({ accountCode: 'INVENTORY_SHRINKAGE', direction: 'CREDIT', amount: surplus.toDecimalPlaces(2) })
  }
  return result
}

/** Giá trị một lần ghi hao hụt: số lượng × giá vốn tại lúc ghi, 2 chữ số thập phân */
export function wasteValue(quantity: number, unitCost: Prisma.Decimal.Value): Prisma.Decimal {
  return new Prisma.Decimal(roundQty(quantity))
    .times(new Prisma.Decimal(unitCost ?? 0))
    .toDecimalPlaces(2)
}

/** Bút toán cho một lần ghi hao hụt ngoài phiên: luôn là thiếu hàng */
export function buildWasteLines(quantity: number, unitCost: Prisma.Decimal.Value): StockLedgerLine[] {
  const value = wasteValue(quantity, unitCost)
  if (value.isZero() || value.isNegative()) return []
  return [
    { accountCode: 'INVENTORY_SHRINKAGE', direction: 'DEBIT', amount: value },
    { accountCode: 'INVENTORY', direction: 'CREDIT', amount: value },
  ]
}
