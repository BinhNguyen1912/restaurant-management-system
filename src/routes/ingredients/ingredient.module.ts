import { IngredientController } from '@/routes/ingredients/ingredient.controller'
import { IngredientRepo } from '@/routes/ingredients/ingredient.repo'
import { IngredientService } from '@/routes/ingredients/ingredient.service'
import { SupplierModule } from '@/routes/supplier/supplier.module'
import { Module } from '@nestjs/common'

@Module({
  imports: [SupplierModule],
  controllers: [IngredientController],
  providers: [IngredientService, IngredientRepo],
})
export class IngredientModule {}
