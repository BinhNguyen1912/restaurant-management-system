import { Prisma } from '@prisma/client'

import { CONSENT_POLICY_VERSION, type ConsentRow } from '@/routes/customer/customer.consent-policy'
import {
  DEFAULT_DORMANT_DAYS,
  DEFAULT_HIGH_SPENDER_AMOUNT,
  DEFAULT_NEW_DAYS,
  SegmentStats,
  marketingVerdict,
  matchesSegment,
  resolveParams,
} from '@/routes/campaign/campaign.segment-policy'

const NOW = new Date('2026-12-08T10:00:00.000Z')
const daysAgo = (days: number) => new Date(NOW.getTime() - days * 24 * 60 * 60 * 1000)

const stats = (overrides: Partial<SegmentStats> = {}): SegmentStats => ({
  customerId: 1,
  orderCount: 1,
  totalSpend: new Prisma.Decimal(100_000),
  firstOrderAt: daysAgo(1),
  lastOrderAt: daysAgo(1),
  ...overrides,
})

const consent = (granted: boolean, createdAt: Date, version = CONSENT_POLICY_VERSION): ConsentRow => ({
  purpose: 'MARKETING',
  granted,
  version,
  createdAt,
})

describe('matchesSegment', () => {
  it('NEW: đơn đầu tiên trong ngưỡng ngày; quá ngưỡng thì không còn là khách mới', () => {
    expect(matchesSegment(stats({ firstOrderAt: daysAgo(5) }), 'NEW', {}, NOW)).toBe(true)
    // đúng mốc: vẫn tính (>= chứ không phải >)
    expect(matchesSegment(stats({ firstOrderAt: daysAgo(DEFAULT_NEW_DAYS) }), 'NEW', {}, NOW)).toBe(true)
    expect(matchesSegment(stats({ firstOrderAt: daysAgo(DEFAULT_NEW_DAYS + 1) }), 'NEW', {}, NOW)).toBe(false)
  })

  it('NEW: khách cũ đã quay lại nhiều lần không rơi vào "khách mới" chỉ vì đơn gần đây', () => {
    // firstOrder 2 năm trước, đơn gần nhất hôm qua ⇒ đây là khách quen, không phải khách mới
    const regular = stats({ firstOrderAt: daysAgo(700), lastOrderAt: daysAgo(1), orderCount: 12 })
    expect(matchesSegment(regular, 'NEW', {}, NOW)).toBe(false)
    expect(matchesSegment(regular, 'RETURNING', {}, NOW)).toBe(true)
  })

  it('RETURNING: từ 2 đơn đã thu tiền trở lên', () => {
    expect(matchesSegment(stats({ orderCount: 1 }), 'RETURNING', {}, NOW)).toBe(false)
    expect(matchesSegment(stats({ orderCount: 2 }), 'RETURNING', {}, NOW)).toBe(true)
  })

  it('HIGH_SPENDER: so bằng Decimal nên đúng ngay tại mốc ngưỡng', () => {
    const atThreshold = new Prisma.Decimal(DEFAULT_HIGH_SPENDER_AMOUNT)
    expect(matchesSegment(stats({ totalSpend: atThreshold }), 'HIGH_SPENDER', {}, NOW)).toBe(true)
    expect(
      matchesSegment(stats({ totalSpend: atThreshold.minus(1) }), 'HIGH_SPENDER', {}, NOW),
    ).toBe(false)
    // truyền float 2.000.000,5 không được làm tròn thành 2.000.000 rồi lọt ngưỡng
    expect(
      matchesSegment(stats({ totalSpend: atThreshold.minus('0.01') }), 'HIGH_SPENDER', {}, NOW),
    ).toBe(false)
  })

  it('DORMANT: đơn cuối cách đây từ ngưỡng ngày trở lên', () => {
    expect(matchesSegment(stats({ lastOrderAt: daysAgo(DEFAULT_DORMANT_DAYS) }), 'DORMANT', {}, NOW)).toBe(true)
    expect(matchesSegment(stats({ lastOrderAt: daysAgo(DEFAULT_DORMANT_DAYS - 1) }), 'DORMANT', {}, NOW)).toBe(false)
  })

  it('tham số người dùng thắng ngưỡng mặc định', () => {
    const row = stats({ firstOrderAt: daysAgo(45) })
    expect(matchesSegment(row, 'NEW', {}, NOW)).toBe(false)
    expect(matchesSegment(row, 'NEW', { days: 60 }, NOW)).toBe(true)
  })
})

describe('resolveParams', () => {
  it('điền ngưỡng mặc định cho phân khúc cần tham số', () => {
    expect(resolveParams('NEW')).toEqual({ days: DEFAULT_NEW_DAYS })
    expect(resolveParams('DORMANT')).toEqual({ days: DEFAULT_DORMANT_DAYS })
    expect(resolveParams('HIGH_SPENDER')).toEqual({ amount: DEFAULT_HIGH_SPENDER_AMOUNT })
  })

  it('BỎ tham số không dùng tới — tham số lạc không được lọt vào lại qua đường khác', () => {
    expect(resolveParams('RETURNING', { days: 10, amount: 5 })).toEqual({})
    expect(resolveParams('NEW', { days: 7, amount: 999 })).toEqual({ days: 7 })
  })
})

describe('marketingVerdict', () => {
  it('chưa từng hỏi khách ⇒ NEVER_ASKED, không phải "đồng ý ngầm"', () => {
    expect(marketingVerdict([])).toBe('NEVER_ASKED')
  })

  it('chỉ có đồng ý SERVICE thì KHÔNG đủ để gửi quảng cáo', () => {
    const rows: ConsentRow[] = [
      { purpose: 'SERVICE', granted: true, version: CONSENT_POLICY_VERSION, createdAt: daysAgo(1) },
    ]
    expect(marketingVerdict(rows)).toBe('NEVER_ASKED')
  })

  it('đồng ý MARKETING còn hiệu lực ⇒ ALLOWED', () => {
    expect(marketingVerdict([consent(true, daysAgo(3))])).toBe('ALLOWED')
  })

  it('khách đã RÚT ⇒ REVOKED, kể cả khi trước đó có đồng ý', () => {
    expect(marketingVerdict([consent(false, daysAgo(1)), consent(true, daysAgo(9))])).toBe('REVOKED')
  })

  it('lần rút ghi theo phiên bản chính sách cũ vẫn là REVOKED (rút là rút)', () => {
    expect(marketingVerdict([consent(false, daysAgo(1), '2025-01')])).toBe('REVOKED')
  })

  it('đồng ý theo phiên bản cũ ⇒ STALE, phải hỏi lại chứ không dùng tiếp', () => {
    expect(marketingVerdict([consent(true, daysAgo(1), '2025-01')])).toBe('STALE')
  })

  it('hỏi lại và đồng ý theo phiên bản hiện hành thì hết STALE', () => {
    expect(
      marketingVerdict([consent(true, daysAgo(1)), consent(true, daysAgo(30), '2025-01')]),
    ).toBe('ALLOWED')
  })
})
