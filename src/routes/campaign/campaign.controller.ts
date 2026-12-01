import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common'
import { ZodSerializerDto } from 'nestjs-zod'

import { ActiveUser } from '@/shared/decorators/active-user.decorator'
import { LogAccess } from '@/shared/decorators/access-log.decorator'
import { AccessTokenPayload } from '@/shared/types/jwt.types'
import { CampaignService } from '@/routes/campaign/campaign.service'
import {
  CampaignListQueryDTO,
  CampaignListResDTO,
  CampaignParamDTO,
  CampaignRecipientListQueryDTO,
  CampaignRecipientListResDTO,
  CampaignResDTO,
  CampaignSegmentsResDTO,
  CreateCampaignDTO,
  SegmentPreviewQueryDTO,
  SegmentPreviewResDTO,
} from '@/routes/campaign/campaign.dtos'

/**
 * Chiến dịch quảng cáo (F6) — chỉ ADMIN (khai ở `create-permissions.ts`).
 *
 * Vì sao không phải STAFF: gửi tin quảng cáo là dùng dữ liệu cá nhân cho một mục đích khác với việc
 * phục vụ khách, và không rút lại được. Quyền ghi ở đây là quyền quyết định, không phải quyền vận hành.
 *
 * Hai route đọc PII (`/preview` không tính — chỉ trả số) đều phải khai `@LogAccess`:
 *  - `/recipients` trả tên + SĐT của cả danh sách ⇒ nhật ký truy cập phải biết ai đã lấy.
 *  - `/preview` chỉ trả số người, không có danh tính, nên không đánh dấu.
 */
@Controller('campaigns')
export class CampaignController {
  constructor(private readonly campaignService: CampaignService) {}

  /** Khai TRƯỚC `:id` để route động không nuốt mất. */
  @Get('segments')
  @ZodSerializerDto(CampaignSegmentsResDTO)
  segments() {
    return this.campaignService.segments()
  }

  @Get('preview')
  @ZodSerializerDto(SegmentPreviewResDTO)
  async preview(@Query() query: SegmentPreviewQueryDTO) {
    return await this.campaignService.preview(query)
  }

  @Get()
  @ZodSerializerDto(CampaignListResDTO)
  async list(@Query() query: CampaignListQueryDTO) {
    return await this.campaignService.list(query)
  }

  @Get(':id')
  @ZodSerializerDto(CampaignResDTO)
  async detail(@Param() param: CampaignParamDTO) {
    return await this.campaignService.detail(param.id)
  }

  @Get(':id/recipients')
  @LogAccess({ route: 'GET /campaigns/:id/recipients' })
  @ZodSerializerDto(CampaignRecipientListResDTO)
  async recipients(@Param() param: CampaignParamDTO, @Query() query: CampaignRecipientListQueryDTO) {
    return await this.campaignService.recipients(param.id, query)
  }

  @Post()
  @ZodSerializerDto(CampaignResDTO)
  async send(@Body() body: CreateCampaignDTO, @ActiveUser() user: AccessTokenPayload) {
    return await this.campaignService.send(body, user)
  }
}
