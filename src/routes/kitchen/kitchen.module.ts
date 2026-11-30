import { Module } from '@nestjs/common'

import { KitchenController } from '@/routes/kitchen/kitchen.controller'
import { KitchenRepo } from '@/routes/kitchen/kitchen.repo'
import { KitchenService } from '@/routes/kitchen/kitchen.service'

@Module({
  controllers: [KitchenController],
  providers: [KitchenService, KitchenRepo],
})
export class KitchenModule {}
