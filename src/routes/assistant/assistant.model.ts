import { createZodDto } from 'nestjs-zod'
import { z } from 'zod'
import { HELP_TOPIC_VALUES } from './assistant-tools'

export const AssistantRequestSchema = z
  .object({
    message: z.string().trim().min(1).max(2000),
    // UI scope only: never accepted from the model. Non-admin scope is resolved from DB.
    branchId: z.number().int().positive().optional(),
  })
  .strict()
export class AssistantRequestDTO extends createZodDto(AssistantRequestSchema) {}
export type AssistantRequest = z.infer<typeof AssistantRequestSchema>

const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((value) => {
    const parsed = new Date(`${value}T00:00:00Z`)
    return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
  }, 'Invalid calendar date')
export const AssistantRangeSchema = z
  .object({ fromDate: day, toDate: day })
  .strict()
  .superRefine((value, ctx) => {
    const days = (Date.parse(value.toDate) - Date.parse(value.fromDate)) / 86400000 + 1
    if (days < 1 || days > 31) ctx.addIssue({ code: 'custom', message: 'Range must be 1..31 days' })
  })
export const AssistantByItemSchema = z
  .object({
    fromDate: day,
    toDate: day,
    sortBy: z.enum(['quantity', 'revenue']),
    limit: z.number().int().min(1).max(10),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (!AssistantRangeSchema.safeParse({ fromDate: value.fromDate, toDate: value.toDate }).success) {
      ctx.addIssue({ code: 'custom', message: 'Range must be 1..31 days' })
    }
  })
/**
 * Chủ đề hướng dẫn hợp lệ. Danh sách lấy từ CHÍNH mảng dùng để sinh enum của tool
 * (`HELP_TOPIC_VALUES` + 'capabilities'), để thêm chủ đề mới chỉ phải sửa một chỗ.
 *
 * Lỗi đã xảy ra: mảng tool được mở lên 13 chủ đề nhưng enum Zod ở đây còn 4 chủ đề cũ, nên
 * "tách hoá đơn ở đâu" (model trả `order_split`) bị Zod từ chối và người dùng nhận
 * `Error.AssistantInvalidToolArguments` — lỗi 502 trông như hệ thống hỏng.
 */
/**
 * Khoản thu/chi tiền mặt trong kỳ. `detail` điều khiển mức chi tiết trả về: người quản lý hỏi
 * "đã chi những gì" cần danh sách, còn hỏi "tổng bao nhiêu" chỉ cần số tổng.
 */
export const AssistantCashMovementsSchema = z
  .object({
    fromDate: day,
    toDate: day,
    detail: z.enum(['totals', 'list']),
    type: z.enum(['ALL', 'IN', 'OUT']),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (!AssistantRangeSchema.safeParse({ fromDate: value.fromDate, toDate: value.toDate }).success) {
      ctx.addIssue({ code: 'custom', message: 'Range must be 1..31 days' })
    }
  })

/** Chi phí theo sổ cái (COGS, hao hụt, chênh lệch quỹ, chi phí khác) — KHÁC tiền mặt trong két. */
export const AssistantExpenseSummarySchema = z
  .object({ fromDate: day, toDate: day })
  .strict()
  .superRefine((value, ctx) => {
    if (!AssistantRangeSchema.safeParse({ fromDate: value.fromDate, toDate: value.toDate }).success) {
      ctx.addIssue({ code: 'custom', message: 'Range must be 1..31 days' })
    }
  })

export const AssistantHelpSchema = z
  .object({
    topic: z.enum([...(HELP_TOPIC_VALUES as unknown as [string, ...string[]]), 'capabilities']),
  })
  .strict()
export const AssistantClarifySchema = z
  .object({
    reason: z.enum([
      'missing_dates',
      'ambiguous_metric',
      'unsupported',
      'missing_scope',
      'no_permission',
      'range_too_wide',
      // Câu chào hỏi / trò chuyện xã giao: KHÔNG phải yêu cầu không hỗ trợ.
      'greeting',
      // Câu hỏi ngoài phạm vi nhưng không phải thao tác ghi (thời tiết, kiến thức chung…).
      'off_topic',
    ]),
  })
  .strict()

/** Tool thật sự model được phép gọi. */
export type AssistantToolName =
  | 'get_revenue_summary'
  | 'get_revenue_by_item'
  | 'get_cash_movements'
  | 'get_expense_summary'
  | 'search_help_docs'
  | 'clarify'

/**
 * Nhãn của một lượt trả lời: một tool đã chạy, hoặc `chat` khi không cấp tool nào và model trả lời
 * bằng chữ. `chat` KHÔNG phải tool — nó chỉ cho client biết câu trả lời không đến từ sổ sách.
 */
export type AssistantAnswerKind = AssistantToolName | 'chat'
export interface AssistantSource {
  id: string
  title: string
  path: string
}
export interface AssistantResult {
  message: 'Success.Assistant'
  answer: string
  tool: AssistantAnswerKind
  data: Record<string, unknown> | null
  sources: AssistantSource[]
  scope: { branchId: number | null; label: string }
  fetchedAt: string
  model: string
  provider: 'gemini' | 'mistral'
  /** Operator-declared budget, not independently verified by the provider API. */
  budgetSource: 'free' | 'vibe' | null
  usage: { inputTokens: number; outputTokens: number }
  privacy: { businessDataSentToModel: false; historyStored: false }
}
