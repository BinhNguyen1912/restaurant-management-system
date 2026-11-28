import { Module } from '@nestjs/common'
import { InvoiceController } from '@/routes/invoice/invoice.controller'
import { InvoiceService } from '@/routes/invoice/invoice.service'
import { InvoiceRepo } from '@/routes/invoice/invoice.repo'

@Module({
  controllers: [InvoiceController],
  providers: [InvoiceService, InvoiceRepo],
})
export class InvoiceModule {}
