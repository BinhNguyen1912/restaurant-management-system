import { z } from 'zod'

import { moneyOutputSchema } from '@/shared/models/shared-money.model'
import { CAMPAIGN_SEGMENTS } from '@/routes/campaign/campaign.segment-policy'

/**
 * Hợp đồng API của chiến dịch quảng cáo (F6).
 *
 * Nguyên tắc của vé: con số "xem trước" và con số "đã ghi log" phải là CÙNG một con số. Cách làm
 * là bắt client gửi lại `expectedCount` của lần xem trước khi bấm gửi; gửi mà danh sách đã đổi thì
 * 409 và KHÔNG ghi gì, thay vì lặng lẽ gửi cho một danh sách khác với cái người ta vừa nhìn.
 */

export const CampaignSegmentSchema = z.enum(CAMPAIGN_SEGMENTS)
export const CampaignChannelSchema = z.enum(['SMS', 'ZALO', 'OTHER'])

/**
 * Tham số phải khớp phân khúc: `NEW`/`DORMANT` dùng `days`, `HIGH_SPENDER` dùng `amount`.
 * Gửi thừa tham số là TỪ CHỐI chứ không lặng lẽ bỏ qua — bỏ qua thì người dùng tưởng đã đổi ngưỡng
 * trong khi hệ thống vẫn dùng ngưỡng mặc định.
 */
const refineSegmentParams = (
  value: { segment: (typeof CAMPAIGN_SEGMENTS)[number]; days?: number; amount?: number },
  ctx: z.RefinementCtx,
) => {
  const usesDays = value.segment === 'NEW' || value.segment === 'DORMANT'
  if (usesDays && value.amount !== undefined) {
    ctx.addIssue({ code: 'custom', path: ['amount'], message: 'Error.SegmentParamNotApplicable' })
  }
  if (!usesDays && value.days !== undefined) {
    ctx.addIssue({ code: 'custom', path: ['days'], message: 'Error.SegmentParamNotApplicable' })
  }
}

const segmentFields = {
  segment: CampaignSegmentSchema,
  /** chỉ NEW/DORMANT: số ngày nhìn lại */
  days: z.coerce.number().int().min(1).max(3650).optional(),
  /** chỉ HIGH_SPENDER: ngưỡng chi tiêu (đồng) */
  amount: z.coerce.number().int().min(0).max(10_000_000_000).optional(),
}

/** Chọn phân khúc để XEM TRƯỚC (GET /campaigns/preview). */
export const SegmentPreviewQuerySchema = z.object(segmentFields).superRefine(refineSegmentParams)

/** Thông số đã áp mặc định — client hiện đúng con số đã dùng để tính, không tự đoán. */
export const ResolvedSegmentParamsSchema = z.object({
  days: z.number().optional(),
  amount: z.number().optional(),
})

export const SegmentPreviewResSchema = z.object({
  segment: CampaignSegmentSchema,
  params: ResolvedSegmentParamsSchema,
  /** số khách khớp tiêu chí */
  matched: z.number(),
  /** số người THỰC SỰ nhận = số dòng log sẽ ghi */
  receivable: z.number(),
  /** vì sao phần còn lại không nhận — cộng lại phải bằng `matched` (xem policy) */
  excluded: z.object({
    anonymized: z.number(),
    neverAsked: z.number(),
    revoked: z.number(),
    stale: z.number(),
  }),
})

export const CreateCampaignSchema = z
  .object({
    name: z.string().trim().min(1).max(255),
    message: z.string().trim().min(1).max(1000),
    channel: CampaignChannelSchema,
    /** số người nhận của lần xem trước ngay trước khi bấm gửi */
    expectedCount: z.coerce.number().int().min(0).max(1_000_000),
    ...segmentFields,
  })
  .strict()
  .superRefine(refineSegmentParams)

export const CampaignSchema = z.object({
  id: z.number(),
  name: z.string(),
  message: z.string(),
  segment: CampaignSegmentSchema,
  /** tham số đã dùng lúc gửi — đủ để chạy lại truy vấn và xem danh sách còn đúng không */
  segmentDays: z.number().nullable(),
  segmentAmount: moneyOutputSchema.nullable(),
  channel: CampaignChannelSchema,
  /** số người nhận đã xem trước */
  previewCount: z.number(),
  /** số dòng log thực tế = số người nhận thật */
  recipientCount: z.number(),
  sentAt: z.date(),
})

/** Một dòng log — CỐ Ý không có SĐT/tên (xem ghi chú ở model CampaignRecipient). */
export const CampaignRecipientSchema = z.object({
  customerId: z.number(),
  queuedAt: z.date(),
})

/**
 * Danh sách người nhận để người vận hành mang đi gửi qua kênh ngoài. Đây là lần ĐỌC PII, nên route
 * này có `@LogAccess` — nhật ký log thì không chứa PII, nhưng phải trả lời được ai đã lấy danh sách.
 */
export const CampaignRecipientContactSchema = z.object({
  customerId: z.number(),
  name: z.string(),
  phone: z.string(),
  queuedAt: z.date(),
})

export const CampaignListQuerySchema = z.object({
  page: z.coerce.number().int().positive().default(1),
  limit: z.coerce.number().int().positive().max(100).default(20),
})

export const CampaignRecipientListQuerySchema = z.object({
  page: z.coerce.number().int().positive().default(1),
  limit: z.coerce.number().int().positive().max(200).default(50),
})

export const CampaignParamSchema = z.object({ id: z.coerce.number().int().positive() })

export const CampaignListResSchema = z.object({
  message: z.string(),
  data: z.array(CampaignSchema),
  total: z.number(),
  page: z.number(),
  limit: z.number(),
})

export const CampaignResSchema = z.object({
  message: z.string(),
  data: CampaignSchema,
})

export const SegmentPreviewResEnvelopeSchema = z.object({
  message: z.string(),
  data: SegmentPreviewResSchema,
})

export const CampaignRecipientListResSchema = z.object({
  message: z.string(),
  data: z.array(CampaignRecipientContactSchema),
  total: z.number(),
  page: z.number(),
  limit: z.number(),
})

/**
 * Các phân khúc có sẵn + ngưỡng mặc định. FE dựng ô chọn từ đây thay vì tự chép 30/60/2.000.000 —
 * ba chỗ chép ba con số thì "xem trước" sẽ tính bằng một ngưỡng khác với cái người dùng đang nhìn.
 */
export const CampaignSegmentInfoSchema = z.object({
  segment: CampaignSegmentSchema,
  /** tham số phân khúc này dùng */
  param: z.enum(['days', 'amount', 'none']),
  /** ngưỡng áp dụng khi client không nhập */
  defaultValue: z.number().nullable(),
})

export const CampaignSegmentsResSchema = z.object({
  message: z.string(),
  data: z.array(CampaignSegmentInfoSchema),
})

export type CampaignSegmentType = z.infer<typeof CampaignSegmentSchema>
export type CampaignChannelType = z.infer<typeof CampaignChannelSchema>
export type SegmentPreviewQueryType = z.infer<typeof SegmentPreviewQuerySchema>
export type SegmentPreviewType = z.infer<typeof SegmentPreviewResSchema>
export type CreateCampaignType = z.infer<typeof CreateCampaignSchema>
export type CampaignType = z.infer<typeof CampaignSchema>
export type CampaignListQueryType = z.infer<typeof CampaignListQuerySchema>
export type CampaignParamType = z.infer<typeof CampaignParamSchema>
export type CampaignRecipientListQueryType = z.infer<typeof CampaignRecipientListQuerySchema>
export type CampaignRecipientContactType = z.infer<typeof CampaignRecipientContactSchema>
