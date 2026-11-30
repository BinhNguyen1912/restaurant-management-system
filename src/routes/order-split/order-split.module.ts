import { Module } from '@nestjs/common'

import { OrderSplitController } from '@/routes/order-split/order-split.controller'
import { OrderSplitRepo } from '@/routes/order-split/order-split.repo'
import { OrderSplitService } from '@/routes/order-split/order-split.service'

@Module({
  controllers: [OrderSplitController],
  providers: [OrderSplitService, OrderSplitRepo],
})
export class OrderSplitModule {}
