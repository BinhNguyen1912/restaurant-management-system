import { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import request from 'supertest'
import { AppModule } from '../src/app.module'
import { PrismaService } from '../src/shared/service/prisma.service'
import { LedgerPostingService } from '../src/shared/service/ledger-posting.service'
import { ReservationPaymentHandler } from '../src/shared/handler/ReservationPayment.handler'
import { OrdersRepo } from '../src/routes/orders/orders.repo'
import { aggregateSummaries } from '../src/routes/reports/revenue-summary'
import { purgeAppendOnly } from './helpers/purge-append-only'

/**
 * Tiền cọc của lượt đặt bàn khi khách bỏ quán (ticket #03 / plan §F1 lát cắt 3).
 *
 * Hai nghiệp vụ khác nhau, hai cách ghi khác nhau, và cùng một câu hỏi: **sổ có cân không, và
 * doanh thu bán hàng có bị đội lên không**. Test dựng cọc bằng đúng đường ghi sổ thật
 * (`LedgerPostingService`), rồi bấm đúng route nghiệp vụ của lễ tân — không tự tay ghi bút toán
 * phạt cọc để rồi kiểm chính cái mình vừa viết.
 *
 * Ba ca cuối canh đúng chỗ tiền có thể bị ghi hai lần: tất toán sau khi đã phạt, cọc về muộn sau khi
 * lượt đã đóng, và thu tiền mặt cho đơn có cọc đã bị phạt.
 */
describe('Tiền cọc khi huỷ / không tới: phạt cọc và hoàn cọc (e2e)', () => {
  let app: INestApplication
  let prisma: PrismaService
  let ledgerPosting: LedgerPostingService
  let reservationPaymentHandler: ReservationPaymentHandler
  let ordersRepo: OrdersRepo
  let token: string
  let adminUserId: number
  const createdTableIds: number[] = []
  const createdReservationIds: number[] = []
  const createdOrderIds: number[] = []
  const createdPaymentIds: number[] = []
  const createdGuestIds: number[] = []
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
    reservationPaymentHandler = app.get(ReservationPaymentHandler)
    ordersRepo = app.get(OrdersRepo)
    const login = await api().post('/auth/login').send({ email: 'admin@order.com', password: '123456' })
    token = login.body.accessToken
    adminUserId = login.body.userId ?? (await prisma.user.findFirstOrThrow({ where: { email: 'admin@order.com' } })).id
  })

  afterAll(async () => {
    // Bút toán: dọn cả những bút toán do route/handler sinh ra, không chỉ những cái test tự ghi —
    // sổ dùng chung giữa các suite, sót lại là báo cáo của suite khác đọc phải rác này.
    const touchedEntries = await prisma.ledgerEntry.findMany({
      where: {
        OR: [
          { lines: { some: { orderId: { in: createdOrderIds } } } },
          {
            refType: { in: ['RESERVATION_DEPOSIT_FORFEIT', 'RESERVATION_DEPOSIT_REFUND', 'DEPOSIT_SETTLED'] },
            refId: { in: createdReservationIds },
          },
        ],
      },
      select: { id: true },
    })
    const entryIds = Array.from(new Set([...createdEntryIds, ...touchedEntries.map((entry) => entry.id)]))
    if (entryIds.length) {
      await purgeAppendOnly(prisma, (tx) => tx.ledgerEntry.deleteMany({ where: { id: { in: entryIds } } }))
    }

    const extraPayments = await prisma.payment.findMany({
      where: { orderId: { in: createdOrderIds } },
      select: { id: true },
    })
    if (createdOrderIds.length) await prisma.order.deleteMany({ where: { id: { in: createdOrderIds } } })
    const paymentIds = Array.from(new Set([...createdPaymentIds, ...extraPayments.map((payment) => payment.id)]))
    if (paymentIds.length) await prisma.payment.deleteMany({ where: { id: { in: paymentIds } } })
    if (createdReservationIds.length)
      await prisma.reservation.deleteMany({ where: { id: { in: createdReservationIds } } })
    if (createdGuestIds.length) await prisma.guest.deleteMany({ where: { id: { in: createdGuestIds } } })
    if (createdTableIds.length) {
      await prisma.guest.deleteMany({ where: { tableNodeId: { in: createdTableIds } } })
      await prisma.tableNode.deleteMany({ where: { id: { in: createdTableIds } } })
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
  const seedDeposit = async ({
    kind,
    status = 'DEPOSITED',
    withGuest = false,
  }: {
    kind: 'SECURITY' | 'PREPAYMENT'
    status?: 'DEPOSITED' | 'CANCELLED' | 'CONFIRMED'
    withGuest?: boolean
  }) => {
    const table = await makeTable()
    const reservation = await prisma.reservation.create({
      data: {
        userId: adminUserId,
        customerName: 'Khách cọc E2E',
        customerPhone: '0900000000',
        guestCount: 2,
        reservationTime: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000),
        hasPreOrder: true,
        status,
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

    let guestId: number | undefined
    if (withGuest) {
      const guest = await prisma.guest.create({ data: { name: 'Khách lẻ E2E', tableNodeId: table.id } })
      createdGuestIds.push(guest.id)
      guestId = guest.id
    }

    const order = await prisma.order.create({
      data: {
        paymentId: payment.id,
        status: 'PENDING',
        branchId: table.branchId,
        reservationId: reservation.id,
        tableNodeId: table.id,
        guestId: guestId ?? null,
        userId: withGuest ? null : adminUserId,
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

    return { table, reservation, order, payment, guestId }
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

  const liability = (seed: { reservation: { id: number } }) =>
    ledgerPosting.reservationDepositLiability({ reservationId: seed.reservation.id })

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

  it('tất toán sau khi đã phạt cọc: không ghi thêm, quỹ cọc không xuống âm', async () => {
    const seed = await seedDeposit({ kind: 'SECURITY' })

    await act(seed.reservation.id, 'cancel').expect(201)
    expect((await liability(seed)).toNumber()).toBe(0)

    // lượt đã huỷ mà đơn vẫn bị thu tiền (đường VNPay tất toán cọc gọi đúng hàm này): cọc không còn
    // trên sổ nên không được biến thành doanh thu lần nữa, cũng không được đẩy nợ khách xuống âm
    const late = await ledgerPosting.settleReservationDeposit({
      reservationId: seed.reservation.id,
      grandTotal: DEPOSIT,
      branchId: seed.table.branchId,
      orderId: seed.order.id,
    })
    expect(late).toBeNull()
    expect(await prisma.ledgerEntry.findFirst({ where: { refType: 'DEPOSIT_SETTLED', refId: seed.reservation.id } })).toBeNull()
    expect((await liability(seed)).toNumber()).toBe(0)
  })

  it('thu tiền mặt cho đơn có cọc đã bị phạt: thu đủ hoá đơn, không trừ cọc', async () => {
    const seed = await seedDeposit({ kind: 'SECURITY', withGuest: true })
    await act(seed.reservation.id, 'cancel').expect(201)
    expect((await liability(seed)).toNumber()).toBe(0)

    await ordersRepo.payOrdersByGuest({ guestId: seed.guestId!, updatedById: adminUserId })

    // cọc đã là phạt cọc nên không còn là tiền đã trả cho hoá đơn này: khách trả đủ
    const fresh = await prisma.payment.findMany({ where: { orderId: seed.order.id, id: { not: seed.payment.id } } })
    expect(fresh).toHaveLength(1)
    expect(fresh[0].amount.toNumber()).toBe(DEPOSIT)
    // đơn phải trỏ tới Payment của lần thu này: báo cáo doanh thu ghép đơn với bút toán theo
    // `Order.paymentId`, lệch là mất chiết khấu của đơn trong báo cáo
    const paidOrder = await prisma.order.findUniqueOrThrow({ where: { id: seed.order.id } })
    expect(paidOrder.paymentId).toBe(fresh[0].id)

    const cashEntry = await prisma.ledgerEntry.findFirst({
      where: { refType: 'ORDER_PAID_CASH', lines: { some: { orderId: seed.order.id } } },
      include: { lines: { include: { account: true } } },
    })
    expect(cashEntry).not.toBeNull()
    // không có dòng Nợ DEPOSIT_LIABILITY nào: tất toán lại lần nữa là ghi hai lần cho một khoản tiền
    expect(cashEntry!.lines.some((line) => line.account.code === 'DEPOSIT_LIABILITY')).toBe(false)
    expect(cashEntry!.lines.find((line) => line.account.code === 'CASH')!.amount.toNumber()).toBe(DEPOSIT)
    expect((await liability(seed)).toNumber()).toBe(0)
  })

  it('cọc VNPay về muộn sau khi lượt đã huỷ: hoàn lại cho khách, không treo nợ', async () => {
    const seed = await seedDeposit({ kind: 'SECURITY', status: 'CANCELLED' })
    // cọc vừa vào sổ (bút toán của vnpay.service chạy TRƯỚC handler) và chưa ai xử lý
    expect((await liability(seed)).toNumber()).toBe(DEPOSIT)

    await prisma.$transaction(async (tx) => {
      await reservationPaymentHandler.handleSuccess({
        orders: [seed.order],
        vnpTxnRef: `e2e-late-${seed.reservation.id}`,
        amount: DEPOSIT,
        tx,
      })
    })

    const entry = await entryOf('RESERVATION_DEPOSIT_REFUND', seed.reservation.id)
    expect(entry).not.toBeNull()
    expect(entry!.memo).toContain('về muộn')
    expect((await liability(seed)).toNumber()).toBe(0)

    const payment = await prisma.payment.findUniqueOrThrow({ where: { id: seed.payment.id } })
    expect(payment.status).toBe('REFUNDED')
  })

  it('cọc về khi lượt đã được xác nhận: giữ nguyên cọc, không hoàn', async () => {
    // lễ tân xác nhận trong lúc khách còn đang ở trang VNPay: lượt KHÔNG còn chờ cọc nhưng vẫn sống
    const seed = await seedDeposit({ kind: 'SECURITY', status: 'CONFIRMED' })
    expect((await liability(seed)).toNumber()).toBe(DEPOSIT)

    await prisma.$transaction(async (tx) => {
      await reservationPaymentHandler.handleSuccess({
        orders: [seed.order],
        vnpTxnRef: `e2e-live-${seed.reservation.id}`,
        amount: DEPOSIT,
        tx,
      })
    })

    // không hoàn: bàn vẫn đang giữ cho khách, tiền cọc vẫn là tiền quán giữ hộ
    expect(await entryOf('RESERVATION_DEPOSIT_REFUND', seed.reservation.id)).toBeNull()
    expect((await liability(seed)).toNumber()).toBe(DEPOSIT)
    const payment = await prisma.payment.findUniqueOrThrow({ where: { id: seed.payment.id } })
    expect(payment.status).toBe('SUCCESS')
    // và không phần nào của khoản cọc bị đánh dấu đã trả lại
    expect(payment.refundedAmount.toNumber()).toBe(0)
  })

  it('gọi hoàn cọc hai lần: lần thứ hai không hoàn thêm, tiền hoàn không cộng dồn', async () => {
    const seed = await seedDeposit({ kind: 'PREPAYMENT', status: 'CANCELLED' })

    const first = await ledgerPosting.refundReservationDeposit({
      reservationId: seed.reservation.id,
      branchId: seed.table.branchId,
      keySuffix: ':txn:e2e-dup',
    })
    const second = await ledgerPosting.refundReservationDeposit({
      reservationId: seed.reservation.id,
      branchId: seed.table.branchId,
      keySuffix: ':txn:e2e-dup',
    })

    expect(first).not.toBeNull()
    expect(second).toBeNull()
    const entries = await prisma.ledgerEntry.findMany({
      where: { refType: 'RESERVATION_DEPOSIT_REFUND', refId: seed.reservation.id },
    })
    expect(entries).toHaveLength(1)
    const payment = await prisma.payment.findUniqueOrThrow({ where: { id: seed.payment.id } })
    expect(payment.refundedAmount.toNumber()).toBe(DEPOSIT)
  })

  it('hai giao dịch cọc khác nhau về sau khi lượt đã đóng: hoàn hai lần, không đụng khoá của nhau', async () => {
    const seed = await seedDeposit({ kind: 'PREPAYMENT', status: 'CANCELLED' })

    await prisma.$transaction(async (tx) => {
      await reservationPaymentHandler.handleSuccess({
        orders: [seed.order],
        vnpTxnRef: `e2e-late-a-${seed.reservation.id}`,
        amount: DEPOSIT,
        tx,
      })
    })

    // giao dịch thứ hai của cùng lượt: một lần thu cọc nữa về muộn
    const secondPayment = await prisma.payment.create({
      data: {
        amount: DEPOSIT,
        method: 'VNPAY',
        status: 'SUCCESS',
        paidAt: new Date(),
        branchId: seed.table.branchId,
        orderId: seed.order.id,
        transactionId: `e2e-late-b-${seed.reservation.id}`,
      },
    })
    createdPaymentIds.push(secondPayment.id)
    const secondReceipt = await ledgerPosting.postEntry({
      branchId: seed.table.branchId,
      refType: 'RESERVATION_DEPOSIT',
      refId: secondPayment.id,
      idempotencyKey: `e2e:deposit:${secondPayment.id}`,
      memo: `Cọc VNPay lần hai reservation #${seed.reservation.id}`,
      lines: [
        { accountCode: 'VNPAY_CLEARING', direction: 'DEBIT', amount: DEPOSIT, orderId: seed.order.id, paymentId: secondPayment.id },
        { accountCode: 'DEPOSIT_LIABILITY', direction: 'CREDIT', amount: DEPOSIT, orderId: seed.order.id, paymentId: secondPayment.id },
      ],
    })
    createdEntryIds.push(secondReceipt.id)

    // khoá idempotent theo mã giao dịch: giao dịch khác thì bút toán khác, không ném 409 vì trùng khoá
    await prisma.$transaction(async (tx) => {
      await reservationPaymentHandler.handleSuccess({
        orders: [seed.order],
        vnpTxnRef: `e2e-late-b-${seed.reservation.id}`,
        amount: DEPOSIT,
        tx,
      })
    })

    const entries = await prisma.ledgerEntry.findMany({
      where: { refType: 'RESERVATION_DEPOSIT_REFUND', refId: seed.reservation.id },
    })
    expect(entries).toHaveLength(2)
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

  it('hoàn cọc sau khi đã phạt: không ghi bút toán, và Payment không bị đánh dấu đã hoàn', async () => {
    const seed = await seedDeposit({ kind: 'SECURITY' })
    await act(seed.reservation.id, 'cancel').expect(201)

    // Sổ đã hết nợ cọc nên không còn gì để hoàn. Điều tệ hơn việc ghi thừa là `Payment` bị đánh
    // `REFUNDED` mà sổ không có bút toán nào: chứng từ và sổ nói hai chuyện khác nhau, và lần đối
    // soát sau đi tìm một khoản tiền chưa từng rời quỹ.
    const refund = await ledgerPosting.refundReservationDeposit({
      reservationId: seed.reservation.id,
      branchId: seed.table.branchId,
      keySuffix: ':txn:after-forfeit',
    })
    expect(refund).toBeNull()

    const refundEntries = await prisma.ledgerEntry.findMany({
      where: { refType: 'RESERVATION_DEPOSIT_REFUND', refId: seed.reservation.id },
    })
    expect(refundEntries).toHaveLength(0)

    const payment = await prisma.payment.findUniqueOrThrow({ where: { id: seed.payment.id } })
    expect(payment.status).toBe('SUCCESS')
    expect(payment.refundedAmount.toNumber()).toBe(0)
  })

  it('huỷ một lượt không đụng cọc của lượt khác', async () => {
    // Phạm vi số dư cọc là một câu truy vấn `IN (...)`: sai một khoá là nó gom cọc của cả chi nhánh,
    // và triệu chứng không phải "báo cáo lệch" mà là phạt/hoàn tiền của người khác.
    const first = await seedDeposit({ kind: 'SECURITY' })
    const second = await seedDeposit({ kind: 'SECURITY' })

    await act(first.reservation.id, 'cancel').expect(201)

    const forfeit = await entryOf('RESERVATION_DEPOSIT_FORFEIT', first.reservation.id)
    expect(forfeit?.lines.find((line) => line.account.code === 'DEPOSIT_FORFEIT')?.amount.toNumber()).toBe(DEPOSIT)
    expect((await liability(first)).toNumber()).toBe(0)

    expect(await entryOf('RESERVATION_DEPOSIT_FORFEIT', second.reservation.id)).toBeNull()
    expect(await entryOf('RESERVATION_DEPOSIT_REFUND', second.reservation.id)).toBeNull()
    expect((await liability(second)).toNumber()).toBe(DEPOSIT)

    const secondPayment = await prisma.payment.findUniqueOrThrow({ where: { id: second.payment.id } })
    expect(secondPayment.status).toBe('SUCCESS')
    expect(secondPayment.refundedAmount.toNumber()).toBe(0)
  })

  it('cọc đã tất toán một phần: hoàn đúng phần dư, Payment chỉ PARTIALLY_REFUNDED', async () => {
    const seed = await seedDeposit({ kind: 'PREPAYMENT' })

    // hoá đơn nhỏ hơn cọc: chỉ phần dùng được chuyển thành doanh thu
    const settled = await ledgerPosting.settleReservationDeposit({
      reservationId: seed.reservation.id,
      grandTotal: 100_000,
      branchId: seed.table.branchId,
      orderId: seed.order.id,
    })
    expect(settled).not.toBeNull()
    expect((await liability(seed)).toNumber()).toBe(DEPOSIT - 100_000)

    await act(seed.reservation.id, 'cancel').expect(201)

    const entry = await entryOf('RESERVATION_DEPOSIT_REFUND', seed.reservation.id)
    expect(entry!.lines.find((line) => line.direction === 'DEBIT')!.amount.toNumber()).toBe(DEPOSIT - 100_000)

    const payment = await prisma.payment.findUniqueOrThrow({ where: { id: seed.payment.id } })
    expect(payment.status).toBe('PARTIALLY_REFUNDED')
    expect(payment.refundedAmount.toNumber()).toBe(DEPOSIT - 100_000)
    expect((await liability(seed)).toNumber()).toBe(0)
  })

  it('cọc không gắn được vào đơn nào: không trừ theo cột depositAmount, thu đủ hoá đơn', async () => {
    const table = await makeTable()
    const reservation = await prisma.reservation.create({
      data: {
        userId: adminUserId,
        customerName: 'Khách cọc lạc E2E',
        customerPhone: '0900000001',
        guestCount: 2,
        reservationTime: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000),
        hasPreOrder: true,
        status: 'DEPOSITED',
        depositAmount: DEPOSIT,
        depositPercent: 30,
        depositKind: 'SECURITY',
        tableNodeId: table.id,
        branchId: table.branchId,
      },
    })
    createdReservationIds.push(reservation.id)

    // Bút toán nhận cọc có thật, nhưng chỉ gắn `paymentId`: đơn của lượt không còn (hoặc chưa từng
    // có), nên phạm vi đọc sổ của lượt này rỗng.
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
    const entry = await ledgerPosting.postEntry({
      branchId: table.branchId,
      refType: 'RESERVATION_DEPOSIT',
      refId: payment.id,
      idempotencyKey: `e2e:deposit-detached:${payment.id}`,
      memo: `Cọc VNPay reservation #${reservation.id} (không gắn đơn)`,
      lines: [
        { accountCode: 'VNPAY_CLEARING', direction: 'DEBIT', amount: DEPOSIT, paymentId: payment.id },
        { accountCode: 'DEPOSIT_LIABILITY', direction: 'CREDIT', amount: DEPOSIT, paymentId: payment.id },
      ],
    })
    createdEntryIds.push(entry.id)

    // Không nhìn được sổ thì không được đoán theo cột: cọc này có thể đã bị phạt hoặc đã tất toán,
    // trừ lại là ghi doanh thu hai lần cho cùng một khoản tiền.
    const deductible = await ledgerPosting.deductibleReservationDeposit({
      reservationId: reservation.id,
      depositAmount: DEPOSIT,
      grandTotal: 500_000,
    })
    expect(deductible.toNumber()).toBe(0)
  })
})
