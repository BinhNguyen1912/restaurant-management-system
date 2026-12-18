import { Injectable } from '@nestjs/common'
import { BadRequestException } from '@nestjs/common'
import { Prisma } from '@prisma/client'
import { LedgerEntryRepo, LedgerReconciliationRepo } from '@/routes/ledger-entry/ledger-entry.repo'
import {
  CashBookLineQueryType,
  CashBookQueryType,
  LedgerEntryQueryType,
  LedgerReconciliationQueryType,
  SettleVnpayClearingType,
  SettleStaffReceivableType,
  TrialBalanceQueryType,
} from '@/routes/ledger-entry/ledger-entry.model'
import { LedgerIntegrityService } from '@/shared/service/ledger-integrity.service'
import { LedgerPostingService } from '@/shared/service/ledger-posting.service'
import { buildTrialBalanceRow } from '@/routes/ledger-entry/trial-balance'
import { PrismaService } from '@/shared/service/prisma.service'
import { toMoneyNumbers } from '@/shared/service/money-serializer'
import { resolveBranchScope } from '@/shared/service/branch.resolver'
import { formatInTimeZone } from 'date-fns-tz'
import { SYSTEM_TIME_ZONE } from '@/shared/config/timezone'
import { toDay } from '@/routes/reports/revenue-summary'

/**
 * Nhật ký sổ cái + kiểm tra cân đối.
 *
 * "Sổ có lệch không" trả lời bằng 2 lớp:
 *  - tổng Nợ vs tổng Có của toàn sổ (phải bằng nhau),
 *  - từng bút toán: >= 2 dòng và Σ Nợ = Σ Có (`balanced` trên từng dòng nhật ký).
 *  - cộng thêm 3 phép dò bất thường: DRAFT treo, payment SUCCESS không có bút toán.
 */
@Injectable()
export class LedgerEntryService {
  constructor(
    private readonly repo: LedgerEntryRepo,
    private readonly reconciliationRepo: LedgerReconciliationRepo,
    private readonly integrityService: LedgerIntegrityService,
    private readonly ledgerPosting: LedgerPostingService,
    private readonly prismaService: PrismaService,
  ) {}

  async list(query: LedgerEntryQueryType, actor?: { userId?: number | null; roleName?: string | null }) {
    const branchId = await resolveBranchScope(this.prismaService, actor, query.branchId)
    return toMoneyNumbers(await this.repo.list({ ...query, branchId }))
  }

  /**
   * Các DÒNG của sổ quỹ để chứng minh 4 con số trên thẻ.
   * Cùng phạm vi chi nhánh với `cashBook` — lệch phạm vi thì dòng không khớp thẻ, mất tin cậy.
   */
  /**
   * Kỳ mặc định của sổ quỹ: từ đầu THÁNG hiện tại (ngày địa phương) tới hôm nay.
   *
   * Không dùng `toISOString()`: nó trả ngày UTC, nên từ 00:00 đến 07:00 giờ VN nó vẫn là "hôm
   * qua" — kỳ mặc định kết thúc ở 23:59 hôm qua và mọi khoản thu/chi vừa ghi trong ca sáng sớm
   * biến mất khỏi sổ quỹ (quỹ đứng yên dù tiền đã vào két). Hai endpoint (thẻ + dòng) phải dùng
   * CÙNG một kỳ, nếu không dòng không khớp thẻ.
   */
  private cashBookRange(query: { fromDate?: string; toDate?: string }) {
    const today = formatInTimeZone(new Date(), SYSTEM_TIME_ZONE, 'yyyy-MM-dd')
    return {
      fromDate: toDay(query.fromDate) ?? `${today.slice(0, 7)}-01`,
      toDate: toDay(query.toDate) ?? today,
    }
  }

  /**
   * Bảng cân đối phát sinh — trả lời "hạch toán có đúng không" ở mức tài khoản.
   *
   * `abnormal` là trường quan trọng nhất: sổ có thể CÂN (Σ Nợ = Σ Có) mà vẫn sai, vì cân chỉ
   * chứng minh mỗi bút toán đủ hai vế. Một tài khoản ASSET âm nghĩa là đã ghi Có nhiều hơn Nợ —
   * ví dụ xuất kho (Có INVENTORY) mà chưa từng nhập kho (Nợ INVENTORY). Nhìn bảng này thấy ngay,
   * còn nhìn tổng Nợ/Có thì không.
   */
  async trialBalance(query: TrialBalanceQueryType, actor?: { userId?: number | null; roleName?: string | null }) {
    const branchId = await resolveBranchScope(this.prismaService, actor, query.branchId)
    const rows = await this.repo.trialBalance({
      fromDate: query.fromDate,
      toDate: query.toDate,
      branchId: branchId ?? undefined,
    })

    const accounts = rows.map(buildTrialBalanceRow)

    const totalDebit = accounts.reduce((sum, row) => sum.add(row.debit), new Prisma.Decimal(0))
    const totalCredit = accounts.reduce((sum, row) => sum.add(row.credit), new Prisma.Decimal(0))

    return toMoneyNumbers({
      fromDate: query.fromDate ?? null,
      toDate: query.toDate ?? null,
      branchId: branchId ?? null,
      accounts,
      totals: {
        debit: totalDebit,
        credit: totalCredit,
        difference: totalDebit.sub(totalCredit),
        abnormalAccounts: accounts.filter((row) => row.abnormal).length,
      },
    })
  }

  async cashBookLines(
    query: CashBookLineQueryType & { account?: 'CASH' | 'BANK' },
    actor?: { userId?: number | null; roleName?: string | null },
  ) {
    const { fromDate, toDate } = this.cashBookRange(query)
    const branchId = await resolveBranchScope(this.prismaService, actor, query.branchId)

    const accountCodes =
      query.account === 'CASH' ? ['CASH'] : query.account === 'BANK' ? ['BANK'] : ['CASH', 'BANK']

    const result = await this.repo.cashBookLines({
      fromDate,
      toDate,
      branchId,
      page: query.page,
      limit: query.limit,
      accountCodes,
    })

    return toMoneyNumbers({
      message: 'Success.CashBookLines',
      data: { fromDate, toDate, branchId: branchId ?? null, page: query.page, limit: query.limit, ...result },
    })
  }

  /**
   * Sổ quỹ: mỗi tài khoản quỹ 4 con số (đầu kỳ / thu / chi / tồn) + dòng tổng.
   * Không truyền kỳ thì lấy tháng hiện tại — đúng câu hỏi "tháng này quỹ còn bao nhiêu".
   */
  async cashBook(
    query: CashBookQueryType,
    actor?: { userId?: number | null; roleName?: string | null },
  ) {
    const { fromDate, toDate } = this.cashBookRange(query)

    // Người không phải ADMIN: bỏ qua `branchId` client gửi, ép về chi nhánh của họ.
    const branchId = await resolveBranchScope(this.prismaService, actor, query.branchId)
    const accounts = await this.repo.cashBook({ ...query, branchId, fromDate, toDate })
    const total = accounts.reduce(
      (acc, account) => ({
        opening: acc.opening + account.opening,
        inflow: acc.inflow + account.inflow,
        outflow: acc.outflow + account.outflow,
        closing: acc.closing + account.closing,
      }),
      { opening: 0, inflow: 0, outflow: 0, closing: 0 },
    )

    return toMoneyNumbers({
      message: 'Success.CashBook',
      data: { fromDate, toDate, branchId: branchId ?? null, accounts, total },
    })
  }

  async integrity() {
    const [snapshot, report] = await Promise.all([this.repo.snapshot(), this.integrityService.verify()])
    return toMoneyNumbers({
      ...report,
      ...snapshot,
      checkedAt: new Date(),
    })
  }

  /** Đối soát: tiền đã thu theo phương thức vs số phát sinh trên tài khoản nhận tiền */
  async reconcile(query: LedgerReconciliationQueryType) {
    const report = await this.reconciliationRepo.reconcile(query)
    return toMoneyNumbers({ message: 'Success.Reconcile', ...report })
  }

  /**
   * Đối soát VNPay: ngân hàng báo có bao nhiêu thì chuyển đúng số đó từ tiền chờ về sang BANK.
   * Nợ BANK / Có VNPAY_CLEARING; idempotencyKey theo mã sao kê nên bấm lại không ghi 2 lần.
   */
  async settleVnpayClearing(data: SettleVnpayClearingType) {
    const branchId = data.branchId ?? (await this.resolveDefaultBranchId())
    const amount = new Prisma.Decimal(data.amount)

    // Bấm lại cùng mã sao kê -> trả về bút toán cũ (idempotent), KHÔNG kiểm số dư nữa
    // (vì lần trước đã trừ vào tiền chờ về rồi).
    const idempotencyKey = `vnpay-settle:${data.reference}`

    /**
     * Đọc số dư và ghi bút toán trong CÙNG transaction, giữ khoá dòng tài khoản VNPAY_CLEARING.
     *
     * Trước đây hai bước rời nhau: hai lệnh chuyển tiền cùng lúc với hai mã sao kê khác nhau đều
     * đọc số dư cũ, cùng thấy "còn đủ" và cùng ghi — VNPAY_CLEARING âm, BANK khai có tiền chưa
     * nhận. Khoá dòng tài khoản làm lệnh thứ hai chờ lệnh đầu commit rồi mới đọc số dư mới.
     */
    return await this.prismaService.$transaction(async (tx) => {
      const existing = await tx.ledgerEntry.findUnique({
        where: { idempotencyKey },
        select: { id: true },
      })

      await this.reconciliationRepo.lockAccount('VNPAY_CLEARING', tx)
      const balance = await this.reconciliationRepo.clearingBalance(branchId, tx)
      if (!existing && amount.greaterThan(balance)) {
        throw new BadRequestException(
          `Số tiền chuyển (${amount.toFixed(0)}đ) lớn hơn tiền VNPay đang chờ về (${balance.toFixed(0)}đ)`,
        )
      }

      const entry = await this.ledgerPosting.postEntry(
        {
          branchId,
          refType: 'VNPAY_SETTLEMENT',
          // refId: dùng 0 vì chứng từ là sao kê ngân hàng, không phải payment
          refId: 0,
          idempotencyKey,
          // memo phải TẤT ĐỊNH theo (mã sao kê + số tiền): postEntry hash cả memo nên nếu nhét
          // ghi chú tự do vào đây thì bấm lại cùng giao dịch sẽ bị coi là "nội dung khác" (409).
          memo: `Đối soát VNPay — sao kê ${data.reference}, ${amount.toFixed(0)}đ`,
          lines: [
            { accountCode: 'BANK', direction: 'DEBIT', amount },
            { accountCode: 'VNPAY_CLEARING', direction: 'CREDIT', amount },
          ],
        },
        tx,
      )

      return {
        message: 'Success.SettleVnpayClearing',
        data: {
          ledgerEntryId: entry.id,
          created: entry.created,
          branchId,
          amount: amount.toNumber(),
          reference: data.reference,
          clearingBalanceAfter: (
            await this.reconciliationRepo.clearingBalance(branchId, tx)
          ).toNumber(),
        },
      }
    })
  }

  /**
   * Nhân viên nộp lại tiền đã thu hộ: Nợ CASH/BANK / Có STAFF_RECEIVABLE.
   *
   * Tại sao cần bước này: khách chuyển khoản vào tài khoản nhân viên thì
   * doanh thu đã ghi Nợ STAFF_RECEIVABLE, nhưng tiền vẫn chưa ở quỹ. Không có bước
   * này thì khoản phải thu treo mãi và sổ quỹ không bao giờ khớp với tiền thật.
   *
   * Idempotent theo `reference`: bấm lưu hai lần cùng một phiếu nộp không sinh hai bút toán.
   * Không cho nộp vượt số dư đang giữ: nộp nhiều hơn số đã thu hộ là
   * ghi Có CASH/BANK không có nguồn — làm sổ quỹ tăng tiền không có thật.
   */
  async settleStaffReceivable(data: SettleStaffReceivableType) {
    const branchId = data.branchId ?? (await this.resolveDefaultBranchId())
    const amount = new Prisma.Decimal(data.amount)
    const idempotencyKey = `staff-receivable:${data.reference}`

    return await this.prismaService.$transaction(async (tx) => {
      const existing = await tx.ledgerEntry.findUnique({
        where: { idempotencyKey },
        select: { id: true },
      })

      await this.reconciliationRepo.lockAccount('STAFF_RECEIVABLE', tx)
      const balance = await this.reconciliationRepo.staffReceivableBalance(branchId, tx)
      if (!existing && amount.greaterThan(balance)) {
        throw new BadRequestException(
          `Số tiền nộp (${amount.toFixed(0)}đ) lớn hơn tiền nhân viên đang giữ (${balance.toFixed(0)}đ)`,
        )
      }

      const entry = await this.ledgerPosting.postEntry(
        {
          branchId,
          refType: 'STAFF_RECEIVABLE_SETTLE',
          // refId: 0 — chứng từ là phiếu nộp tiền của nhân viên, không phải một dòng dữ liệu nào
          // trong hệ thống. Cùng quy ước với VNPAY_SETTLEMENT ở trên; KHÔNG thêm hai loại này vào
          // RECEIVING_REF_TYPES, vì `refId: 0` sẽ bị ghép nhầm sang payment id 0.
          refId: 0,
          idempotencyKey,
          memo: data.note?.trim()
            ? `Nhân viên nộp tiền thu hộ — ${data.reference} — ${data.note.trim()}`
            : `Nhân viên nộp tiền thu hộ — ${data.reference}`,
          lines: [
            { accountCode: data.into, direction: 'DEBIT', amount },
            { accountCode: 'STAFF_RECEIVABLE', direction: 'CREDIT', amount },
          ],
        },
        tx,
      )

      return {
        message: 'Success.SettleStaffReceivable',
        data: {
          ledgerEntryId: entry.id,
          created: entry.created,
          branchId,
          amount: amount.toNumber(),
          into: data.into,
          reference: data.reference,
          staffReceivableAfter: (
            await this.reconciliationRepo.staffReceivableBalance(branchId, tx)
          ).toNumber(),
        },
      }
    })
  }

  private async resolveDefaultBranchId(): Promise<number> {
    const branch = await this.prismaService.branch.findFirst({
      where: { isActive: true },
      orderBy: { id: 'asc' },
      select: { id: true },
    })
    if (!branch) throw new BadRequestException('Error.BranchNotConfigured')
    return branch.id
  }
}
