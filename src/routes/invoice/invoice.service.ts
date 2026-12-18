import { Injectable } from '@nestjs/common'
import { resolveBranchScope } from '@/shared/service/branch.resolver'
import { PrismaService } from '@/shared/service/prisma.service'
import { InvoiceNotFoundException } from '@/routes/invoice/invoice.error'
import { InvoiceRepo } from '@/routes/invoice/invoice.repo'
import { InvoiceListQueryType, IssueInvoiceType } from '@/routes/invoice/invoice.model'
import { AccessTokenPayload } from '@/shared/types/jwt.types'
import { toMoneyNumbers } from '@/shared/service/money-serializer'

@Injectable()
export class InvoiceService {
  constructor(
    private readonly invoiceRepo: InvoiceRepo,
    private readonly prismaService: PrismaService,
  ) {}

  /**
   * Cấp phiếu (hoặc trả phiếu đã cấp) cho một đơn. Kiểm chi nhánh như mọi đường GHI: biết `orderId`
   * không được cấp phiếu cho đơn của chi nhánh khác.
   */
  async issue(body: IssueInvoiceType, user: AccessTokenPayload) {
    const branchId = await resolveBranchScope(this.prismaService, {
      userId: user.userId,
      roleName: user.roleName,
    })
    return await this.invoiceRepo.issue({
      body,
      issuedById: user.userId,
      actorRole: user.roleName,
      branchId,
    })
  }

  /** Danh sách phiếu tính tiền — phạm vi chi nhánh như mọi đường đọc sổ */
  async list(query: InvoiceListQueryType, user: AccessTokenPayload) {
    const branchId = await resolveBranchScope(this.prismaService, {
      userId: user.userId,
      roleName: user.roleName,
    })
    return toMoneyNumbers(await this.invoiceRepo.list({ ...query, branchId: branchId ?? undefined }))
  }

  async getById(id: number, user: AccessTokenPayload) {
    const branchId = await resolveBranchScope(this.prismaService, {
      userId: user.userId,
      roleName: user.roleName,
    })
    const invoice = await this.invoiceRepo.findById(id, branchId)
    if (!invoice) throw InvoiceNotFoundException
    return invoice
  }

  async getByOrderId(orderId: number, user: AccessTokenPayload) {
    const branchId = await resolveBranchScope(this.prismaService, {
      userId: user.userId,
      roleName: user.roleName,
    })
    const invoice = await this.invoiceRepo.findByOrderId(orderId, branchId)
    if (!invoice) throw InvoiceNotFoundException
    return invoice
  }
}
