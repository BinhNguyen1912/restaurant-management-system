import { Module } from '@nestjs/common'

import { StocktakeController } from '@/routes/stocktake/stocktake.controller'
import { StocktakeRepo } from '@/routes/stocktake/stocktake.repo'
import { StocktakeService } from '@/routes/stocktake/stocktake.service'

@Module({
  controllers: [StocktakeController],
  providers: [StocktakeService, StocktakeRepo],
})
export class StocktakeModule {}
