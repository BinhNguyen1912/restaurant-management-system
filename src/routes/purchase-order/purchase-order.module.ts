import { Module } from '@nestjs/common'

import { PurchaseOrderController } from '@/routes/purchase-order/purchase-order.controller'
import { PurchaseOrderRepo } from '@/routes/purchase-order/purchase-order.repo'
import { PurchaseOrderService } from '@/routes/purchase-order/purchase-order.service'

@Module({
  controllers: [PurchaseOrderController],
  providers: [PurchaseOrderService, PurchaseOrderRepo],
})
export class PurchaseOrderModule {}
