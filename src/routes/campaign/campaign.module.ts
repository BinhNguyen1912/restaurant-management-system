import { Module } from '@nestjs/common'

import { CampaignController } from '@/routes/campaign/campaign.controller'
import { CampaignRepo } from '@/routes/campaign/campaign.repo'
import { CampaignService } from '@/routes/campaign/campaign.service'

@Module({
  controllers: [CampaignController],
  providers: [CampaignService, CampaignRepo],
})
export class CampaignModule {}
