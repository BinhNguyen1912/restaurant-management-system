import { createZodDto } from 'nestjs-zod'

import {
  CreateOrderSplitSchema,
  GuestOpenOrderSplitSchema,
  OrderSplitParamSchema,
  OrderSplitPartParamSchema,
  OrderSplitSchema,
  PaySplitPartSchema,
  SplitPartReceiptSchema,
} from '@/routes/order-split/order-split.model'

export class CreateOrderSplitDTO extends createZodDto(CreateOrderSplitSchema) {}
export class OrderSplitParamDTO extends createZodDto(OrderSplitParamSchema) {}
export class OrderSplitPartParamDTO extends createZodDto(OrderSplitPartParamSchema) {}
export class PaySplitPartDTO extends createZodDto(PaySplitPartSchema) {}
export class OrderSplitResDTO extends createZodDto(OrderSplitSchema) {}
export class GuestOpenOrderSplitResDTO extends createZodDto(GuestOpenOrderSplitSchema) {}
export class SplitPartReceiptResDTO extends createZodDto(SplitPartReceiptSchema) {}
