import { Prisma } from '@prisma/client'

export type AccountType = 'ASSET' | 'LIABILITY' | 'EQUITY' | 'REVENUE' | 'EXPENSE'

export type TrialBalanceRow = {
  code: string
  name: string
  type: AccountType
  opening: Prisma.Decimal.Value
  debit: Prisma.Decimal.Value
  credit: Prisma.Decimal.Value
}

export type TrialBalanceAccount = TrialBalanceRow & {
  opening: Prisma.Decimal
  debit: Prisma.Decimal
  credit: Prisma.Decimal
  closing: Prisma.Decimal
  abnormal: boolean
}

/**
 * Số dư đi ngược bản chất tài khoản hay không.
 *
 * Đây là TOÀN BỘ giá trị của bảng cân đối phát sinh, và cũng là chỗ dễ hiểu sai nhất, nên tách
 * riêng để test được mà không cần DB:
 *
 *  - ASSET / EXPENSE tăng bằng Nợ ⇒ số dư dương là bình thường, ÂM là bất thường.
 *  - LIABILITY / EQUITY / REVENUE tăng bằng Có ⇒ số dư âm là bình thường, DƯƠNG là bất thường.
 *
 * Vì sao phải nhìn riêng từng tài khoản: sổ có thể CÂN tuyệt đối (Σ Nợ = Σ Có) mà vẫn sai, vì cân
 * chỉ chứng minh mỗi bút toán đủ hai vế — không chứng minh hai vế đó ghi đúng tài khoản. Xuất kho
 * ghi Có INVENTORY mà chưa từng nhập kho ghi Nợ INVENTORY cho ra kho âm cả tỷ trong khi sổ vẫn cân.
 *
 * Số dư đúng bằng 0 không bao giờ bị coi là bất thường: tài khoản chưa phát sinh là chuyện thường.
 */
export function isAbnormalBalance(type: AccountType, closing: Prisma.Decimal): boolean {
  const normalPositive = type === 'ASSET' || type === 'EXPENSE'
  return normalPositive ? closing.isNegative() : closing.greaterThan(0)
}

/** `closing` = đầu kỳ + Σ Nợ trong kỳ − Σ Có trong kỳ, giữ nguyên dấu gốc của sổ. */
export function buildTrialBalanceRow(row: TrialBalanceRow): TrialBalanceAccount {
  const opening = new Prisma.Decimal(row.opening)
  const debit = new Prisma.Decimal(row.debit)
  const credit = new Prisma.Decimal(row.credit)
  const closing = opening.add(debit).sub(credit)

  return {
    ...row,
    opening,
    debit,
    credit,
    closing,
    abnormal: isAbnormalBalance(row.type, closing),
  }
}
