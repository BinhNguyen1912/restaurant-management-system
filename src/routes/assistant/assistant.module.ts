import { Module } from '@nestjs/common'
import { ReportsModule } from '@/routes/reports/reports.module'
import { AssistantController } from './assistant.controller'
import { AssistantService } from './assistant.service'
import { AssistantPolicyService } from './assistant-policy.service'
import { AssistantBudgetService } from './assistant-budget.service'
import { GeminiProvider } from './gemini.provider'
import { AssistantCashRepo } from './assistant-cash.repo'
import { MistralProvider } from './mistral.provider'
import { AssistantProviderService } from './assistant-provider.service'

@Module({
  imports: [ReportsModule],
  controllers: [AssistantController],
  providers: [
    AssistantService,
    AssistantPolicyService,
    AssistantBudgetService,
    AssistantProviderService,
    GeminiProvider,
    MistralProvider,
    AssistantCashRepo,
  ],
})
export class AssistantModule {}
