import { Injectable } from '@nestjs/common'

import { AccessTokenPayload } from '@/shared/types/jwt.types'
import { CampaignRepo } from '@/routes/campaign/campaign.repo'
import { SEGMENT_INFO } from '@/routes/campaign/campaign.segment-policy'
import {
  CampaignListQueryType,
  CampaignRecipientListQueryType,
  CreateCampaignType,
  SegmentPreviewQueryType,
  SegmentPreviewType,
} from '@/routes/campaign/campaign.model'
import { SegmentResolution } from '@/routes/campaign/campaign.segment-policy'

/** Bản xem trước: chỉ SỐ, không danh tính — xem trước không phải là lúc lấy danh sách khách ra. */
const toPreview = (resolution: SegmentResolution): SegmentPreviewType => ({
  segment: resolution.segment,
  params: resolution.params,
  matched: resolution.matched,
  receivable: resolution.receivable,
  excluded: {
    anonymized: resolution.excludedAnonymized,
    neverAsked: resolution.excludedNeverAsked,
    revoked: resolution.excludedRevoked,
    stale: resolution.excludedStale,
  },
})

/**
 * Chiến dịch quảng cáo (F6).
 *
 * Điều đáng nói nhất về module này: nó KHÔNG gửi tin. Hệ thống không có cổng SMS/email/push, nên
 * "gửi" ở đây nghĩa là **chốt danh sách người nhận và ghi log từng người**; danh sách kèm SĐT được
 * lấy ra qua route riêng (có ghi nhật ký truy cập) để người vận hành gửi qua kênh ngoài. Bịa ra
 * trạng thái "đã gửi" khi chưa có gì được gửi là làm hỏng đúng con số mà vé này cần tin được.
 */
@Injectable()
export class CampaignService {
  constructor(private readonly campaignRepo: CampaignRepo) {}

  segments() {
    return { message: 'Các phân khúc khách hàng', data: SEGMENT_INFO }
  }

  async preview(query: SegmentPreviewQueryType) {
    const resolution = await this.campaignRepo.resolveSegment(query)
    return { message: 'Xem trước danh sách người nhận', data: toPreview(resolution) }
  }

  async send(body: CreateCampaignType, user: AccessTokenPayload) {
    const campaign = await this.campaignRepo.send(body, {
      actorId: user.userId,
      actorRole: user.roleName,
    })
    return {
      message: `Đã chốt danh sách ${campaign.recipientCount} người nhận`,
      data: campaign,
    }
  }

  async list(query: CampaignListQueryType) {
    const { rows, total } = await this.campaignRepo.list(query)
    return {
      message: 'Danh sách chiến dịch',
      data: rows,
      total,
      page: query.page,
      limit: query.limit,
    }
  }

  async detail(id: number) {
    const campaign = await this.campaignRepo.detail(id)
    return { message: 'Chi tiết chiến dịch', data: campaign }
  }

  async recipients(id: number, query: CampaignRecipientListQueryType) {
    const { rows, total } = await this.campaignRepo.recipients(id, query)
    return {
      message: 'Danh sách người nhận',
      data: rows,
      total,
      page: query.page,
      limit: query.limit,
    }
  }
}
