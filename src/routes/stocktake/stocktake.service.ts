import { ForbiddenException, Injectable } from '@nestjs/common'

import { resolveBranchScope } from '@/shared/service/branch.resolver'
import { PrismaService } from '@/shared/service/prisma.service'
import { AccessTokenPayload } from '@/shared/types/jwt.types'
import {
  CloseStocktakeType,
  ListStocktakeQueryType,
  ListWasteQueryType,
  OpenStocktakeType,
  RecordCountsType,
  RecordWasteType,
  WasteReportQueryType,
} from '@/routes/stocktake/stocktake.model'
import { StocktakeRepo } from '@/routes/stocktake/stocktake.repo'

/**
 * Kiểm kê kho & hao hụt. Đường GHI bắt buộc phải biết chi nhánh (bút toán điều chỉnh thuộc về một
 * chi nhánh), đường ĐỌC theo phạm vi của người dùng: STAFF chỉ thấy kho chi nhánh mình, ADMIN thấy
 * tất cả hoặc lọc theo `branchId`.
 */
@Injectable()
export class StocktakeService {
  constructor(
    private readonly stocktakeRepo: StocktakeRepo,
    private readonly prismaService: PrismaService,
  ) {}

  private scopeOf(user: AccessTokenPayload, requested?: number) {
    return resolveBranchScope(this.prismaService, { userId: user.userId, roleName: user.roleName }, requested)
  }

  private async requiredBranch(user: AccessTokenPayload, requested?: number) {
    const branchId = await this.scopeOf(user, requested)
    if (branchId === undefined) throw new ForbiddenException('Error.BranchNotAssigned')
    return branchId
  }

  async open(body: OpenStocktakeType, user: AccessTokenPayload) {
    return await this.stocktakeRepo.open({
      branchId: await this.requiredBranch(user, body.branchId),
      createdById: user.userId,
      body,
    })
  }

  async list(query: ListStocktakeQueryType, user: AccessTokenPayload) {
    return await this.stocktakeRepo.list(await this.scopeOf(user, query.branchId), query)
  }

  async getById(id: number, user: AccessTokenPayload) {
    return await this.stocktakeRepo.findById(id, await this.scopeOf(user))
  }

  async recordCounts(id: number, body: RecordCountsType, user: AccessTokenPayload) {
    return await this.stocktakeRepo.recordCounts(id, body, await this.scopeOf(user))
  }

  async close(id: number, body: CloseStocktakeType, user: AccessTokenPayload) {
    return await this.stocktakeRepo.close(id, body, user.userId, await this.scopeOf(user))
  }

  async cancel(id: number, user: AccessTokenPayload) {
    return await this.stocktakeRepo.cancel(id, await this.scopeOf(user))
  }

  async recordWaste(body: RecordWasteType, user: AccessTokenPayload) {
    return await this.stocktakeRepo.recordWaste({
      branchId: await this.requiredBranch(user, body.branchId),
      createdById: user.userId,
      body,
    })
  }

  async listWaste(query: ListWasteQueryType, user: AccessTokenPayload) {
    return await this.stocktakeRepo.listWaste(await this.scopeOf(user, query.branchId), query)
  }

  async wasteReport(query: WasteReportQueryType, user: AccessTokenPayload) {
    return await this.stocktakeRepo.wasteReport(await this.scopeOf(user, query.branchId), query)
  }
}
