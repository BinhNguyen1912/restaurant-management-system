import { createZodDto } from 'nestjs-zod'

import {
  CancelPurchaseOrderSchema,
  ClosePurchaseOrderSchema,
  CreatePurchaseOrderSchema,
  GetPurchaseOrderResSchema,
  GetPurchaseOrdersResSchema,
  PurchaseOrderParamSchema,
  PurchaseOrderQuerySchema,
  ReceivePurchaseOrderSchema,
  UpdatePurchaseOrderSchema,
} from '@/routes/purchase-order/purchase-order.model'

export class PurchaseOrderQueryDTO extends createZodDto(PurchaseOrderQuerySchema) {}
export class PurchaseOrderParamDTO extends createZodDto(PurchaseOrderParamSchema) {}
export class CreatePurchaseOrderDTO extends createZodDto(CreatePurchaseOrderSchema) {}
export class UpdatePurchaseOrderDTO extends createZodDto(UpdatePurchaseOrderSchema) {}
export class ReceivePurchaseOrderDTO extends createZodDto(ReceivePurchaseOrderSchema) {}
export class ClosePurchaseOrderDTO extends createZodDto(ClosePurchaseOrderSchema) {}
export class CancelPurchaseOrderDTO extends createZodDto(CancelPurchaseOrderSchema) {}
export class GetPurchaseOrderResDTO extends createZodDto(GetPurchaseOrderResSchema) {}
export class GetPurchaseOrdersResDTO extends createZodDto(GetPurchaseOrdersResSchema) {}
