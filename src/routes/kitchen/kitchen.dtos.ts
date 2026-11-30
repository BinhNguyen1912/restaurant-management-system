import { createZodDto } from 'nestjs-zod'

import {
  KitchenItemParamSchema,
  KitchenOrderParamSchema,
  KitchenQuerySchema,
  KitchenSnapshotResSchema,
  SendToKitchenResSchema,
  SendToKitchenSchema,
  UpdateKitchenItemStatusResSchema,
  UpdateKitchenItemStatusSchema,
} from '@/routes/kitchen/kitchen.model'

export class KitchenQueryDTO extends createZodDto(KitchenQuerySchema) {}
export class KitchenItemParamDTO extends createZodDto(KitchenItemParamSchema) {}
export class KitchenOrderParamDTO extends createZodDto(KitchenOrderParamSchema) {}
export class UpdateKitchenItemStatusDTO extends createZodDto(UpdateKitchenItemStatusSchema) {}
export class SendToKitchenDTO extends createZodDto(SendToKitchenSchema) {}
export class KitchenSnapshotResDTO extends createZodDto(KitchenSnapshotResSchema) {}
export class SendToKitchenResDTO extends createZodDto(SendToKitchenResSchema) {}
export class UpdateKitchenItemStatusResDTO extends createZodDto(UpdateKitchenItemStatusResSchema) {}
