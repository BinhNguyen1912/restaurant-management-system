import { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import request from 'supertest'
import { AppModule } from '../src/app.module'
import { PrismaService } from '../src/shared/service/prisma.service'
import { LedgerPostingService } from '../src/shared/service/ledger-posting.service'
import { aggregateSummaries } from '../src/routes/reports/revenue-summary'
import { purgeAppendOnly } from './helpers/purge-append-only'

/**
 * Tiền cọc của lượt đặt bàn khi khách bỏ quán (ticket #03 / plan §F1 lát cắt 3).
 *
 * Hai nghiệp vụ khác nhau, hai cách ghi khác nhau, và cùng một câu hỏi: **sổ có cân không, và
 * doanh thu bán hàng có bị đội lên không**. Test dựng cọc bằng đúng đường ghi sổ thật
 * (`LedgerPostingService`), rồi bấm đúng route nghiệp vụ của lễ tân — không tự tay ghi bút toán
 * phạt cọc để rồi kiểm chính cái mình vừa viết.
 */
describe('Tiền cọc khi huỷ / không tới: phạt cọc và hoàn cọc (e2e)', () => {
  let app: INestApplication
  let prisma: PrismaService
  let ledgerPosting: LedgerPostingService
  let token: string
  let adminUserId: number
  const createdTableIds: number[] = []
  const createdReservationIds: number[] = []
  const createdOrderIds: number[] = []
  const createdPaymentIds: number[] = []
  const createdEntryIds: number[] = []

  const api = () => request(app.getHttpServer())
  const auth = () => ({ Authorization: `Bearer ${token}` })
  const DEPOSIT = 300_000

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile()
    app = moduleRef.createNestApplication()
    await app.init()
    prisma = app.get(PrismaService)
    ledgerPosting = app.get(LedgerPostingService)
    const login = await api().post('/auth/login').send({ email: 'admin@order.com', password: '123456' })
    token = login.body.accessToken
    adminUserId = login.body.userId ?? (await prisma.user.findFirstOrThrow({ where: { email: 'admin@order.com' } })).id
  })

  afterAll(async () => {
    if (createdOrderIds.length) await prisma.order.deleteMany({ where: { id: { in: createdOrderIds } } })
    if (createdPaymentIds.length) await prisma.payment.deleteMany({ where: { id: { in: createdPaymentIds } } })
    if (createdReservationIds.length)
      await prisma.reservation.deleteMany({ where: { id: { in: createdReservationIds } } })
    if (createdTableIds.length) {
      await prisma.guest.deleteMany({ where: { tableNodeId: { in: createdTableIds } } })
      await prisma.tableNode.deleteMany({ where: { id: { in: createdTableIds } } })
    }
    if (createdEntryIds.length) {
      // Sổ là append-only ở tầng DB: xoá phải mở cờ trong đúng transaction (xem helper)
      await purgeAppendOnly(prisma, (tx) => tx.ledgerEntry.deleteMany({ where: { id: { in: createdEntryIds } } }))
    }
    await app.close()
  })

  const makeTable = async () => {
    const area = await prisma.area.findFirstOrThrow({ where: { deletedAt: null }, orderBy: { id: 'asc' } })
    const table = await prisma.tableNode.create({
      data: {
        name: `e2e cọc ${Date.now()}-${Math.round(Math.random() * 1000)}`,
        seats: 4,
        type: 'TABLE',
        status: 'AVAILABLE',
        positionX: 0,
        positionY: 0,
        width: 60,
        height: 60,
        imageUrl: '',
        areaId: area.id,
        branchId: area.branchId,
        token: `e2etokencoc${Date.now()}${Math.round(Math.random() * 1000)}`,
      },
    })
    createdTableIds.push(table.id)
    return table
  }

  /**
   * Lượt đặt bàn đã nhận cọc: bàn + lượt + đơn đặt món trước + `Payment` + bút toán nhận cọc — đúng
   * hình dạng mà luồng VNPay để lại (Nợ VNPAY_CLEARING / Có DEPOSIT_LIABILITY).
   */
  const seedDeposit = async ({ kind }: { kind: 'SECURITY' | 'PREPAYMENT' }) => {
    const table = await makeTable()
    const reservation = await prisma.reservation.create({
      data: {
        userId: adminUserId,
        customerName: 'Khách cọc E2E',
        customerPhone: '0900000000',
        guestCount: 2,
        reservationTime: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000),
        hasPreOrder: true,
        status: 'DEPOSITED',
        depositAmount: DEPOSIT,
        depositPercent: 30,
        depositKind: kind,
        tableNodeId: table.id,
        branchId: table.branchId,
      },
    })
    createdReservationIds.push(reservation.id)

    const payment = await prisma.payment.create({
      data: {
        amount: DEPOSIT,
        method: 'VNPAY',
        status: 'SUCCESS',
        paidAt: new Date(),
        branchId: table.branchId,
      },
    })
    createdPaymentIds.push(payment.id)

    const order = await prisma.order.create({
      data: {
        paymentId: payment.id,
        status: 'PENDING',
        branchId: table.branchId,
        reservationId: reservation.id,
        tableNodeId: table.id,
        userId: adminUserId,
        grandTotal: DEPOSIT,
        subtotal: DEPOSIT,
      },
    })
    createdOrderIds.push(order.id)

    const entry = await ledgerPosting.postEntry({
      branchId: table.branchId,
      refType: 'RESERVATION_DEPOSIT',
      refId: payment.id,
      idempotencyKey: `e2e:deposit:${payment.id}`,
      memo: `Cọc VNPay reservation #${reservation.id}`,
      lines: [
        { accountCode: 'VNPAY_CLEARING', direction: 'DEBIT', amount: DEPOSIT, orderId: order.id, paymentId: payment.id },
        { accountCode: 'DEPOSIT_LIABILITY', direction: 'CREDIT', amount: DEPOSIT, orderId: order.id, paymentId: payment.id },
      ],
    })
    createdEntryIds.push(entry.id)

    return { table, reservation, order, payment }
  }

  const act = (reservationId: number, action: 'cancel' | 'check-in' | 'no-show') =>
    api().post(`/reservation/${reservationId}/${action}`).set(auth())

  const entryOf = async (
    refType: 'RESERVATION_DEPOSIT_FORFEIT' | 'RESERVATION_DEPOSIT_REFUND',
    refId: number,
  ) =>
    prisma.ledgerEntry.findFirst({
      where: { refType, refId },
      include: { lines: { include: { account: true } } },
    })

  const liability = (seed: { reservation: { id: number }; order: { id: number } }) =>
    ledgerPosting.reservationDepositLiability({ reservationId: seed.reservation.id, orderIds: [seed.order.id] })

  /** dòng sổ thật của các bút toán này, đưa qua đúng hàm gộp của báo cáo doanh thu */
  const reportCell = async (entryIds: number[]) => {
    const entries = await prisma.ledgerEntry.findMany({
      where: { id: { in: entryIds } },
      include: { lines: { include: { account: true } } },
    })
    const rows = entries.flatMap((entry) =>
      entry.lines.map((line) => ({
        branchId: entry.branchId,
        occurredAt: entry.occurredAt,
        refType: entry.refType as string,
        refId: entry.refId,
        accountCode: line.account.code,
        direction: line.direction,
        amount: line.amount,
      })),
    )
    return aggregateSummaries(rows)[0]
  }

  it('cọc bảo đảm + khách huỷ: mất cọc, ghi phạt cọc — không thuế, không doanh thu', async () => {
    const seed = await seedDeposit({ kind: 'SECURITY' })
    expect((await liability(seed)).toNumber()).toBe(DEPOSIT)

    await act(seed.reservation.id, 'cancel').expect(201)

    const entry = await entryOf('RESERVATION_DEPOSIT_FORFEIT', seed.reservation.id)
    expect(entry).not.toBeNull()
    const lines = entry!.lines
    expect(lines).toHaveLength(2)

    const debit = lines.find((line) => line.direction === 'DEBIT')!
    const credit = lines.find((line) => line.direction === 'CREDIT')!
    expect(debit.account.code).toBe('DEPOSIT_LIABILITY')
    expect(credit.account.code).toBe('DEPOSIT_FORFEIT')
    expect(debit.amount.toNumber()).toBe(DEPOSIT)
    expect(credit.amount.toNumber()).toBe(DEPOSIT)

    // phạt vi phạm, không phải bán hàng: không có dòng thuế nào để xuất hoá đơn/GTGT
    expect(lines.some((line) => line.account.code === 'TAX_PAYABLE')).toBe(false)
    // hết nợ khách: khoản cọc không còn treo ở 331/người mua trả tiền trước
    expect((await liability(seed)).toNumber()).toBe(0)

    // và báo cáo doanh thu không cộng nó vào cột nào
    const cell = await reportCell([entry!.id])
    expect(cell.net.toNumber()).toBe(0)
    expect(cell.gross.toNumber()).toBe(0)
    expect(cell.tax.toNumber()).toBe(0)
    expect(cell.cashIn.toNumber()).toBe(0)
    expect(cell.vnpayIn.toNumber()).toBe(0)
  })

  it('cọc bảo đảm + khách không tới: cùng một luật, cũng là phạt cọc', async () => {
    const seed = await seedDeposit({ kind: 'SECURITY' })

    await act(seed.reservation.id, 'no-show').expect(201)

    const entry = await entryOf('RESERVATION_DEPOSIT_FORFEIT', seed.reservation.id)
    expect(entry).not.toBeNull()
    expect(entry!.lines.find((line) => line.account.code === 'DEPOSIT_FORFEIT')!.amount.toNumber()).toBe(DEPOSIT)
    expect((await liability(seed)).toNumber()).toBe(0)
  })

  it('cọc trả trước + khách huỷ: hoàn tiền, và Payment phải nói đã hoàn', async () => {
    const seed = await seedDeposit({ kind: 'PREPAYMENT' })

    await act(seed.reservation.id, 'cancel').expect(201)

    const entry = await entryOf('RESERVATION_DEPOSIT_REFUND', seed.reservation.id)
    expect(entry).not.toBeNull()
    const lines = entry!.lines

    // đảo đúng lần nhận cọc: nợ khách hết, tiền rời quỹ VNPay
    expect(lines.find((line) => line.direction === 'DEBIT')!.account.code).toBe('DEPOSIT_LIABILITY')
    const outflow = lines.find((line) => line.direction === 'CREDIT')!
    expect(outflow.account.code).toBe('VNPAY_CLEARING')
    expect(outflow.amount.toNumber()).toBe(DEPOSIT)
    expect(lines.some((line) => line.account.code === 'DEPOSIT_FORFEIT')).toBe(false)
    expect((await liability(seed)).toNumber()).toBe(0)

    const payment = await prisma.payment.findUniqueOrThrow({ where: { id: seed.payment.id } })
    expect(payment.status).toBe('REFUNDED')
    expect(payment.refundedAmount.toNumber()).toBe(DEPOSIT)

    const cell = await reportCell([entry!.id])
    expect(cell.net.toNumber()).toBe(0)
    expect(cell.refund.toNumber()).toBe(0)
  })

  it('huỷ sau khi đã cho khách vào bàn và đã tất toán cọc: không sinh bút toán thứ hai', async () => {
    const seed = await seedDeposit({ kind: 'SECURITY' })

    // khách trả nốt hoá đơn: cọc chuyển thành doanh thu (bút toán tất toán có sẵn)
    const settled = await ledgerPosting.settleReservationDeposit({
      reservationId: seed.reservation.id,
      grandTotal: DEPOSIT,
      branchId: seed.table.branchId,
      orderId: seed.order.id,
    })
    expect(settled).not.toBeNull()
    createdEntryIds.push(settled!.id)
    expect((await liability(seed)).toNumber()).toBe(0)

    await act(seed.reservation.id, 'check-in').expect(201)
    await act(seed.reservation.id, 'cancel').expect(201)

    // tiền cọc đã là doanh thu từ trước: không phạt, không hoàn, không đảo bút toán tất toán
    expect(await entryOf('RESERVATION_DEPOSIT_FORFEIT', seed.reservation.id)).toBeNull()
    expect(await entryOf('RESERVATION_DEPOSIT_REFUND', seed.reservation.id)).toBeNull()
    const settledEntry = await prisma.ledgerEntry.findUniqueOrThrow({ where: { id: settled!.id } })
    expect(settledEntry.status).toBe('POSTED')
    expect((await liability(seed)).toNumber()).toBe(0)
  })

  it('bấm huỷ hai lần chỉ có một bút toán phạt cọc', async () => {
    const seed = await seedDeposit({ kind: 'SECURITY' })

    await act(seed.reservation.id, 'cancel').expect(201)
    // lượt đã ở trạng thái cuối: lần thứ hai bị ma trận trạng thái từ chối, không ghi gì thêm
    await act(seed.reservation.id, 'cancel').expect(400)

    const entries = await prisma.ledgerEntry.findMany({
      where: { refType: 'RESERVATION_DEPOSIT_FORFEIT', refId: seed.reservation.id },
    })
    expect(entries).toHaveLength(1)
  })
})
