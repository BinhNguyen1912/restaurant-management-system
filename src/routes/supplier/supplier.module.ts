import { Module } from '@nestjs/common'

import { SupplierController } from '@/routes/supplier/supplier.controller'
import { SupplierRepo } from '@/routes/supplier/supplier.repo'
import { SupplierService } from '@/routes/supplier/supplier.service'

@Module({
  controllers: [SupplierController],
  providers: [SupplierService, SupplierRepo],
  /** phiếu nhập cần tra nhà cung cấp để gắn `supplierId` + ghi tên vào cột chuỗi cũ */
  exports: [SupplierRepo],
})
export class SupplierModule {}
