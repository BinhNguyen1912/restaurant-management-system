import { Injectable } from '@nestjs/common'

import { resolveBranchScope } from '@/shared/service/branch.resolver'
import { PrismaService } from '@/shared/service/prisma.service'
import { AccessTokenPayload } from '@/shared/types/jwt.types'
import { OrderSplitRepo } from '@/routes/order-split/order-split.repo'
import { CreateOrderSplitType } from '@/routes/order-split/order-split.model'

/**
 * Tách hoá đơn. Mọi đường đều kiểm chi nhánh như các đường GHI khác: biết `splitId`/`guestId` không
 * đọc hay thu được hoá đơn của chi nhánh khác.
 */
@Injectable()
export class OrderSplitService {
  constructor(
    private readonly orderSplitRepo: OrderSplitRepo,
    private readonly prismaService: PrismaService,
  ) {}

  private async branchOf(user: AccessTokenPayload) {
    return await resolveBranchScope(this.prismaService, { userId: user.userId, roleName: user.roleName })
  }

  async create(body: CreateOrderSplitType, user: AccessTokenPayload) {
    return await this.orderSplitRepo.create({
      body,
      createdById: user.userId,
      actorRole: user.roleName,
      branchId: await this.branchOf(user),
    })
  }

  async getById(id: number, user: AccessTokenPayload) {
    return await this.orderSplitRepo.getById(id, await this.branchOf(user))
  }

  /** Hoá đơn của khách đang ngồi đã được tách chưa — màn hình thu tiền gọi trước khi thu cả loạt */
  async getOpenByGuest(guestId: number, user: AccessTokenPayload) {
    const split = await this.orderSplitRepo.findOpenByGuest(guestId, await this.branchOf(user))
    return { split }
  }

  async payPart(id: number, partIndex: number, note: string | undefined, user: AccessTokenPayload) {
    return await this.orderSplitRepo.payPart({
      splitId: id,
      partIndex,
      note,
      updatedById: user.userId,
      actorRole: user.roleName,
      branchId: await this.branchOf(user),
    })
  }

  async getPartReceipt(id: number, partIndex: number, user: AccessTokenPayload) {
    return await this.orderSplitRepo.getPartReceipt({ splitId: id, partIndex, branchId: await this.branchOf(user) })
  }
}
