import { Prisma } from '@prisma/client'

/**
 * Bút toán nhập kho — phần còn thiếu của sổ cái.
 *
 * Hiện trạng trước khi sửa: nhập hàng (nhập lẻ và nhận theo đơn mua) chỉ tăng `Ingredient.stock` và
 * tạo `StockReceipt`; KHÔNG có bút toán nào. Trong khi đó bán hàng ghi giá vốn `Nợ COGS / Có
 * INVENTORY`. Nghĩa là tài khoản `INVENTORY` chỉ có vế Có và âm dần: nhập 100 triệu hàng mà sổ kho
 * ghi âm 100 triệu, và bảng cân đối không bao giờ khớp với tiền thật đã trả cho nhà cung cấp.
 *
 * Hạch toán đúng cho một lần nhập:
 *
 *   Nợ INVENTORY                (giá trị hàng về kho)
 *   Có SUPPLIER_PAYABLE         (công nợ phải trả nhà cung cấp)
 *
 * Trả tiền cho nhà cung cấp là nghiệp vụ RIÊNG (Nợ SUPPLIER_PAYABLE / Có CASH|BANK), giống cách cọc
 * khách được tất toán bằng một bước riêng — ở đây chỉ ghi nhận hàng đã về và phát sinh công nợ.
 *
 * Chưa làm bước trả tiền vì chưa có luồng thanh toán nhà cung cấp; nhưng công nợ phải hiện ra thay
 * vì biến mất, để người làm sổ còn đối chiếu được với hoá đơn.
 */

export type StockReceiptLedgerLine = {
  accountCode: 'INVENTORY' | 'SUPPLIER_PAYABLE'
  direction: 'DEBIT' | 'CREDIT'
  amount: Prisma.Decimal
}

/**
 * Giá trị lô hàng nhập = số lượng × đơn giá, quy về ĐỒNG NGUYÊN.
 *
 * Sổ cái chỉ nhận đồng nguyên (`CHECK (amount = round(amount))`) và đơn giá nhập là `Decimal(14,2)`
 * nên phép nhân gần như luôn có phần lẻ. Tròn nửa đồng lên, cùng quy tắc `round()` của Postgres.
 */
export function receiptValue(quantity: number, unitCost: Prisma.Decimal.Value): Prisma.Decimal {
  return new Prisma.Decimal(quantity)
    .times(new Prisma.Decimal(unitCost ?? 0))
    .toDecimalPlaces(0, Prisma.Decimal.ROUND_HALF_UP)
}

/**
 * Dựng bút toán cho một lần nhập hàng.
 *
 * Trả mảng rỗng khi giá trị bằng 0: nguyên liệu chưa khai giá thì KHÔNG bịa ra một công nợ 0 đồng,
 * và DB cũng cấm dòng tiền ≤ 0.
 */
export function buildStockReceiptLines(
  quantity: number,
  unitCost: Prisma.Decimal.Value,
): StockReceiptLedgerLine[] {
  const value = receiptValue(quantity, unitCost)
  if (!value.greaterThan(0)) return []
  return [
    { accountCode: 'INVENTORY', direction: 'DEBIT', amount: value },
    { accountCode: 'SUPPLIER_PAYABLE', direction: 'CREDIT', amount: value },
  ]
}
