import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common'

import { ActiveUser } from '@/shared/decorators/active-user.decorator'
import { AccessTokenPayload } from '@/shared/types/jwt.types'
import {
  CloseStocktakeDTO,
  ListStocktakeQueryDTO,
  ListWasteQueryDTO,
  OpenStocktakeDTO,
  RecordCountsDTO,
  RecordWasteDTO,
  StocktakeParamDTO,
  WasteReportQueryDTO,
} from '@/routes/stocktake/stocktake.dtos'
import { StocktakeService } from '@/routes/stocktake/stocktake.service'

/**
 * Kiểm kê kho & hao hụt (ticket #06, F3).
 *
 * Luồng: mở phiên (chụp tồn sổ) → ghi số đếm từng nguyên liệu → chốt (bút toán điều chỉnh + ghi đè
 * tồn bằng số đếm). Hao hụt ngoài phiên đi đường riêng và trừ kho ngay.
 */
@Controller('stocktakes')
export class StocktakeController {
  constructor(private readonly stocktakeService: StocktakeService) {}

  /** Mở phiên kiểm kê: chụp tồn sổ của toàn bộ nguyên liệu đang dùng */
  @Post()
  async open(@Body() body: OpenStocktakeDTO, @ActiveUser() user: AccessTokenPayload) {
    return await this.stocktakeService.open(body, user)
  }

  @Get()
  async list(@Query() query: ListStocktakeQueryDTO, @ActiveUser() user: AccessTokenPayload) {
    return await this.stocktakeService.list(query, user)
  }

  /** Báo cáo tỉ lệ hao hụt theo nguyên liệu và theo kỳ (khai báo TRƯỚC ':id' để không bị bắt nhầm) */
  @Get('reports/waste')
  async wasteReport(@Query() query: WasteReportQueryDTO, @ActiveUser() user: AccessTokenPayload) {
    return await this.stocktakeService.wasteReport(query, user)
  }

  @Get('wastes')
  async listWaste(@Query() query: ListWasteQueryDTO, @ActiveUser() user: AccessTokenPayload) {
    return await this.stocktakeService.listWaste(query, user)
  }

  /** Ghi hao hụt/huỷ nguyên liệu ngoài phiên kiểm kê */
  @Post('wastes')
  async recordWaste(@Body() body: RecordWasteDTO, @ActiveUser() user: AccessTokenPayload) {
    return await this.stocktakeService.recordWaste(body, user)
  }

  @Get(':id')
  async getById(@Param() param: StocktakeParamDTO, @ActiveUser() user: AccessTokenPayload) {
    return await this.stocktakeService.getById(param.id, user)
  }

  /** Ghi số đếm thực tế (gọi nhiều lần được — lần sau ghi đè lần trước) */
  @Patch(':id/counts')
  async recordCounts(
    @Param() param: StocktakeParamDTO,
    @Body() body: RecordCountsDTO,
    @ActiveUser() user: AccessTokenPayload,
  ) {
    return await this.stocktakeService.recordCounts(param.id, body, user)
  }

  /** Chốt phiên: ghi bút toán điều chỉnh rồi ghi đè tồn bằng số đếm */
  @Post(':id/close')
  @HttpCode(200)
  async close(
    @Param() param: StocktakeParamDTO,
    @Body() body: CloseStocktakeDTO,
    @ActiveUser() user: AccessTokenPayload,
  ) {
    return await this.stocktakeService.close(param.id, body, user)
  }

  @Post(':id/cancel')
  @HttpCode(200)
  async cancel(@Param() param: StocktakeParamDTO, @ActiveUser() user: AccessTokenPayload) {
    return await this.stocktakeService.cancel(param.id, user)
  }
}
