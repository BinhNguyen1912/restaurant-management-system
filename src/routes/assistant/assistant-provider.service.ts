import { BadGatewayException, Injectable } from '@nestjs/common'
import { AssistantPlanInput, AssistantProviderName, AssistantTurn } from './assistant-provider'
import { GeminiProvider } from './gemini.provider'
import { MistralProvider } from './mistral.provider'

/** Explicit dispatch only: never fail over to another vendor or billing account. */
@Injectable()
export class AssistantProviderService {
  constructor(
    private readonly gemini: GeminiProvider,
    private readonly mistral: MistralProvider,
  ) {}

  plan(input: AssistantPlanInput & { provider: AssistantProviderName }): Promise<AssistantTurn> {
    if (input.provider === 'mistral') return this.mistral.plan(input)
    if (input.provider === 'gemini') return this.gemini.plan(input)
    throw new BadGatewayException('Error.AssistantModelConfiguration')
  }
}
