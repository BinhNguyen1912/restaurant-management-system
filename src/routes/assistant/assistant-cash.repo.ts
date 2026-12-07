import { Injectable } from '@nestjs/common'
import { Prisma } from '@prisma/client'
import { PrismaService } from '@/shared/service/prisma.service'

/**
 * Đọc dữ liệu CHI TIÊU cho trợ lý — chỉ đọc, không ghi.
 *
 * Vì sao không gọi `CashShiftRepo`/`CashShiftService` có sẵn: những hàm đó trả số liệu của MỘT ca
 * (`sumMovements(shiftId)`), còn câu hỏi thật của người dùng là theo KỲ và theo NGƯỜI
 * ("hôm nay nhân viên đã chi gì"). Thêm một repo nhỏ chỉ đọc thì không phải sửa code đang chạy của
 * ca quỹ, và giữ ranh giới rõ: service kia phục vụ màn hình, cái này phục vụ trợ lý.
 *
 * Bất biến quan trọng: KHÔNG đọc bảng khách hàng, không trả PII. Chỉ tiền, lý do, người tạo (tên
 * nhân viên), thời điểm.
 */

export interface CashMovementRow {
  id: number
  shiftId: number
  type: 'IN' | 'OUT'
  reason: string
  amount: number
  createdAt: string
  staffName: string | null
  evidenceCount: number
}

export interface CashMovementReport {
  totals: { cashIn: number; cashOut: number; net: number; count: number }
  byReason: Array<{ reason: string; type: 'IN' | 'OUT'; amount: number; count: number }>
  byStaff: Array<{ staffName: string; cashIn: number; cashOut: number; count: number }>
  movements: CashMovementRow[]
}

@Injectable()
export class AssistantCashRepo {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Các khoản thu/chi tiền mặt trong kỳ.
   *
   * `gte`/`lte` là biên ngày theo giờ chi nhánh, do service truyền vào (xem `resolveRange`), nên
   * việc cắt ngày không phụ thuộc timezone của tiến trình.
   */
  async cashMovements(gte: Date, lte: Date, branchId?: number): Promise<CashMovementReport> {
    const rows = await this.prisma.cashMovement.findMany({
      where: {
        createdAt: { gte, lte },
        ...(branchId ? { branchId } : {}),
      },
      select: {
        id: true,
        shiftId: true,
        type: true,
        reason: true,
        amount: true,
        evidenceUrls: true,
        createdAt: true,
        createdBy: { select: { name: true } },
      },
      orderBy: { createdAt: 'asc' },
      // Chặn một câu hỏi kéo về hàng nghìn dòng: 500 khoản là quá đủ cho một ngày của một quán,
      // và số tổng vẫn được tính từ chính các dòng này nên không bao giờ lệch với danh sách.
      take: 500,
    })

    let cashIn = 0
    let cashOut = 0
    const byReason = new Map<string, { reason: string; type: 'IN' | 'OUT'; amount: number; count: number }>()
    const byStaff = new Map<string, { staffName: string; cashIn: number; cashOut: number; count: number }>()

    const movements: CashMovementRow[] = rows.map((row) => {
      const amount = Number(row.amount)
      const type = row.type as 'IN' | 'OUT'
      if (type === 'IN') cashIn += amount
      else cashOut += amount

      const reasonKey = `${type}|${row.reason}`
      const reasonEntry = byReason.get(reasonKey) ?? { reason: row.reason, type, amount: 0, count: 0 }
      reasonEntry.amount += amount
      reasonEntry.count += 1
      byReason.set(reasonKey, reasonEntry)

      const staffName = row.createdBy?.name ?? 'Không rõ'
      const staffEntry = byStaff.get(staffName) ?? { staffName, cashIn: 0, cashOut: 0, count: 0 }
      if (type === 'IN') staffEntry.cashIn += amount
      else staffEntry.cashOut += amount
      staffEntry.count += 1
      byStaff.set(staffName, staffEntry)

      return {
        id: row.id,
        shiftId: row.shiftId,
        type,
        reason: row.reason,
        amount,
        createdAt: row.createdAt.toISOString(),
        staffName: row.createdBy?.name ?? null,
        evidenceCount: row.evidenceUrls.length,
      }
    })

    return {
      totals: { cashIn, cashOut, net: cashIn - cashOut, count: movements.length },
      // Chi nhiều tiền trước — đó là thứ người quản lý muốn thấy đầu tiên.
      byReason: [...byReason.values()].sort((a, b) => b.amount - a.amount),
      byStaff: [...byStaff.values()].sort((a, b) => b.cashOut - a.cashOut),
      movements,
    }
  }

  /**
   * Chi phí ghi trong SỔ CÁI theo kỳ — nguồn khác hẳn tiền mặt trong két.
   *
   * Vì sao phải tách: `CashMovement` là tiền ra khỏi két (mua đá, đổi gas). `COGS`, `CASH_SHORTAGE`,
   * hao hụt… nằm ở sổ cái và KHÔNG đi qua `CashMovement`. Cộng hai nguồn vào một con số là cách tạo
   * ra báo cáo sai mà vẫn trông hợp lý — nên trợ lý trả lời hai câu riêng và nói rõ nguồn.
   */
  async ledgerExpenses(gte: Date, lte: Date, branchId?: number) {
    const rows = await this.prisma.ledgerLine.findMany({
      where: {
        direction: 'DEBIT',
        account: { type: 'EXPENSE' },
        entry: {
          status: 'POSTED',
          occurredAt: { gte, lte },
          ...(branchId ? { branchId } : {}),
        },
      },
      select: {
        amount: true,
        account: { select: { code: true, name: true } },
      },
      take: 5000,
    })

    const byAccount = new Map<string, { code: string; name: string; amount: number; count: number }>()
    let total = 0
    for (const row of rows) {
      const amount = Number(row.amount)
      total += amount
      const entry = byAccount.get(row.account.code) ?? {
        code: row.account.code,
        name: row.account.name,
        amount: 0,
        count: 0,
      }
      entry.amount += amount
      entry.count += 1
      byAccount.set(row.account.code, entry)
    }

    return {
      total,
      lines: rows.length,
      byAccount: [...byAccount.values()].sort((a, b) => b.amount - a.amount),
    }
  }

  /** Kiểm tra chi nhánh có tồn tại và đang hoạt động (để trả lỗi rõ thay vì số 0). */
  async activeBranchName(branchId: number): Promise<string | null> {
    const branch = await this.prisma.branch.findFirst({
      where: { id: branchId, isActive: true },
      select: { name: true },
    })
    return branch?.name ?? null
  }
}

/** Decimal của Prisma → number, chặn NaN để câu trả lời không bao giờ hiện "NaN ₫". */
export const safeMoney = (value: Prisma.Decimal | number | null | undefined): number => {
  const n = Number(value ?? 0)
  return Number.isFinite(n) ? n : 0
}
