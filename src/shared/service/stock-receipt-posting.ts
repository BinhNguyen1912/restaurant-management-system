import { Prisma } from '@prisma/client'
import { buildStockReceiptLines } from '@/shared/service/stock-receipt-ledger'

type Tx = Prisma.TransactionClient

export type StockReceiptInput = {
  ingredientId: number
  quantity: number
  unitCost: number
  supplier?: string
  /** nhà cung cấp trong danh mục; service đã kiểm tra tồn tại + đang hoạt động */
  supplierId?: number
  supplierName?: string
  note?: string
  images?: string[]
  createdById: number
  /** dòng đơn mua sinh ra phiếu này (bỏ trống = nhập lẻ từ màn hình nguyên liệu) */
  purchaseOrderLineId?: number
}

/**
 * Ghi 1 lần nhập hàng và CỘNG DỒN tồn kho trong transaction ĐANG MỞ của người gọi.
 *
 * Tách khỏi `IngredientRepo` vì có hai đường ghi phiếu nhập (ticket #08):
 *
 * - nhập lẻ từ màn hình nguyên liệu (`POST /ingredients/:id/receipts`);
 * - nhận hàng từ đơn mua (`POST /purchase-orders/:id/receipts`) — đường này phải cộng tồn, cộng
 *   `receivedQty` của dòng đơn và đổi trạng thái đơn trong **cùng một transaction**, nếu không thì
 *   một lỗi giữa chừng để lại đơn nói "đã nhận 2" mà kho không có hàng.
 *
 * Giữ MỘT chỗ chứa phép tính giá vốn bình quân: hai bản sao của phép chia này sẽ lệch nhau ngay lần
 * sửa đầu tiên, và lệch ở đây là sai giá vốn hàng bán.
 *
 * Dùng `increment` (không ghi đè) nên không thể "nhập 5 mà mất 10": hai phiếu đồng thời cùng đọc tồn
 * cũ vẫn cộng đúng, `stock` trả về là số sau khi cộng.
 *
 * Trả `null` khi nguyên liệu không tồn tại/đã xoá — người gọi tự ném lỗi theo ngữ cảnh của mình.
 */
export async function applyStockReceipt(
  tx: Tx,
  input: StockReceiptInput,
  /**
   * Sổ cái để ghi bút toán nhập kho (Nợ INVENTORY / Có SUPPLIER_PAYABLE) trong CÙNG transaction.
   *
   * Vì sao phải có: trước đây nhập hàng chỉ tăng tồn kho mà không ghi sổ, trong khi bán hàng ghi
   * giá vốn (Nợ COGS / Có INVENTORY) — nên INVENTORY chỉ có vế Có và âm dần.
   *
   * Truyền vào thay vì tự gọi trong hàm: hàm này thuần DB, còn LedgerPostingService là Nest
   * provider. Không truyền thì bỏ qua bước ghi sổ (dùng cho script/backfill).
   */
  ledgerPosting?: {
    postEntry: (
      entry: {
        branchId: number
        refType: 'ORDER_INVENTORY_RECEIPT'
        refId: number
        idempotencyKey: string
        memo?: string
        lines: { accountCode: string; direction: 'DEBIT' | 'CREDIT'; amount: Prisma.Decimal }[]
      },
      tx: Tx,
    ) => Promise<{ id: number }>
  },
  /** chi nhánh để ghi sổ — bắt buộc khi có ledgerPosting */
  branchId?: number,
) {
  const ingredient = await tx.ingredient.findUnique({
    where: { id: input.ingredientId, deletedAt: null },
    select: { id: true, stock: true, unitCost: true },
  })
  if (!ingredient) return null

  const oldStock = Number(ingredient.stock)
  const oldCost = Number(ingredient.unitCost)
  const newStock = oldStock + input.quantity
  /**
   * Bình quân gia quyền, nhưng `oldCost = 0` nghĩa là **CHƯA KHAI GIÁ**, không phải "hàng miễn phí".
   * Nếu vẫn chia bình quân thì tồn cũ kéo giá vốn xuống sai (4kg giá 0 + 5kg giá 50k -> 27.7k trong
   * khi thực tế vừa mua 50k). Chỉ bình quân khi đã biết giá cũ.
   */
  const hasKnownOldCost = oldStock > 0 && oldCost > 0
  const newUnitCost = hasKnownOldCost
    ? (oldStock * oldCost + input.quantity * input.unitCost) / newStock
    : input.unitCost

  const updated = await tx.ingredient.update({
    where: { id: input.ingredientId },
    data: {
      stock: { increment: input.quantity },
      unitCost: new Prisma.Decimal(Math.round(newUnitCost * 100) / 100),
    },
    select: { id: true, name: true, stock: true, unitCost: true, unitId: true, minStock: true },
  })

  const receipt = await tx.stockReceipt.create({
    data: {
      ingredientId: input.ingredientId,
      quantity: input.quantity,
      unitCost: new Prisma.Decimal(input.unitCost),
      /**
       * Dual-write: chọn nhà cung cấp trong danh mục thì ghi CẢ `supplierId` và tên vào cột chuỗi cũ.
       * Cột chuỗi là thứ báo cáo/đường đọc cũ dùng; để trống thì phiếu mới trông như phiếu chưa có
       * nhà cung cấp ở mọi chỗ chưa biết đọc FK.
       */
      supplier: input.supplierName?.trim() || input.supplier?.trim() || null,
      supplierId: input.supplierId ?? null,
      purchaseOrderLineId: input.purchaseOrderLineId ?? null,
      note: input.note?.trim() || null,
      images: input.images ?? [],
      stockAfter: newStock,
      createdById: input.createdById,
    },
  })

  /*
   * Công nợ nhà cung cấp, trong CÙNG transaction: hàng đã về kho thì phải có công nợ, và ngược lại
   * thì không có phiếu nhập nào tồn tại cả.
   *
   * Idempotent theo `receipt.id`: một phiếu nhập chỉ sinh một bút toán, kể cả khi request bị retry.
   * Giá trị 0 (chưa khai đơn giá) thì bỏ qua — không bịa ra một công nợ 0 đồng.
   */
  if (ledgerPosting && branchId) {
    const lines = buildStockReceiptLines(input.quantity, input.unitCost)
    if (lines.length > 0) {
      await ledgerPosting.postEntry(
        {
          branchId,
          refType: 'ORDER_INVENTORY_RECEIPT',
          refId: receipt.id,
          idempotencyKey: `stock-receipt:${receipt.id}`,
          memo: `Nhập kho ${updated.name} — ${input.quantity} × ${input.unitCost}`,
          lines,
        },
        tx,
      )
    }
  }

  return { receipt, ingredient: updated }
}
