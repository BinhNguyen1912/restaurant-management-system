import { createZodDto } from 'nestjs-zod'
import { IssueInvoiceSchema, InvoiceOrderParamSchema, InvoiceParamSchema, InvoiceSchema } from '@/routes/invoice/invoice.model'

export class IssueInvoiceDTO extends createZodDto(IssueInvoiceSchema) {}
export class InvoiceParamDTO extends createZodDto(InvoiceParamSchema) {}
export class InvoiceOrderParamDTO extends createZodDto(InvoiceOrderParamSchema) {}
export class InvoiceResDTO extends createZodDto(InvoiceSchema) {}
