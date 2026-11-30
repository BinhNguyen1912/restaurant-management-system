import { z } from 'zod'

/**
 * Kiểm kê kho & hao hụt (ticket #06, F3).
 *
 * Dùng chung một danh sách lý do ĐÓNG cho cả dòng lệch trong phiên và lần ghi hao hụt ngoài phiên:
 * báo cáo phải cộng được hai nguồn lại, nên lý do không được là chuỗi tự do.
 */
export const StockVarianceReasonSchema = z.enum(['LOST', 'DAMAGED', 'BROKEN', 'WRONG_ENTRY'])

export const OpenStocktakeSchema = z.object({
  /** ADMIN không gắn chi nhánh thì phải nói rõ đang kiểm kê kho nào */
  branchId: z.coerce.number().int().positive().optional(),
  note: z.string().trim().max(500).optional(),
  /** chỉ đếm một phần danh mục (mặc định: toàn bộ nguyên liệu đang dùng) */
  ingredientIds: z.array(z.coerce.number().int().positive()).max(2000).optional(),
})

export const StocktakeParamSchema = z.object({
  id: z.coerce.number().int().positive(),
})

export const RecordCountsSchema = z.object({
  lines: z
    .array(
      z.object({
        ingredientId: z.coerce.number().int().positive(),
        /** số đếm thật trên kệ; 0 là hợp lệ (đã hết hàng) */
        countedQty: z.coerce.number().min(0).max(1_000_000),
        reason: StockVarianceReasonSchema.optional(),
        note: z.string().trim().max(500).optional(),
      }),
    )
    .min(1)
    .max(2000),
})

export const CloseStocktakeSchema = z.object({
  note: z.string().trim().max(500).optional(),
})

export const ListStocktakeQuerySchema = z.object({
  branchId: z.coerce.number().int().positive().optional(),
  status: z.enum(['OPEN', 'CLOSED', 'CANCELLED']).optional(),
  page: z.coerce.number().int().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
})

export const RecordWasteSchema = z.object({
  branchId: z.coerce.number().int().positive().optional(),
  ingredientId: z.coerce.number().int().positive(),
  quantity: z.coerce.number().positive().max(1_000_000),
  reason: StockVarianceReasonSchema,
  note: z.string().trim().max(500).optional(),
  occurredAt: z.coerce.date().optional(),
})

export const ListWasteQuerySchema = z.object({
  branchId: z.coerce.number().int().positive().optional(),
  ingredientId: z.coerce.number().int().positive().optional(),
  /** `YYYY-MM-DD` hoặc ISO; ngày trần được hiểu là TRỌN ngày (xem `parseDateRange`) */
  fromDate: z.string().min(8),
  toDate: z.string().min(8),
  page: z.coerce.number().int().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
})

export const WasteReportQuerySchema = z.object({
  branchId: z.coerce.number().int().positive().optional(),
  ingredientId: z.coerce.number().int().positive().optional(),
  fromDate: z.string().min(8),
  toDate: z.string().min(8),
})

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/

/**
 * Khoảng thời gian của báo cáo.
 *
 * Ngày trần (`2026-11-30`) được hiểu là **trọn ngày** theo giờ máy: `from = 00:00:00.000`,
 * `to = 23:59:59.999`. Đây là bài học từ màn hình danh sách đơn: gửi `toDate=2026-11-30` rồi so
 * `<=` với mốc nửa đêm làm mọi đơn trong ngày biến mất khỏi báo cáo.
 */
export function parseDateRange(fromDate: string, toDate: string): { start: Date; end: Date } {
  const start = DATE_ONLY.test(fromDate) ? new Date(`${fromDate}T00:00:00.000`) : new Date(fromDate)
  const end = DATE_ONLY.test(toDate) ? new Date(`${toDate}T23:59:59.999`) : new Date(toDate)
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || start.getTime() > end.getTime()) {
    throw new Error('Error.DateRangeInvalid')
  }
  return { start, end }
}

export type OpenStocktakeType = z.infer<typeof OpenStocktakeSchema>
export type RecordCountsType = z.infer<typeof RecordCountsSchema>
export type CloseStocktakeType = z.infer<typeof CloseStocktakeSchema>
export type ListStocktakeQueryType = z.infer<typeof ListStocktakeQuerySchema>
export type RecordWasteType = z.infer<typeof RecordWasteSchema>
export type ListWasteQueryType = z.infer<typeof ListWasteQuerySchema>
export type WasteReportQueryType = z.infer<typeof WasteReportQuerySchema>
