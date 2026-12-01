import { createZodDto } from 'nestjs-zod'

import {
  CreateSupplierSchema,
  GetSupplierResSchema,
  GetSuppliersResSchema,
  SupplierParamSchema,
  SupplierQuerySchema,
  UpdateSupplierSchema,
} from '@/routes/supplier/supplier.model'

export class SupplierQueryDTO extends createZodDto(SupplierQuerySchema) {}
export class CreateSupplierDTO extends createZodDto(CreateSupplierSchema) {}
export class UpdateSupplierDTO extends createZodDto(UpdateSupplierSchema) {}
export class SupplierParamDTO extends createZodDto(SupplierParamSchema) {}
export class GetSuppliersResDTO extends createZodDto(GetSuppliersResSchema) {}
export class GetSupplierResDTO extends createZodDto(GetSupplierResSchema) {}
