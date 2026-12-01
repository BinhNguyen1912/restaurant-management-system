import { RecipeController } from '@/routes/recipe/recipe.controller'
import { RecipeRepo } from '@/routes/recipe/recipe.repo'
import { RecipeService } from '@/routes/recipe/recipe.service'
import { Module } from '@nestjs/common'
import { SharedSkuRecipeIngredientRepo } from '@/shared/shared-repository/shared-skuRecipeIngredient.repo'

/**
 * KHÔNG khai lại `RedisService` ở đây: `SharedModule` là `@Global()` và đã export nó, khai lại tạo
 * **instance thứ hai** với một connection Redis riêng — log mất/nối lại Redis hiện hai lần, và hai
 * client cùng giữ kết nối là chuyện không ai cần.
 */
@Module({
  controllers: [RecipeController],
  providers: [RecipeService, RecipeRepo, SharedSkuRecipeIngredientRepo],
})
export class RecipeModule {}
