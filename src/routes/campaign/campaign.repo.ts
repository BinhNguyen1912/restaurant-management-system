import { Injectable } from '@nestjs/common'
import { ConsentPurpose, Prisma } from '@prisma/client'

import { PrismaService } from '@/shared/service/prisma.service'
import { AuditLogService } from '@/shared/service/audit-log.service'
import { OrderStatus } from '@/shared/constants/order.constant'
import { ConsentRow } from '@/routes/customer/customer.consent-policy'
import {
  CampaignSegmentValue,
  SegmentParams,
  SegmentResolution,
  SegmentStats,
  marketingVerdict,
  matchesSegment,
  resolveParams,
} from '@/routes/campaign/campaign.segment-policy'
import { CampaignListQueryType, CreateCampaignType } from '@/routes/campaign/campaign.model'
import { CampaignNotFoundException, SegmentChangedException } from '@/routes/campaign/campaign.error'

/** Client DB: chạy ngoài transaction hay trong transaction của caller đều dùng được. */
type Db = Prisma.TransactionClient | PrismaService

/**
 * Đọc/ghi chiến dịch quảng cáo.
 *
 * Cả hai câu trả lời của vé — "ai thuộc phân khúc" và "ai thực sự nhận" — đều được tính LẠI mỗi
 * lần hỏi. Không có bảng thành viên nào để cũ đi, và bản xem trước với lần gửi dùng CHUNG một hàm
 * (`resolveSegment`), nên hai con số không thể lệch nhau vì hai đường code khác nhau.
 */
@Injectable()
export class CampaignRepo {
  constructor(
    private readonly prismaService: PrismaService,
    private readonly auditLogService: AuditLogService,
  ) {}

  /**
   * Số liệu tích luỹ của mọi khách đã từng trả tiền — MỘT câu groupBy.
   *
   * Chỉ đơn `PAID` mới là chi tiêu: đơn đang mở chưa phải doanh thu, đơn huỷ thì không. Cùng định
   * nghĩa với báo cáo khách hàng (`customer.repo.ts`), nếu hai chỗ định nghĩa khác nhau thì phân
   * khúc "chi tiêu cao" sẽ chọn một tập khác với báo cáo.
   */
  async customerStats(client: Db = this.prismaService): Promise<SegmentStats[]> {
    const rows = await client.order.groupBy({
      by: ['customerId'],
      where: { customerId: { not: null }, status: OrderStatus.PAID, deletedAt: null },
      _count: { _all: true },
      _sum: { grandTotal: true },
      _min: { createdAt: true },
      _max: { createdAt: true },
    })

    return rows.flatMap((row) => {
      const customerId = row.customerId
      const firstOrderAt = row._min.createdAt
      const lastOrderAt = row._max.createdAt
      if (customerId === null || firstOrderAt === null || lastOrderAt === null) return []
      return [
        {
          customerId,
          orderCount: row._count._all,
          totalSpend: row._sum.grandTotal ?? 0,
          firstOrderAt,
          lastOrderAt,
        },
      ]
    })
  }

  /**
   * Ai thực sự được nhận tin cho một phân khúc.
   *
   * Ba lớp lọc, theo đúng thứ tự: (1) khớp tiêu chí phân khúc, (2) còn hồ sơ để liên hệ (chưa ẩn
   * danh hoá, chưa xoá), (3) có đồng ý `MARKETING` còn hiệu lực. Lớp (3) đi qua `marketingVerdict`
   * → `currentConsents()`, không tự so `granted` ở đây.
   */
  async resolveSegment(
    selection: { segment: CampaignSegmentValue } & SegmentParams,
    client: Db = this.prismaService,
    now: Date = new Date(),
  ): Promise<SegmentResolution> {
    const params = resolveParams(selection.segment, selection)
    const stats = await this.customerStats(client)
    const matchedRows = stats.filter((row) => matchesSegment(row, selection.segment, params, now))
    const base = { segment: selection.segment, params, matched: matchedRows.length }
    const empty = {
      ...base,
      excludedAnonymized: 0,
      excludedNeverAsked: 0,
      excludedRevoked: 0,
      excludedStale: 0,
      receivable: 0,
      receivableIds: [] as number[],
    }
    if (matchedRows.length === 0) return empty

    const matchedIds = matchedRows.map((row) => row.customerId)
    const profiles = await client.customer.findMany({
      where: { id: { in: matchedIds } },
      select: { id: true, deletedAt: true, anonymizedAt: true },
    })
    // Hồ sơ đã ẩn danh hoá hoặc đã xoá mềm không còn là người để gửi tin. Hồ sơ bị xoá CỨNG cũng
    // rơi vào đây (không tìm thấy dòng nào) — cùng một lý do, cùng một cách đếm.
    const live = profiles
      .filter((profile) => profile.deletedAt === null && profile.anonymizedAt === null)
      .map((profile) => profile.id)
      .sort((left, right) => left - right)
    const excludedAnonymized = matchedIds.length - live.length
    if (live.length === 0) return { ...empty, matched: matchedRows.length, excludedAnonymized }

    const consentRows = await client.consentLog.findMany({
      // Chỉ đọc đúng mục đích `MARKETING`: `SERVICE` cho số để quán gọi về đơn KHÔNG phải là đồng ý
      // nhận quảng cáo (docs/pii-retention-policy.md §2).
      where: { customerId: { in: live }, purpose: ConsentPurpose.MARKETING },
      select: { customerId: true, purpose: true, version: true, granted: true, createdAt: true },
    })
    const byCustomer = new Map<number, ConsentRow[]>()
    for (const row of consentRows) {
      const list = byCustomer.get(row.customerId)
      if (list) list.push(row)
      else byCustomer.set(row.customerId, [row])
    }

    let excludedNeverAsked = 0
    let excludedRevoked = 0
    let excludedStale = 0
    const receivableIds: number[] = []
    for (const customerId of live) {
      const verdict = marketingVerdict(byCustomer.get(customerId) ?? [])
      if (verdict === 'ALLOWED') {
        receivableIds.push(customerId)
      } else if (verdict === 'NEVER_ASKED') {
        excludedNeverAsked += 1
      } else if (verdict === 'REVOKED') {
        excludedRevoked += 1
      } else {
        excludedStale += 1
      }
    }

    return {
      ...base,
      excludedAnonymized,
      excludedNeverAsked,
      excludedRevoked,
      excludedStale,
      receivable: receivableIds.length,
      receivableIds,
    }
  }

  /**
   * Gửi chiến dịch: tính lại danh sách, đối chiếu với con số đã xem trước, rồi ghi log từng người —
   * tất cả trong MỘT transaction.
   *
   * Vì sao đối chiếu: nếu khách rút đồng ý giữa lúc xem trước và lúc bấm gửi, gửi đi là gửi cho một
   * danh sách khác với cái đã duyệt. 409 + không ghi gì, để người dùng nhìn lại con số mới.
   */
  async send(
    input: CreateCampaignType,
    actor: { actorId: number; actorRole: string },
  ) {
    return this.prismaService.$transaction(async (tx) => {
      const resolution = await this.resolveSegment(input, tx)
      if (resolution.receivable !== input.expectedCount) throw SegmentChangedException

      const campaign = await tx.campaign.create({
        data: {
          name: input.name,
          message: input.message,
          channel: input.channel,
          segment: input.segment,
          // Ghi lại ĐÚNG ngưỡng đã dùng, kể cả ngưỡng mặc định: sau này chạy lại truy vấn mới biết
          // "30 ngày" là do người dùng chọn hay do hệ thống điền hộ.
          segmentDays: resolution.params.days ?? null,
          segmentAmount: resolution.params.amount ?? null,
          previewCount: input.expectedCount,
          recipientCount: resolution.receivable,
        },
      })

      if (resolution.receivableIds.length > 0) {
        await tx.campaignRecipient.createMany({
          data: resolution.receivableIds.map((customerId) => ({ campaignId: campaign.id, customerId })),
        })
      }

      await this.auditLogService.record(
        {
          actorId: actor.actorId,
          actorRole: actor.actorRole,
          action: 'CAMPAIGN_SENT',
          entityType: 'CAMPAIGN',
          entityId: campaign.id,
          after: {
            segment: input.segment,
            days: resolution.params.days ?? null,
            amount: resolution.params.amount ?? null,
            channel: input.channel,
            recipientCount: resolution.receivable,
            // Cố ý KHÔNG ghi danh sách customerId vào nhật ký: nhật ký là chỗ PII không được nhân
            // bản thêm lần nữa, và số người nhận mới là thứ cần giải trình.
          },
        },
        tx,
      )

      return campaign
    })
  }

  async list(query: CampaignListQueryType) {
    const where: Prisma.CampaignWhereInput = {}
    const [rows, total] = await this.prismaService.$transaction([
      this.prismaService.campaign.findMany({
        where,
        orderBy: { sentAt: 'desc' },
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
      this.prismaService.campaign.count({ where }),
    ])
    return { rows, total }
  }

  async detail(id: number) {
    const campaign = await this.prismaService.campaign.findUnique({ where: { id } })
    if (!campaign) throw CampaignNotFoundException
    return campaign
  }

  /**
   * Danh sách người nhận kèm tên/SĐT — thứ người vận hành cần để gửi qua kênh ngoài.
   *
   * Bản thân log (`CampaignRecipient`) không có PII; PII được đọc qua `Customer` ở đây, và route
   * này có `@LogAccess` để nhật ký truy cập trả lời được "ai đã lấy danh sách khách của chiến dịch".
   */
  async recipients(id: number, query: { page: number; limit: number }) {
    await this.detail(id)
    const where: Prisma.CampaignRecipientWhereInput = { campaignId: id }
    const [rows, total] = await this.prismaService.$transaction([
      this.prismaService.campaignRecipient.findMany({
        where,
        orderBy: { customerId: 'asc' },
        skip: (query.page - 1) * query.limit,
        take: query.limit,
        select: {
          customerId: true,
          createdAt: true,
          customer: { select: { name: true, phone: true } },
        },
      }),
      this.prismaService.campaignRecipient.count({ where }),
    ])
    return {
      rows: rows.map((row) => ({
        customerId: row.customerId,
        name: row.customer.name,
        phone: row.customer.phone,
        queuedAt: row.createdAt,
      })),
      total,
    }
  }
}
