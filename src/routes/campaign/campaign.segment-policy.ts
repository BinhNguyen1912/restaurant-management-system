import { Prisma } from '@prisma/client'
import { ConsentRow, currentConsents } from '@/routes/customer/customer.consent-policy'

/**
 * Luật của chiến dịch quảng cáo (F6) — TOÀN BỘ luật nằm ở đây, không rải trong repo/service.
 *
 * Hai câu hỏi mà vé này phải trả lời được, và cả hai đều là "fail closed":
 *
 *  1. **Ai thuộc phân khúc?** Trả lời bằng số liệu tính lại từ đơn ĐÃ THU TIỀN, không bằng một
 *     danh sách lưu sẵn. Lưu danh sách là mở đường cho hai con số lệch nhau: khách vừa quay lại mà
 *     danh sách cũ vẫn ghi "ngủ đông", và không ai biết nó cũ từ bao giờ.
 *  2. **Ai thực sự được nhận?** Chỉ khách có đồng ý `MARKETING` còn hiệu lực. Câu này KHÔNG được
 *     tự so `granted` ở đây — phải đi qua `currentConsents()` của `customer.consent-policy.ts`,
 *     nếu không thì hai chỗ hiểu "đang đồng ý" theo hai kiểu (rút rồi, hay phiên bản chính sách cũ).
 *
 * Vì sao KHÔNG dùng `SERVICE`: cho số điện thoại để quán gọi về đơn hàng không phải là đồng ý nhận
 * quảng cáo (docs/pii-retention-policy.md §2). Dùng `SERVICE` để gửi tin khuyến mại là biến một
 * thoả thuận hẹp thành một thoả thuận rộng mà khách chưa từng nói.
 */

export const CAMPAIGN_SEGMENTS = ['NEW', 'RETURNING', 'HIGH_SPENDER', 'DORMANT'] as const
export type CampaignSegmentValue = (typeof CAMPAIGN_SEGMENTS)[number]

export type SegmentParams = { days?: number; amount?: number }

/**
 * Ngưỡng mặc định khi người tạo chiến dịch không nhập. Đặt ở đây để API, FE và bản xem trước dùng
 * cùng một con số — ba chỗ tự điền ba ngưỡng khác nhau thì "xem trước 40 người" thành lời nói dối.
 * Chi tiêu cần đạt để tính là "chi tiêu cao": 2.000.000đ.
 */
export const DEFAULT_HIGH_SPENDER_AMOUNT = 2_000_000
/** Số ngày coi là "mới" khi người dùng không nhập. */
export const DEFAULT_NEW_DAYS = 30
/** Số ngày coi là "ngủ đông" khi người dùng không nhập. */
export const DEFAULT_DORMANT_DAYS = 60

/** Phân khúc nào dùng tham số nào + ngưỡng mặc định — nguồn duy nhất cho ô chọn ở FE. */
export const SEGMENT_INFO: { segment: CampaignSegmentValue; param: 'days' | 'amount' | 'none'; defaultValue: number | null }[] = [
  { segment: 'NEW', param: 'days', defaultValue: DEFAULT_NEW_DAYS },
  { segment: 'RETURNING', param: 'none', defaultValue: null },
  { segment: 'HIGH_SPENDER', param: 'amount', defaultValue: DEFAULT_HIGH_SPENDER_AMOUNT },
  { segment: 'DORMANT', param: 'days', defaultValue: DEFAULT_DORMANT_DAYS },
]

/** Số liệu tích luỹ của một khách — tính từ đơn PAID, không lưu ở đâu. */
export type SegmentStats = {
  customerId: number
  orderCount: number
  totalSpend: Prisma.Decimal.Value
  /** đơn PAID đầu tiên */
  firstOrderAt: Date
  /** đơn PAID gần nhất */
  lastOrderAt: Date
}

export function daysToDaysAgo(now: Date, days: number): Date {
  return new Date(now.getTime() - days * 24 * 60 * 60 * 1000)
}

/**
 * Tham số thực tế của một lần tính phân khúc: điền mặc định, và BỎ tham số không dùng tới — nhờ vậy
 * cùng một phân khúc luôn cho cùng một kết quả dù client có gửi thừa tham số.
 */
export function resolveParams(segment: CampaignSegmentValue, params: SegmentParams = {}): SegmentParams {
  switch (segment) {
    case 'NEW':
      return { days: params.days ?? DEFAULT_NEW_DAYS }
    case 'DORMANT':
      return { days: params.days ?? DEFAULT_DORMANT_DAYS }
    case 'HIGH_SPENDER':
      return { amount: params.amount ?? DEFAULT_HIGH_SPENDER_AMOUNT }
    case 'RETURNING':
      return {}
  }
}

/** Khách có thuộc phân khúc không. So sánh bằng `Decimal` cho tiền để không có sai số ở mốc ngưỡng. */
export function matchesSegment(
  stats: SegmentStats,
  segment: CampaignSegmentValue,
  params: SegmentParams,
  now: Date,
): boolean {
  const resolved = resolveParams(segment, params)
  switch (segment) {
    case 'NEW': {
      const since = daysToDaysAgo(now, resolved.days ?? DEFAULT_NEW_DAYS)
      return stats.firstOrderAt.getTime() >= since.getTime()
    }
    case 'RETURNING':
      return stats.orderCount >= 2
    case 'HIGH_SPENDER': {
      const threshold = new Prisma.Decimal(resolved.amount ?? DEFAULT_HIGH_SPENDER_AMOUNT)
      return new Prisma.Decimal(stats.totalSpend).greaterThanOrEqualTo(threshold)
    }
    case 'DORMANT': {
      const until = daysToDaysAgo(now, resolved.days ?? DEFAULT_DORMANT_DAYS)
      return stats.lastOrderAt.getTime() <= until.getTime()
    }
  }
}

/**
 * Kết luận về quyền nhận tin của MỘT khách, dựa trên các dòng `ConsentLog` của chính khách đó.
 *
 * `ALLOWED` là kết luận DUY NHẤT cho phép đưa khách vào danh sách nhận. Ba lý do còn lại được tách
 * riêng vì cách xử lý khác nhau: `REVOKED` là khách đã nói không (đừng hỏi lại ngay), `STALE` là
 * khách đã đồng ý nhưng theo bản chính sách cũ (phải hỏi lại), `NEVER_ASKED` là chưa từng hỏi.
 */
export type ConsentVerdict = 'ALLOWED' | 'NEVER_ASKED' | 'REVOKED' | 'STALE'

export function marketingVerdict(rows: ConsentRow[]): ConsentVerdict {
  // Đi qua đúng chính sách của hồ sơ khách: "đang đồng ý" = dòng mới nhất, và đồng ý theo phiên
  // bản cũ thì hết hiệu lực. Tự so `rows` ở đây là chỗ thứ hai hiểu luật, sớm muộn cũng lệch.
  const marketing = currentConsents(rows).find((state) => state.purpose === 'MARKETING')
  if (!marketing || marketing.at === null) return 'NEVER_ASKED'
  if (marketing.active) return 'ALLOWED'
  // Đã rút thì rút là xong, kể cả khi lần rút đó ghi theo phiên bản chính sách cũ.
  if (!marketing.granted) return 'REVOKED'
  return 'STALE'
}

/**
 * Tổng hợp một lần tính phân khúc. `matched` = số khách khớp tiêu chí; các số `excluded*` giải thích
 * vì sao phần còn lại không nhận được; `receivable` = số người THỰC SỰ nhận. Bất biến (có test):
 * `matched = excludedAnonymized + excludedNeverAsked + excludedRevoked + excludedStale + receivable`.
 */
export type SegmentResolution = {
  segment: CampaignSegmentValue
  params: SegmentParams
  matched: number
  excludedAnonymized: number
  excludedNeverAsked: number
  excludedRevoked: number
  excludedStale: number
  receivable: number
  /** id khách sẽ nhận — CHỈ dùng để ghi log, không trả ra API danh sách */
  receivableIds: number[]
}
