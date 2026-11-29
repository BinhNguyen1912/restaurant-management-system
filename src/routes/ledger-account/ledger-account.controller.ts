import { Body, Controller, Delete, Get, Param, Post, Put, Query } from '@nestjs/common'
import { ZodSerializerDto } from 'nestjs-zod'
import { ActiveUser } from '@/shared/decorators/active-user.decorator'
import { AccessTokenPayload } from '@/shared/types/jwt.types'
import { LedgerAccountService } from '@/routes/ledger-account/ledger-account.service'
import {
  CreateLedgerAccountDTO,
  GetLedgerAccountsResDTO,
  LedgerAccountParamDTO,
  LedgerAccountQueryDTO,
  UpdateLedgerAccountDTO,
} from '@/routes/ledger-account/ledger-account.dtos'

@Controller('ledger-accounts')
export class LedgerAccountController {
  constructor(private readonly ledgerAccountService: LedgerAccountService) {}

  @Get()
  @ZodSerializerDto(GetLedgerAccountsResDTO)
  async list(@Query() query: LedgerAccountQueryDTO) {
    return await this.ledgerAccountService.list(query)
  }

  @Post()
  async create(@Body() body: CreateLedgerAccountDTO, @ActiveUser() user: AccessTokenPayload) {
    return await this.ledgerAccountService.create(body, { userId: user.userId, roleName: user.roleName })
  }

  @Put(':id')
  async update(
    @Param() params: LedgerAccountParamDTO,
    @Body() body: UpdateLedgerAccountDTO,
    @ActiveUser() user: AccessTokenPayload,
  ) {
    return await this.ledgerAccountService.update(params.id, body, { userId: user.userId, roleName: user.roleName })
  }

  @Delete(':id')
  async delete(@Param() params: LedgerAccountParamDTO, @ActiveUser() user: AccessTokenPayload) {
    return await this.ledgerAccountService.delete(params.id, { userId: user.userId, roleName: user.roleName })
  }
}
