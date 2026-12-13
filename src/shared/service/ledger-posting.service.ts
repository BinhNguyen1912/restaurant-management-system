import { createHash } from 'node:crypto'
import { BadRequestException, ConflictException, Injectable, Logger } from '@nestjs/common'
import { PaymentStatus, Prisma } from '@prisma/client'
import { PrismaService } from '@/shared/service/prisma.service'
import { computeDepositSettlementAmount } from '@/shared/service/deposit-settlement'
import { checkBalanced, LedgerLineLike } from '@/shared/service/ledger-balance'

export type PostLedgerLineInput = {
  /** mã tài khoản trong danh mục (CASH, REVENUE_FOOD, ...) */
  accountCode: string
  direction: 'DEBIT' | 'CREDIT'
  amount: Prisma.Decimal.Value
  orderId?: number | null
  paymentId?: number | null
}

export type LedgerRefType =
  | 'ORDER_PAID_CASH'
  | 'ORDER_PAID_VNPAY'
  | 'RESERVATION_DEPOSIT'
  /** Khách huỷ / không tới, cọc bảo đảm: Nợ DEPOSIT_LIABILITY / Có DEPOSIT_FORFEIT (ticket #03) */
  | 'RESERVATION_DEPOSIT_FORFEIT'
  /** Khách huỷ / không tới, cọc trả trước: Nợ DEPOSIT_LIABILITY / Có VNPAY_CLEARING (ticket #03) */
  | 'RESERVATION_DEPOSIT_REFUND'
  | 'DEPOSIT_SETTLED'
  | 'REFUND'
  | 'REVERSAL'
  | 'CASH_VARIANCE'
  | 'VNPAY_SETTLEMENT'
  | 'ORDER_COGS'
  /** Thu/chi tiền mặt tay trong ca (Nợ CASH/Có OTHER_INCOME hoặc ngược lại) */
  | 'CASH_MOVEMENT'
  /** Mở ca: tiền lẻ đầu ca vào két (Nợ CASH / Có CASH_FLOAT_SOURCE) */
  | 'SHIFT_OPENING_FLOAT'
  /**
   * Kiểm kê / hao hụt (ticket #06, F3): Nợ INVENTORY_SHRINKAGE / Có INVENTORY khi thiếu, đảo lại khi
   * thừa. Cố ý KHÔNG phải COGS — hao hụt không phải giá vốn của món đã bán, và trộn hai thứ vào một
   * tài khoản là mất khả năng đọc "kỳ này bán được bao nhiêu, mất bao nhiêu".
   */
  | 'STOCK_ADJUSTMENT'
  /** Khách trả qua tài khoản NHÂN VIÊN: Nợ STAFF_RECEIVABLE / Có doanh thu... — tiền chưa vào két, là khoản phải thu từ nhân viên. */
  | 'ORDER_PAID_STAFF_ACCOUNT'
  /** Nhân viên nộp lại tiền đã thu hộ: Nợ CASH hoặc BANK / Có STAFF_RECEIVABLE. */
  | 'STAFF_RECEIVABLE_SETTLE'
  /** Nhập hàng về kho: Nợ INVENTORY / Có SUPPLIER_PAYABLE (công nợ nhà cung cấp). */
  | 'ORDER_INVENTORY_RECEIPT'

export type PostEntryInput = {
  branchId: number
  refType: LedgerRefType
  refId: number
  /** khoá chống ghi trùng — cùng 1 sự kiện chỉ có 1 bút toán */
  idempotencyKey: string
  occurredAt?: Date
  memo?: string
  currency?: string
  reversalOfId?: number | null
  lines: PostLedgerLineInput[]
}

export type PostEntryResult = {
  id: number
  created: boolean
}

type LedgerClient = {
  ledgerAccount: { findMany: (args: any) => Promise<{ id: number; code: string; isActive: boolean; currency: string }[]> }
  ledgerEntry: {
    findUnique: (args: any) => Promise<{ id: number; requestHash: string; status: string } | null>
    createMany: (args: any) => Promise<{ count: number }>
    updateMany: (args: any) => Promise<{ count: number }>
  }
  ledgerLine: { createMany: (args: any) => Promise<{ count: number }> }
}

const MAX_KEY_LENGTH = 160
const MAX_MEMO_LENGTH = 500

/** JSON ổn định (khoá sắp xếp) để hash không đổi khi thứ tự key đổi */
const stableStringify = (value: unknown): string => {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`
  const object = value as Record<string, unknown>
  return `{${Object.keys(object)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${stableStringify(object[key])}`)
    .join(',')}}`
}

/**
 * Hash nội dung bút toán: cùng `idempotencyKey` mà nội dung khác nghĩa là có bug
 * (gọi lại với số tiền khác) — phải báo xung đột, tuyệt đối không ghi đè.
 */
export function hashEntryInput(input: PostEntryInput): string {
  const canonical = {
    branchId: input.branchId,
    refType: input.refType,
    refId: input.refId,
    idempotencyKey: input.idempotencyKey,
    occurredAt: (input.occurredAt ?? new Date(0)).toISOString(),
    currency: input.currency ?? 'VND',
    memo: input.memo ?? null,
    reversalOfId: input.reversalOfId ?? null,
    lines: input.lines.map((line) => ({
      accountCode: line.accountCode,
      direction: line.direction,
      // số tiền luôn chuẩn hoá 2 chữ số để "1000" và "1000.00" ra cùng hash
      amount: new Prisma.Decimal(line.amount).toDecimalPlaces(2).toFixed(2),
      orderId: line.orderId ?? null,
      paymentId: line.paymentId ?? null,
    })),
  }
  return createHash('sha256').update(stableStringify(canonical)).digest('hex')
}

const isUniqueViolation = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && (error as { code?: string }).code === 'P2002'

/**
 * Lõi sổ cái ghi kép (ADR 0001 D1/D2/D3), theo mẫu module `double-entry` của trustwow-backend:
 *
 * 1. `assertInput`: VND, eventKey hợp lệ, ≥2 dòng, tiền > 0, **Σ Nợ = Σ Có** — chặn TRƯỚC khi chạm DB.
 * 2. `requestHash`: cùng eventKey mà nội dung khác => xung đột (không ghi đè, không nuốt).
 * 3. Ghi DRAFT trước (giữ chỗ eventKey, chống 2 request cùng lúc), rồi mới POSTED.
 * 4. Replay (cùng key, cùng hash, đã POSTED) => trả entry cũ, `created: false`.
 *
 * Không có controller: client không bao giờ ghi sổ trực tiếp.
 */
@Injectable()
export class LedgerPostingService {
  private readonly logger = new Logger(LedgerPostingService.name)

  constructor(private readonly prismaService: PrismaService) {}

  /**
   * Tất toán tiền cọc của 1 reservation khi khách trả nốt (ticket #07).
   *
   * Nợ DEPOSIT_LIABILITY / Có REVENUE_FOOD — cọc không phải doanh thu lúc nhận, chỉ thành
   * doanh thu khi dùng để trả hoá đơn. Idempotent theo reservation: bấm lại/gọi 2 lần chỉ 1 bút toán.
   */
  async settleReservationDeposit(
    input: { reservationId: number; grandTotal: Prisma.Decimal.Value; branchId?: number | null; orderId?: number | null },
    tx?: Prisma.TransactionClient,
  ): Promise<PostEntryResult | null> {
    const client = (tx ?? this.prismaService) as unknown as {
      reservation: { findUnique: (args: any) => Promise<{ depositAmount: number | null; branchId: number } | null> }
    }
    const reservation = await client.reservation.findUnique({
      where: { id: input.reservationId },
      select: { depositAmount: true, branchId: true },
    })
    if (!reservation) return null

    const amount = await this.deductibleReservationDeposit(
      {
        reservationId: input.reservationId,
        depositAmount: reservation.depositAmount,
        grandTotal: input.grandTotal,
      },
      tx,
    )
    if (amount.lessThanOrEqualTo(0)) {
      // Gọi lại sau khi đã tất toán (số dư cọc về 0) không có gì để ghi, nhưng vẫn trả về bút toán cũ
      // để người gọi không phải phân biệt "đã tất toán rồi" với "lượt này không có cọc".
      const ledgerClient = (tx ?? this.prismaService) as unknown as {
        ledgerEntry: { findUnique: (args: any) => Promise<{ id: number } | null> }
      }
      const existing = await ledgerClient.ledgerEntry.findUnique({
        where: { idempotencyKey: `deposit-settled:reservation:${input.reservationId}` },
        select: { id: true },
      })
      return existing ? { id: existing.id, created: false } : null
    }

    return this.postEntry(
      {
        branchId: input.branchId ?? reservation.branchId,
        refType: 'DEPOSIT_SETTLED',
        refId: input.reservationId,
        idempotencyKey: `deposit-settled:reservation:${input.reservationId}`,
        memo: `Tất toán cọc reservation #${input.reservationId}`,
        lines: [
          { accountCode: 'DEPOSIT_LIABILITY', direction: 'DEBIT', amount, orderId: input.orderId ?? null },
          { accountCode: 'REVENUE_FOOD', direction: 'CREDIT', amount, orderId: input.orderId ?? null },
        ],
      },
      tx,
    )
  }

  /**
   * Số tiền cọc **được trừ vào hoá đơn** của một lượt đặt bàn.
   *
   * Lượt đã có bút toán nhận cọc thì sổ là nguồn sự thật: cọc đã bị phạt/hoàn (ticket #03) thì số dư
   * bằng 0, nên không được tất toán nó thành doanh thu lần nữa và cũng không được trừ vào hoá đơn
   * (trừ đi là vừa giảm tiền phải thu vừa ghi doanh thu hai lần cho cùng một khoản tiền).
   *
   * Lượt KHÔNG có bút toán nhận cọc nào là dữ liệu cũ, có trước sổ cái: giữ nguyên cách tính theo
   * `depositAmount` để không đổi hành vi của những lượt đó.
   */
  async deductibleReservationDeposit(
    input: {
      reservationId: number
      depositAmount: Prisma.Decimal.Value | number | null
      grandTotal: Prisma.Decimal.Value | number
    },
    tx?: Prisma.TransactionClient,
  ): Promise<Prisma.Decimal> {
    const wanted = computeDepositSettlementAmount(input.depositAmount, input.grandTotal)
    if (wanted.lessThanOrEqualTo(0)) return new Prisma.Decimal(0)
    /**
     * Phạm vi rỗng nghĩa là sổ không nhìn thấy lượt này: không còn đơn nào trỏ về nó và cũng không
     * còn payment nào của đơn (đơn bị xoá hẳn, hoặc bút toán cọc không gắn `orderId` lẫn payment
     * của đơn). Lúc đó đường lùi theo `depositAmount` là đoán mò: cọc ấy có thể đã bị phạt hoặc đã
     * tất toán từ trước, và trừ lại là ghi doanh thu hai lần cho cùng một khoản tiền. Không nhìn
     * được sổ thì không trừ — thu đủ hoá đơn, không bịa một khoản cọc.
     */
    const scope = await this.depositScope(input.reservationId, tx)
    if (scope.orderIds.length === 0 && scope.paymentIds.length === 0) {
      this.logger.warn(
        `Reservation #${input.reservationId}: không tìm được đơn/payment nào để đối chiếu cọc — không trừ cọc theo cột depositAmount.`,
      )
      return new Prisma.Decimal(0)
    }
    if (!(await this.hasReservationDepositHistory(input.reservationId, tx, scope))) return wanted
    return Prisma.Decimal.min(
      wanted,
      await this.reservationDepositLiability({ reservationId: input.reservationId }, tx),
    )
  }

  /**
   * Lượt này đã có **dấu vết nào** trên sổ cái chưa: một lần thu cọc, một lần tất toán, một lần phạt
   * hoặc một lần hoàn.
   *
   * Đây là ranh giới của đường lùi trong `deductibleReservationDeposit`: chưa có dấu vết gì thì lượt
   * thuộc dữ liệu trước sổ cái và `depositAmount` là nguồn duy nhất; đã có dấu vết thì sổ là nguồn sự
   * thật, kể cả khi phạm vi đơn/payment không tìm ra dòng nhận cọc (đơn bị xoá, `Order.paymentId` bị
   * trỏ đi chỗ khác). Bút toán phạt/hoàn mang `refId` = mã lượt nên luôn tìm được, không phụ thuộc
   * phạm vi — nhờ vậy một lượt đã phạt cọc không thể rơi lại vào đường lùi rồi bị tất toán lần hai.
   */
  private async hasReservationDepositHistory(
    reservationId: number,
    tx?: Prisma.TransactionClient,
    scope?: { orderIds: number[]; paymentIds: number[] },
  ): Promise<boolean> {
    const { orderIds, paymentIds } = scope ?? (await this.depositScope(reservationId, tx))
    const filters: Prisma.LedgerEntryWhereInput[] = [
      {
        refType: { in: ['RESERVATION_DEPOSIT_FORFEIT', 'RESERVATION_DEPOSIT_REFUND', 'DEPOSIT_SETTLED'] },
        refId: reservationId,
      },
    ]
    if (paymentIds.length > 0) filters.push({ refType: 'RESERVATION_DEPOSIT', refId: { in: paymentIds } })
    if (orderIds.length > 0) {
      filters.push({ refType: 'RESERVATION_DEPOSIT', lines: { some: { orderId: { in: orderIds } } } })
    }

    const client = (tx ?? this.prismaService) as unknown as {
      ledgerEntry: { findFirst: (args: any) => Promise<{ id: number } | null> }
    }
    const found = await client.ledgerEntry.findFirst({
      where: { status: 'POSTED', OR: filters },
      select: { id: true },
    })
    return found !== null
  }

  /**
   * Số dư tiền cọc **còn nợ khách** của một lượt đặt bàn, đọc từ sổ cái (ticket #03).
   *
   * Số tiền phạt cọc / hoàn cọc không được đọc từ `Reservation.depositAmount`: cọc đã nhận một
   * phần, đã tất toán thành doanh thu một phần (hoá đơn nhỏ hơn cọc), đã phạt/hoàn rồi — mỗi lần
   * như thế `depositAmount` vẫn treo nguyên con số ban đầu, và ghi theo nó là ghi hai lần cho một
   * khoản tiền, đúng cái bẫy mà đợt cọc trước đã mắc (docs/prod-readiness-plan.md §0.2).
   *
   * Phạm vi một lượt đặt bàn = các dòng `DEPOSIT_LIABILITY` của những đơn thuộc lượt đó (lúc nhận
   * cọc và lúc tất toán đều gắn `orderId`), các dòng mang payment của lượt (bút toán cũ chưa gắn
   * `orderId` — cùng đường dự phòng như `shared-orders.repo.ts`), cộng các bút toán phạt/hoàn của
   * chính lượt (`refId` = mã lượt), vì chúng không thuộc về một đơn riêng nào.
   *
   * Đơn đã xoá mềm vẫn tính: bút toán của nó vẫn là tiền của lượt này, bỏ nó ra thì số dư về 0 và
   * khoản nợ khách bị treo vĩnh viễn ở tài khoản chung.
   */
  async reservationDepositLiability(
    input: { reservationId: number },
    tx?: Prisma.TransactionClient,
  ): Promise<Prisma.Decimal> {
    const { orderIds, paymentIds } = await this.depositScope(input.reservationId, tx)
    const scopes: Prisma.LedgerLineWhereInput[] = [
      {
        entry: { refType: { in: ['RESERVATION_DEPOSIT_FORFEIT', 'RESERVATION_DEPOSIT_REFUND'] }, refId: input.reservationId },
      },
    ]
    if (orderIds.length > 0) scopes.push({ orderId: { in: orderIds } })
    if (paymentIds.length > 0) scopes.push({ paymentId: { in: paymentIds } })

    const client = (tx ?? this.prismaService) as unknown as {
      ledgerLine: { findMany: (args: any) => Promise<{ direction: 'DEBIT' | 'CREDIT'; amount: Prisma.Decimal }[]> }
    }
    const lines = await client.ledgerLine.findMany({
      where: {
        account: { code: 'DEPOSIT_LIABILITY' },
        entry: { status: 'POSTED' },
        OR: scopes,
      },
      select: { direction: true, amount: true },
    })

    const balance = lines.reduce(
      (sum, line) => (line.direction === 'CREDIT' ? sum.add(line.amount) : sum.sub(line.amount)),
      new Prisma.Decimal(0),
    )
    // Số dư âm nghĩa là có bút toán trùng cho cùng một khoản cọc. Im lặng ở đây là để lỗi trôi qua
    // thành một con số vô nghĩa trong báo cáo, nên nói ra.
    if (balance.lessThan(0)) {
      this.logger.warn(`Số dư cọc của reservation #${input.reservationId} đang âm (${balance.toString()}) — nghi bút toán trùng.`)
    }
    return balance
  }

  /**
   * Đơn và payment thuộc một lượt đặt bàn — phạm vi để đọc số dư cọc.
   *
   * Dùng cả `paymentId` chứ không chỉ `orderId` của dòng sổ: bút toán của đường thu tiền mặt có thể
   * chưa gắn `orderId` (xem `shared-orders.repo.ts`), lúc đó chỉ còn đường qua payment. Bút toán nhận
   * cọc VNPay thì ngược lại — payment cọc không mang `orderId`, và đơn đã bị trỏ sang payment thu hoá
   * đơn, nên chỉ dòng sổ gắn `orderId` mới tìm được nó. Phạm vi rỗng vì thế có nghĩa là "không nhìn
   * thấy sổ", không phải "chưa có cọc" (xem `deductibleReservationDeposit`).
   */
  private async depositScope(
    reservationId: number,
    tx?: Prisma.TransactionClient,
  ): Promise<{ orderIds: number[]; paymentIds: number[] }> {
    const client = (tx ?? this.prismaService) as unknown as {
      order: { findMany: (args: any) => Promise<{ id: number; paymentId: number }[]> }
      payment: { findMany: (args: any) => Promise<{ id: number }[]> }
    }
    const orders = await client.order.findMany({
      where: { reservationId },
      select: { id: true, paymentId: true },
    })
    const orderIds = orders.map((order) => order.id)
    // Payment của lượt = các Payment gắn vào đơn (`Payment.orderId`, do đường thu tiền mặt tạo) cộng
    // `Order.paymentId`. Payment cọc VNPay **không** mang `orderId`, nên sau khi hoá đơn được thu bằng
    // một Payment mới (đơn bị trỏ sang Payment đó) nó chỉ còn tìm được qua các dòng sổ của chính bút
    // toán cọc — vì thế phạm vi `orderId` bên dưới mới là đường chính, còn danh sách payment này là
    // đường phụ cho những dòng sổ cũ không gắn `orderId`.
    const payments =
      orderIds.length > 0
        ? await client.payment.findMany({ where: { orderId: { in: orderIds } }, select: { id: true } })
        : []
    return {
      orderIds,
      paymentIds: Array.from(new Set([...payments.map((payment) => payment.id), ...orders.map((order) => order.paymentId)])),
    }
  }

  /**
   * Phạt cọc khi khách huỷ / không tới, với cọc **bảo đảm** (ticket #03).
   *
   *   Nợ DEPOSIT_LIABILITY   (hết nợ khách)
   *   Có DEPOSIT_FORFEIT     (thu nhập phạt cọc)
   *
   * Không có dòng tiền nào: tiền đã vào quỹ/VNPay từ lúc khách đóng cọc, bút toán này chỉ chuyển
   * khoản nợ thành thu nhập. Vì là phạt vi phạm chứ không phải giá dịch vụ nên **không** có dòng
   * `TAX_PAYABLE`, không hoá đơn, không vào doanh thu bán hàng.
   */
  async forfeitReservationDeposit(
    input: { reservationId: number; branchId: number },
    tx?: Prisma.TransactionClient,
  ): Promise<PostEntryResult | null> {
    const amount = await this.reservationDepositLiability({ reservationId: input.reservationId }, tx)
    if (amount.lessThanOrEqualTo(0)) return null

    return this.postEntry(
      {
        branchId: input.branchId,
        refType: 'RESERVATION_DEPOSIT_FORFEIT',
        refId: input.reservationId,
        idempotencyKey: `deposit-forfeit:reservation:${input.reservationId}`,
        memo: `Phạt cọc reservation #${input.reservationId}`,
        lines: [
          { accountCode: 'DEPOSIT_LIABILITY', direction: 'DEBIT', amount },
          { accountCode: 'DEPOSIT_FORFEIT', direction: 'CREDIT', amount },
        ],
      },
      tx,
    )
  }

  /**
   * Hoàn cọc khi khách huỷ / không tới, với cọc **trả trước** (ticket #03).
   *
   *   Nợ DEPOSIT_LIABILITY   (hết nợ khách)
   *   Có VNPAY_CLEARING      (tiền rời quỹ về lại khách)
   *
   * Là bút toán đảo của lần nhận cọc, không đụng doanh thu: khoản trả trước chưa bao giờ là doanh
   * thu. Phần cọc đã tất toán vào hoá đơn thì không còn là nợ, nên số hoàn đúng bằng số dư còn
   * lại — hoá đơn nhỏ hơn cọc thì khách nhận lại đúng phần dư.
   *
   * `keySuffix` dành cho lần hoàn phát sinh **sau** lần hoàn chính của lượt (cọc VNPay về muộn sau
   * khi lượt đã huỷ): mỗi lần như thế là một khoản tiền riêng, phải có khoá riêng, nếu không bút
   * toán thứ hai sẽ bị chặn vì trùng `idempotencyKey` với số tiền khác.
   */
  async refundReservationDeposit(
    input: { reservationId: number; branchId: number; reason?: string; keySuffix?: string },
    tx?: Prisma.TransactionClient,
  ): Promise<PostEntryResult | null> {
    const amount = await this.reservationDepositLiability({ reservationId: input.reservationId }, tx)
    if (amount.lessThanOrEqualTo(0)) return null

    const entry = await this.postEntry(
      {
        branchId: input.branchId,
        refType: 'RESERVATION_DEPOSIT_REFUND',
        refId: input.reservationId,
        idempotencyKey: `deposit-refund:reservation:${input.reservationId}${input.keySuffix ?? ''}`,
        memo: input.reason ?? `Hoàn cọc reservation #${input.reservationId}`,
        lines: [
          { accountCode: 'DEPOSIT_LIABILITY', direction: 'DEBIT', amount },
          { accountCode: 'VNPAY_CLEARING', direction: 'CREDIT', amount },
        ],
      },
      tx,
    )

    await this.markDepositPaymentsRefunded({ reservationId: input.reservationId, amount, tx })
    return entry
  }

  /**
   * Đánh dấu lần thu cọc đã được hoàn — chỉ phần thực sự trả lại khách.
   *
   * Bỏ bước này thì sổ nói tiền đã về khách còn `Payment` vẫn `SUCCESS`, và lần đối soát sau sẽ đi
   * tìm một khoản tiền không còn tồn tại. Cọc đã tất toán một phần thì `Payment` chỉ
   * `PARTIALLY_REFUNDED`, không phải `REFUNDED`.
   *
   * Tiền hoàn được **chia** cho các lần thu cọc theo phần còn trống của từng payment, không cộng
   * cùng một số tiền vào tất cả: lượt đặt bàn có hai lần thu cọc mà ghi mỗi payment bằng cả số hoàn
   * là báo hai lần số tiền đã trả lại khách.
   */
  private async markDepositPaymentsRefunded({
    reservationId,
    amount,
    tx,
  }: {
    reservationId: number
    amount: Prisma.Decimal
    tx?: Prisma.TransactionClient
  }): Promise<void> {
    const { orderIds, paymentIds } = await this.depositScope(reservationId, tx)
    const client = (tx ?? this.prismaService) as unknown as {
      ledgerEntry: { findMany: (args: any) => Promise<{ refId: number }[]> }
      payment: {
        findUnique: (args: any) => Promise<{ amount: Prisma.Decimal; refundedAmount: Prisma.Decimal; status: string } | null>
        update: (args: any) => Promise<unknown>
      }
    }

    const entryFilters: Prisma.LedgerEntryWhereInput[] = []
    if (orderIds.length > 0) entryFilters.push({ lines: { some: { orderId: { in: orderIds } } } })
    if (paymentIds.length > 0) entryFilters.push({ refId: { in: paymentIds } })
    if (entryFilters.length === 0) return

    const depositEntries = await client.ledgerEntry.findMany({
      where: { refType: 'RESERVATION_DEPOSIT', status: 'POSTED', OR: entryFilters },
      select: { refId: true },
      orderBy: { id: 'asc' },
    })

    let left = amount
    for (const paymentId of Array.from(new Set(depositEntries.map((entry) => entry.refId)))) {
      if (left.lessThanOrEqualTo(0)) break
      const payment = await client.payment.findUnique({
        where: { id: paymentId },
        select: { amount: true, refundedAmount: true, status: true },
      })
      if (!payment || payment.status === PaymentStatus.REFUNDED) continue

      const taken = Prisma.Decimal.min(left, new Prisma.Decimal(payment.amount).minus(payment.refundedAmount))
      if (taken.lessThanOrEqualTo(0)) continue

      const refunded = new Prisma.Decimal(payment.refundedAmount).add(taken)
      await client.payment.update({
        where: { id: paymentId },
        data: {
          refundedAmount: refunded,
          status: refunded.greaterThanOrEqualTo(payment.amount) ? PaymentStatus.REFUNDED : PaymentStatus.PARTIALLY_REFUNDED,
        },
      })
      left = left.minus(taken)
    }
  }

  async postEntry(input: PostEntryInput, tx?: Prisma.TransactionClient): Promise<PostEntryResult> {
    this.assertInput(input)

    // Không có transaction từ nghiệp vụ -> tự mở transaction: bước DRAFT không bao giờ lộ ra ngoài,
    // và request thứ 2 sẽ bị chặn ở unique index cho tới khi request đầu commit.
    if (!tx) {
      return this.prismaService.$transaction((inner) => this.postEntry(input, inner))
    }

    const requestHash = hashEntryInput(input)
    const client = (tx ?? this.prismaService) as unknown as LedgerClient

    // Replay: đã có bút toán cho eventKey này
    const existing = await client.ledgerEntry.findUnique({
      where: { idempotencyKey: input.idempotencyKey },
      select: { id: true, requestHash: true, status: true },
    })
    if (existing) return this.replay(existing, requestHash)

    // Danh mục tài khoản: phải tồn tại, đang dùng, đúng tiền tệ
    const currency = input.currency ?? 'VND'
    const codes = Array.from(new Set(input.lines.map((line) => line.accountCode)))
    const accounts = await client.ledgerAccount.findMany({
      where: { code: { in: codes } },
      select: { id: true, code: true, isActive: true, currency: true },
    })
    const accountByCode = new Map(accounts.map((account) => [account.code, account]))

    for (const code of codes) {
      const account = accountByCode.get(code)
      if (!account || !account.isActive || account.currency !== currency) {
        throw new BadRequestException(`Tài khoản kế toán không dùng được: ${code}`)
      }
    }

    // Giữ chỗ eventKey trước khi ghi dòng: 2 request song song chỉ 1 thắng
    const claimed = await client.ledgerEntry.createMany({
      data: [
        {
          branchId: input.branchId,
          occurredAt: input.occurredAt ?? new Date(),
          refType: input.refType,
          refId: input.refId,
          memo: input.memo ?? null,
          currency,
          idempotencyKey: input.idempotencyKey,
          requestHash,
          status: 'DRAFT',
          reversalOfId: input.reversalOfId ?? null,
        },
      ],
      skipDuplicates: true,
    })

    if (claimed.count === 0) {
      const winner = await client.ledgerEntry.findUnique({
        where: { idempotencyKey: input.idempotencyKey },
        select: { id: true, requestHash: true, status: true },
      })
      if (!winner) throw new ConflictException('Error.LedgerEventKeyNotHeld')
      return this.replay(winner, requestHash)
    }

    const entry = await client.ledgerEntry.findUnique({
      where: { idempotencyKey: input.idempotencyKey },
      select: { id: true, requestHash: true, status: true },
    })
    if (!entry) throw new ConflictException('Error.LedgerEntryNotCreated')

    await client.ledgerLine.createMany({
      data: input.lines.map((line) => ({
        entryId: entry.id,
        accountId: accountByCode.get(line.accountCode)!.id,
        direction: line.direction,
        amount: new Prisma.Decimal(line.amount).toDecimalPlaces(2),
        currency,
        orderId: line.orderId ?? null,
        paymentId: line.paymentId ?? null,
      })),
    })

    const posted = await client.ledgerEntry.updateMany({
      where: { id: entry.id, status: 'DRAFT' },
      data: { status: 'POSTED', postedAt: new Date() },
    })
    if (posted.count !== 1) throw new ConflictException('Error.LedgerEntryChangedWhilePosting')

    return { id: entry.id, created: true }
  }

  private replay(
    entry: { id: number; requestHash: string; status: string },
    requestHash: string,
  ): PostEntryResult {
    if (entry.status !== 'POSTED' || entry.requestHash !== requestHash) {
      throw new ConflictException(
        `Bút toán ${entry.id}: eventKey đã dùng cho nội dung khác (hoặc chưa POSTED). Không ghi đè.`,
      )
    }
    return { id: entry.id, created: false }
  }

  private assertInput(input: PostEntryInput): void {
    const currency = input.currency ?? 'VND'

    if (
      currency !== 'VND' ||
      !input.idempotencyKey?.trim() ||
      input.idempotencyKey.length > MAX_KEY_LENGTH ||
      (input.memo && input.memo.length > MAX_MEMO_LENGTH) ||
      !Number.isInteger(input.branchId) ||
      !Number.isInteger(input.refId) ||
      (input.occurredAt && Number.isNaN(input.occurredAt.getTime())) ||
      input.lines.length < 2
    ) {
      throw new BadRequestException('Error.InvalidLedgerEntry')
    }

    // Bất biến Σ Nợ = Σ Có + tiền > 0 (ném lỗi trước khi chạm DB)
    checkBalanced(input.lines as LedgerLineLike[])

    /*
     * Ngưỡng lưu là ĐỒNG NGUYÊN, không phải `Decimal(14,2)` như khai báo cột: migration
     * `ledger_two_phase` đặt `CHECK (amount > 0 AND amount = round(amount))`.
     *
     * Vì sao phải chặn ở đây thay vì để DB làm: một bút toán lẻ 100,50 / 100,50 cân ở hai chữ số nên
     * lọt qua phép kiểm cân, rồi chết ở ràng buộc CHECK và người dùng nhận lỗi 500 "máy chủ" cho một
     * dữ liệu mà hệ thống thừa sức nói rõ. Chặn trước biến 500 thành 400 kèm lý do cụ thể.
     *
     * Vì sao là "cả dòng phải nguyên" chứ không "làm tròn rồi kiểm lại": tự làm tròn hộ là bịa số vào
     * sổ — phần lẻ thuộc tài khoản nào là việc của người lập bút toán. Đồng thời, khi mọi dòng đã là
     * số nguyên thì phép kiểm cân phía trên (chạy trên số chính xác) là ĐỦ: không còn chỗ cho việc
     * "cân trước làm tròn, lệch sau làm tròn" (250 dòng Nợ 1,004 với một dòng Có 251 từng ghi xuống
     * thành Nợ 250 / Có 251). Một ngưỡng duy nhất, trùng đúng ràng buộc DB.
     */
    input.lines.forEach((line) => {
      const amount = new Prisma.Decimal(line.amount)
      if (!amount.equals(amount.toDecimalPlaces(0))) {
        throw new BadRequestException('Error.LedgerAmountNotWholeDong')
      }
    })
  }
}

export { isUniqueViolation as isLedgerUniqueViolation }
