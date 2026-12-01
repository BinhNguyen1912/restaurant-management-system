import { createZodDto } from 'nestjs-zod'

import {
  CampaignListQuerySchema,
  CampaignListResSchema,
  CampaignParamSchema,
  CampaignRecipientListQuerySchema,
  CampaignRecipientListResSchema,
  CampaignResSchema,
  CampaignSegmentsResSchema,
  CreateCampaignSchema,
  SegmentPreviewQuerySchema,
  SegmentPreviewResEnvelopeSchema,
} from '@/routes/campaign/campaign.model'

export class CampaignSegmentsResDTO extends createZodDto(CampaignSegmentsResSchema) {}
export class SegmentPreviewQueryDTO extends createZodDto(SegmentPreviewQuerySchema) {}
export class SegmentPreviewResDTO extends createZodDto(SegmentPreviewResEnvelopeSchema) {}
export class CreateCampaignDTO extends createZodDto(CreateCampaignSchema) {}
export class CampaignParamDTO extends createZodDto(CampaignParamSchema) {}
export class CampaignListQueryDTO extends createZodDto(CampaignListQuerySchema) {}
export class CampaignListResDTO extends createZodDto(CampaignListResSchema) {}
export class CampaignResDTO extends createZodDto(CampaignResSchema) {}
export class CampaignRecipientListQueryDTO extends createZodDto(CampaignRecipientListQuerySchema) {}
export class CampaignRecipientListResDTO extends createZodDto(CampaignRecipientListResSchema) {}
