import { moneyOutputSchema } from '@/shared/models/shared-money.model'
import z from 'zod'

/**
 * Phiếu tính tiền cho khách.
 *
 * Đây là **phiếu in nội bộ**, KHÔNG phải hoá đơn điện tử có mã của cơ quan thuế: hoá đơn điện tử
 * do nhà cung cấp dịch vụ hoá đơn phát hành theo NĐ 254/2026/NĐ-CP + TT 91/2026/TT-BTC. Phiếu
 * này không thay thế nghĩa vụ xuất hoá đơn, nó chỉ là chứng từ để khách xem/lưu/in lại.
 */

/** SĐT trên phiếu là tuỳ chọn — khách vãng lai không có số vẫn phải in được phiếu */
const phoneOptional = z
  .string()
  .trim()
  .max(32)
  .optional()
  .transform((value) => (value ? value : undefined))

export const IssueInvoiceSchema = z.object({
  /** đơn đã thu tiền mới được cấp phiếu */
  orderId: z.coerce.number().int().positive(),
  customerName: z.string().trim().min(1, 'Tên khách không được để trống').max(255),
  customerPhone: phoneOptional,
  /** ghi chú in dưới phiếu (ví dụ: "khách thanh toán chuyển khoản") */
  note: z.string().trim().max(255).optional(),
})

export const InvoiceParamSchema = z.object({ id: z.coerce.number().int().positive() })

export const InvoiceOrderParamSchema = z.object({ orderId: z.coerce.number().int().positive() })

/** Đầu phiếu: chụp lại tại thời điểm cấp, không đọc lại từ bảng Branch khi in */
export const InvoiceBranchSnapshotSchema = z.object({
  name: z.string(),
  address: z.string(),
  logo: z.string().nullable(),
  phone: z.string().nullable(),
  taxCode: z.string().nullable(),
  /** giá menu đã gồm VAT chưa — quyết định phiếu ghi "VAT đã bao gồm" hay "VAT cộng thêm" */
  pricesIncludeTax: z.boolean(),
})

export const InvoiceLineSnapshotSchema = z.object({
  productName: z.string(),
  skuValue: z.string(),
  quantity: z.number(),
  unitPrice: moneyOutputSchema,
  amount: moneyOutputSchema,
  /** VAT (%) của dòng tại lúc in — `null` = dòng cũ, dùng mức của phiếu (`taxRate`) */
  taxRate: moneyOutputSchema.nullable().optional(),
})

/**
 * Thuế tách theo TỪNG MỨC: đơn gọi bia (10%) và cơm (8%) phải in được hai dòng VAT, vì đó là thứ
 * cơ quan thuế đối chiếu. Bất biến: Σ `tax` = `taxTotal` của phiếu.
 */
export const InvoiceTaxLineSchema = z.object({
  rate: moneyOutputSchema,
  base: moneyOutputSchema,
  tax: moneyOutputSchema,
})

export const InvoiceSchema = z.object({
  id: z.number(),
  branchId: z.number(),
  orderId: z.number(),
  code: z.string(),
  customerName: z.string(),
  customerPhone: z.string().nullable(),
  subtotal: moneyOutputSchema,
  discountTotal: moneyOutputSchema,
  serviceChargeAmount: moneyOutputSchema,
  taxRate: moneyOutputSchema,
  taxTotal: moneyOutputSchema,
  tipAmount: moneyOutputSchema,
  grandTotal: moneyOutputSchema,
  currency: z.string(),
  branchSnapshot: InvoiceBranchSnapshotSchema,
  itemsSnapshot: z.array(InvoiceLineSnapshotSchema),
  /** bảng VAT theo mức — phiếu cũ (chưa có) trả `[]`, FE quay về hiện một mức */
  taxLines: z.array(InvoiceTaxLineSchema).default([]),
  note: z.string().nullable(),
  issuedAt: z.date(),
  issuedById: z.number().nullable(),
})

/**
 * Danh sách phiếu tính tiền (bản rút gọn).
 *
 * `InvoiceSchema` mang theo `itemsSnapshot` và `taxLines` — hai khối JSON lớn chỉ cần khi IN một
 * phiếu. Trả chúng cho cả trang danh sách 20 dòng là tự làm chậm query mà không ai dùng tới, nên
 * bản danh sách chỉ giữ các cột để đọc và đối chiếu.
 */
export const InvoiceListItemSchema = z.object({
  id: z.number(),
  branchId: z.number(),
  orderId: z.number(),
  code: z.string(),
  customerName: z.string(),
  customerPhone: z.string().nullable(),
  subtotal: moneyOutputSchema,
  discountTotal: moneyOutputSchema,
  serviceChargeAmount: moneyOutputSchema,
  taxTotal: moneyOutputSchema,
  tipAmount: moneyOutputSchema,
  grandTotal: moneyOutputSchema,
  currency: z.string(),
  note: z.string().nullable(),
  issuedAt: z.date(),
  issuedById: z.number().nullable(),
})

export const InvoiceListQuerySchema = z.object({
  page: z.coerce.number().int().positive().default(1),
  limit: z.coerce.number().int().positive().max(100).default(20),
  /** lọc theo ngày cấp phiếu (yyyy-mm-dd) */
  fromDate: z.string().trim().optional(),
  toDate: z.string().trim().optional(),
  /** tìm theo số phiếu, tên khách, SĐT, hoặc mã đơn */
  search: z.string().trim().optional(),
  branchId: z.coerce.number().int().positive().optional(),
})

export const InvoiceListResSchema = z.object({ data: z.array(InvoiceSchema) })

export const InvoicePageResSchema = z.object({
  data: z.array(InvoiceListItemSchema),
  totalItems: z.number(),
  totalPages: z.number(),
  page: z.number(),
  limit: z.number(),
  /** tổng tiền của TOÀN BỘ kết quả lọc, không chỉ trang hiện tại */
  totals: z.object({
    grandTotal: moneyOutputSchema,
    taxTotal: moneyOutputSchema,
  }),
})

export type InvoiceListQueryType = z.infer<typeof InvoiceListQuerySchema>

export type IssueInvoiceType = z.infer<typeof IssueInvoiceSchema>
export type InvoiceType = z.infer<typeof InvoiceSchema>
export type InvoiceBranchSnapshotType = z.infer<typeof InvoiceBranchSnapshotSchema>
export type InvoiceLineSnapshotType = z.infer<typeof InvoiceLineSnapshotSchema>
export type InvoiceTaxLineType = z.infer<typeof InvoiceTaxLineSchema>
