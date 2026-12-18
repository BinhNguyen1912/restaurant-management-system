import { createZodDto } from 'nestjs-zod'
import {
  InvoiceListQuerySchema,
  InvoiceOrderParamSchema,
  InvoicePageResSchema,
  InvoiceParamSchema,
  InvoiceSchema,
  IssueInvoiceSchema,
} from '@/routes/invoice/invoice.model'

export class IssueInvoiceDTO extends createZodDto(IssueInvoiceSchema) {}
export class InvoiceParamDTO extends createZodDto(InvoiceParamSchema) {}
export class InvoiceOrderParamDTO extends createZodDto(InvoiceOrderParamSchema) {}
export class InvoiceResDTO extends createZodDto(InvoiceSchema) {}
export class InvoiceListQueryDTO extends createZodDto(InvoiceListQuerySchema) {}
export class InvoicePageResDTO extends createZodDto(InvoicePageResSchema) {}
