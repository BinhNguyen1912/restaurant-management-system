import {
  OrderQuerySchema,
  OrdersListResSchema,
  OrderDetailSchema,
  OrderIdParamSchema,
  GuestIdParamSchema,
  PayGuestOrdersSchema,
  VoidOrderItemBodySchema,
  VoidOrderItemParamSchema,
  VoidOrderItemResSchema,
  TransferOrderTableBodySchema,
  MergeOrdersBodySchema,
} from '@/routes/orders/orders.model'
import {
  MergeOrdersResSchema,
  TransferOrderTableResSchema,
  UpdateOrderResSchema,
  UpdateOrderSchema,
} from '@/shared/models/shared-order.model'
import { createZodDto } from 'nestjs-zod'

export class ListOrdersDTO extends createZodDto(OrderQuerySchema) {}
export class OrdersListResDTO extends createZodDto(OrdersListResSchema) {}
export class OrderDetailResDTO extends createZodDto(OrderDetailSchema) {}
export class UpdateOrderDTO extends createZodDto(UpdateOrderSchema) {}
export class UpdateOrderResDTO extends createZodDto(UpdateOrderResSchema) {}
export class OrderIdParamDTO extends createZodDto(OrderIdParamSchema) {}
export class GuestIdParamDTO extends createZodDto(GuestIdParamSchema) {}
export class PayGuestOrdersDTO extends createZodDto(PayGuestOrdersSchema) {}
export class VoidOrderItemParamDTO extends createZodDto(VoidOrderItemParamSchema) {}
export class VoidOrderItemBodyDTO extends createZodDto(VoidOrderItemBodySchema) {}
export class VoidOrderItemResDTO extends createZodDto(VoidOrderItemResSchema) {}
export class TransferOrderTableBodyDTO extends createZodDto(TransferOrderTableBodySchema) {}
export class TransferOrderTableResDTO extends createZodDto(TransferOrderTableResSchema) {}
export class MergeOrdersBodyDTO extends createZodDto(MergeOrdersBodySchema) {}
export class MergeOrdersResDTO extends createZodDto(MergeOrdersResSchema) {}
