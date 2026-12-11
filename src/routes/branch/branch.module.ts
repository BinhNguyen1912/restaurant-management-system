import { Module } from '@nestjs/common'
import { BranchController } from '@/routes/branch/branch.controller'
import { BranchPublicController } from '@/routes/branch/branch-public.controller'
import { BranchService } from '@/routes/branch/branch.service'
import { BranchRepo } from '@/routes/branch/branch.repo'

@Module({
  controllers: [BranchController, BranchPublicController],
  providers: [BranchService, BranchRepo],
})
export class BranchModule {}
