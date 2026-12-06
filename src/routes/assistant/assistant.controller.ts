import { Body, Controller, Post } from '@nestjs/common'
import { Throttle } from '@nestjs/throttler'
import { ActiveUser } from '@/shared/decorators/active-user.decorator'
import { AccessTokenPayload } from '@/shared/types/jwt.types'
import { AssistantRequestDTO } from './assistant.model'
import { AssistantService } from './assistant.service'

@Controller('assistant')
export class AssistantController {
  constructor(private readonly assistant: AssistantService) {}

  @Post('messages')
  @Throttle({ default: { limit: 5, ttl: 60000 } })
  async chat(@Body() body: AssistantRequestDTO, @ActiveUser() actor: AccessTokenPayload) {
    return this.assistant.chat(body, actor)
  }
}
