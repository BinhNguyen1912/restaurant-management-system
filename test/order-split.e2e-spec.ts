import { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import request from 'supertest'

import { AppModule } from '../src/app.module'
import { PrismaService } from '../src/shared/service/prisma.service'
import { computeOrderMoney } from '../src/shared/service/order-money'
import { removeBranches } from './helpers/remove-branches'

/**
 * Tách hoá đơn (ticket #05, F4). Điều phải chứng minh:
 *
 *  - **Σ các phần = hoá đơn gốc tới từng đồng**, kể cả đơn trộn mức VAT — đây là ca đã từng lệch
 *    1 đồng (`docs/prod-readiness-plan.md` §0.1 #50), nên test đối chiếu TỔNG chứ không chỉ từng phần;
 *  - mỗi phần một khoản thu riêng (mỗi đơn một `Payment`), thu đủ thì đơn PAID và **sổ cân**;
 *  - thu một phần hai lần: lần sau 409, không sinh thêm tiền và không sinh thêm bút toán;
 *  - đơn đã thu đồng nào (kể cả cọc) thì không tách; đơn đã cấp phiếu thì không tách;
 *  - đang tách thì không thu cả loạt được (nếu không là thu lại phần khách đã trả);
 *  - phiếu in của một phần chỉ có sau khi phần đó đã thu.
 */
describe('Tách hoá đơn (e2e)', () => {
  let app: INestApplication
  let prisma: PrismaService
  let token: string
  let branchId: number
  let areaId: number
  let skuId: number

  const createdSplitIds: number[] = []
  const createdOrderIds: number[] = []
  const createdPaymentIds: number[] = []
  const createdGuestIds: number[] = []
  const createdTableIds: number[] = []
  const createdAreaIds: number[] = []

  const api = () => request(app.getHttpServer())
  const auth = () => ({ Authorization: `Bearer ${token}` })

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile()
    app = moduleRef.createNestApplication()
    // Như `main.ts` (dev): cần CORS để kiểm preflight của trình duyệt
    app.enableCors({ origin: true, credentials: true })
    await app.init()
    prisma = app.get(PrismaService)

    const login = await api().post('/auth/login').send({ email: 'admin@order.com', password: '123456' }).expect(201)
    token = login.body.accessToken

    const branch = await prisma.branch.create({
      data: {
        code: `E2ESP${Date.now().toString().slice(-7)}`,
        name: `Nhà hàng tách bill ${Date.now()}`,
        address: '1 Lê Lợi, Q.1, TP.HCM',
        logo: '',
        phone: '02838220000',
        taxRate: 0,
        serviceChargeRate: 0,
        pricesIncludeTax: true,
        isActive: true,
      },
    })
    branchId = branch.id

    const area = await prisma.area.create({ data: { name: `Khu tách ${Date.now()}`, branchId } })
    createdAreaIds.push(area.id)
    areaId = area.id

    const sku = await prisma.sKU.findFirst({ where: { deletedAt: null }, select: { id: true } })
    skuId = sku!.id
  }, 120_000)

  afterAll(async () => {
    // kế hoạch tách trỏ tới khách, nên xoá theo DANH SÁCH KHÁCH đã tạo (không phải theo id đã lưu:
    // một ca fail giữa đường vẫn còn kế hoạch mồ côi, và FK sẽ chặn bước xoá khách).
    if (createdGuestIds.length) {
      const splits = await prisma.orderSplit.findMany({
        where: { guestId: { in: createdGuestIds } },
        select: { id: true },
      })
      if (splits.length) {
        const splitIds = splits.map((split) => split.id)
        await prisma.orderSplitPart.deleteMany({ where: { splitId: { in: splitIds } } })
        await prisma.orderSplit.deleteMany({ where: { id: { in: splitIds } } })
      }
    }
    if (createdOrderIds.length) {
      await prisma.productSKUSnapshot.deleteMany({ where: { orderId: { in: createdOrderIds } } })
      await prisma.order.deleteMany({ where: { id: { in: createdOrderIds } } })
    }
    /**
     * Xoá THEO CHI NHÁNH, không chỉ theo `createdPaymentIds`.
     *
     * Luồng tách hoá đơn tự tạo thêm payment CASH/SUCCESS trong `OrderSplitRepo.payPart` — những id
     * đó không nằm trong `createdPaymentIds` của test. Xoá đơn trước rồi chỉ xoá payment đã ghi id
     * để lại đúng loại rác đã gặp: payment SUCCESS, `orderId` bị `SetNull`, không đơn nào trỏ tới,
     * và hiện lên cảnh báo "đã thu tiền nhưng chưa ghi sổ" trên trang Sổ cái của admin.
     *
     * Chi nhánh ở đây là chi nhánh do CHÍNH test tạo, nên xoá mọi payment của nó là an toàn.
     */
    if (branchId) {
      await prisma.payment.deleteMany({ where: { branchId } })
    }
    if (createdPaymentIds.length) await prisma.payment.deleteMany({ where: { id: { in: createdPaymentIds } } })
    if (createdGuestIds.length) await prisma.guest.deleteMany({ where: { id: { in: createdGuestIds } } })
    if (createdTableIds.length) await prisma.tableNode.deleteMany({ where: { id: { in: createdTableIds } } })
    if (createdAreaIds.length) await prisma.area.deleteMany({ where: { id: { in: createdAreaIds } } })
    await removeBranches(prisma, [branchId].filter(Boolean) as number[])
    await app.close()
  })

  const makeGuest = async (name = 'Khách tách bill') => {
    const table = await prisma.tableNode.create({
      data: {
        name: `bàn tách ${Date.now()}-${Math.round(Math.random() * 10_000)}`,
        seats: 4,
        type: 'TABLE',
        status: 'OCCUPIED',
        positionX: 0,
        positionY: 0,
        width: 60,
        height: 60,
        imageUrl: '',
        areaId,
        branchId,
        token: `e2esp${Date.now()}${Math.round(Math.random() * 10_000)}`,
      },
    })
    createdTableIds.push(table.id)
    const guest = await prisma.guest.create({ data: { name, tableNodeId: table.id } })
    createdGuestIds.push(guest.id)
    return guest
  }

  /** Đơn dựng bằng chính máy tính tiền của hệ thống, nên các cột khớp nhau như đơn thật. */
  const makeOrder = async ({
    guestId,
    items,
    discountTotal = 0,
    serviceChargeRate = 0,
    pricesIncludeTax = true,
    status = 'PENDING',
    paymentStatus = 'PENDING',
  }: {
    guestId: number
    items: { name: string; price: number; quantity: number; taxRate: number }[]
    discountTotal?: number
    serviceChargeRate?: number
    pricesIncludeTax?: boolean
    status?: 'PENDING' | 'CONFIRMED' | 'PAID'
    paymentStatus?: 'PENDING' | 'SUCCESS'
  }) => {
    const money = computeOrderMoney({
      lines: items.map((item) => ({ price: item.price, quantity: item.quantity, taxRate: item.taxRate })),
      discountTotal,
      serviceChargeRate,
      taxRate: 8,
      pricesIncludeTax,
    })

    const payment = await prisma.payment.create({
      data: {
        amount: money.grandTotal,
        method: 'CASH',
        status: paymentStatus,
        branchId,
        paidAt: paymentStatus === 'SUCCESS' ? new Date() : null,
      },
    })
    createdPaymentIds.push(payment.id)

    const order = await prisma.order.create({
      data: {
        paymentId: payment.id,
        branchId,
        status,
        type: 'AT_TABLE',
        guestId,
        subtotal: money.subtotal,
        discountTotal: money.discountTotal,
        serviceChargeRate: money.serviceChargeRate,
        serviceChargeAmount: money.serviceChargeAmount,
        taxRate: money.taxRate,
        taxTotal: money.taxTotal,
        grandTotal: money.grandTotal,
        pricesIncludeTax,
        currency: 'VND',
        items: {
          create: items.map((item) => ({
            skuId,
            productName: item.name,
            skuValue: 'Lớn',
            quantity: item.quantity,
            skuPrice: item.price,
            taxRate: item.taxRate,
            image: '',
            productTranslations: [],
          })),
        },
      },
      include: { items: { select: { id: true }, orderBy: { id: 'asc' } } },
    })
    createdOrderIds.push(order.id)
    return order
  }

  const createSplit = (body: Record<string, unknown>) => api().post('/order-splits').set(auth()).send(body)

  const payPart = (splitId: number, partIndex: number) =>
    api().post(`/order-splits/${splitId}/parts/${partIndex}/pay`).set(auth()).send({})

  /** Hoá đơn trộn mức VAT: bia 10% và đồ ăn 8%, có giảm giá và phí phục vụ. */
  const makeMixedBill = async (guestId: number) => {
    const first = await makeOrder({
      guestId,
      items: [
        { name: 'Bia', price: 25_000, quantity: 3, taxRate: 10 },
        { name: 'Phở', price: 55_000, quantity: 2, taxRate: 8 },
      ],
      discountTotal: 15_000,
      serviceChargeRate: 5,
    })
    const second = await makeOrder({
      guestId,
      items: [{ name: 'Trà đá', price: 5_000, quantity: 4, taxRate: 8 }],
    })
    return [first, second]
  }

  const ledgerTotals = async (orderIds: number[]) => {
    const lines = await prisma.ledgerLine.findMany({
      // chỉ bút toán THU TIỀN: bút toán giá vốn (COGS) cũng trỏ về đơn nhưng không phải tiền khách trả
      where: { orderId: { in: orderIds }, entry: { refType: 'ORDER_PAID_CASH' } },
      select: { account: { select: { code: true } }, direction: true, amount: true },
    })
    const total = (direction: string) =>
      lines.filter((line) => line.direction === direction).reduce((sum, line) => sum + Number(line.amount), 0)
    const cash = lines
      .filter((line) => line.account.code === 'CASH' && line.direction === 'DEBIT')
      .reduce((sum, line) => sum + Number(line.amount), 0)
    return { debit: total('DEBIT'), credit: total('CREDIT'), cash, lines }
  }

  it('tách 3 phần theo số khách: Σ các phần bằng hoá đơn, thu đủ thì đơn PAID và sổ cân', async () => {
    const guest = await makeGuest()
    const orders = await makeMixedBill(guest.id)
    const orderIds = orders.map((order) => order.id)
    const billTotal = orders.reduce((sum, order) => sum + Number(order.grandTotal), 0)

    const res = await createSplit({ guestId: guest.id, mode: 'BY_GUESTS', partCount: 3 }).expect(201)

    // BẤT BIẾN CỦA VÉ: Σ các phần = hoá đơn gốc, tới từng đồng
    expect(res.body.parts).toHaveLength(3)
    expect(res.body.totalAmount).toBe(billTotal)
    const partsTotal = res.body.parts.reduce((sum: number, part: { amount: number }) => sum + part.amount, 0)
    expect(partsTotal).toBe(billTotal)
    expect(res.body.status).toBe('OPEN')

    await payPart(res.body.id, 1).expect(200)
    // chưa thu đủ: đơn vẫn mở, kế hoạch vẫn OPEN
    expect((await prisma.order.findUnique({ where: { id: orderIds[0] } }))!.status).toBe('PENDING')
    await payPart(res.body.id, 2).expect(200)
    const closed = await payPart(res.body.id, 3).expect(200)

    expect(closed.body.status).toBe('COMPLETED')
    const after = await prisma.order.findMany({ where: { id: { in: orderIds } }, select: { status: true } })
    expect(after.every((order) => order.status === 'PAID')).toBe(true)

    // Tiền vào = đúng hoá đơn, không thừa không thiếu
    const successPayments = await prisma.payment.findMany({
      where: { orderId: { in: orderIds }, status: 'SUCCESS' },
      select: { amount: true },
    })
    expect(successPayments.reduce((sum, payment) => sum + Number(payment.amount), 0)).toBe(billTotal)

    // Sổ cân: Σ Nợ = Σ Có = hoá đơn, và tiền mặt thu đúng bằng hoá đơn
    const ledger = await ledgerTotals(orderIds)
    expect(ledger.debit).toBe(billTotal)
    expect(ledger.credit).toBe(billTotal)
    expect(ledger.cash).toBe(billTotal)

    // Thu xong phần cuối thì đơn đã PAID, nhưng kế hoạch vẫn phải tra được: đó là đường duy nhất
    // để in lại phiếu của từng phần sau khi bàn đã trả tiền.
    const settled = await api().get(`/order-splits/guest/${guest.id}`).set(auth()).expect(200)
    expect(settled.body.split.status).toBe('COMPLETED')
    expect(settled.body.split.parts.filter((part: { status: string }) => part.status === 'PAID')).toHaveLength(
      settled.body.split.partCount,
    )
  })

  it('thu một phần hai lần: lần sau 409, không sinh thêm tiền và không sinh thêm bút toán', async () => {
    const guest = await makeGuest()
    const [order] = await makeMixedBill(guest.id)

    const split = await createSplit({ guestId: guest.id, mode: 'BY_GUESTS', partCount: 2 }).expect(201)
    await payPart(split.body.id, 1).expect(200)

    const paymentsBefore = await prisma.payment.count({ where: { orderId: order.id, status: 'SUCCESS' } })
    const linesBefore = await prisma.ledgerLine.count({ where: { orderId: order.id } })

    const second = await payPart(split.body.id, 1).expect(409)
    expect(second.body.message).toBe('Error.SplitPartAlreadyPaid')

    expect(await prisma.payment.count({ where: { orderId: order.id, status: 'SUCCESS' } })).toBe(paymentsBefore)
    expect(await prisma.ledgerLine.count({ where: { orderId: order.id } })).toBe(linesBefore)
  })

  it('đơn đã thu đồng nào (kể cả cọc) thì không tách được', async () => {
    const guest = await makeGuest()
    await makeMixedBill(guest.id)
    // dựng thêm một đơn đã thu tiền: cọc/thanh toán một phần cũng tính là "đã thu"
    await makeOrder({
      guestId: guest.id,
      items: [{ name: 'Bia', price: 25_000, quantity: 1, taxRate: 10 }],
      paymentStatus: 'SUCCESS',
    })

    const res = await createSplit({ guestId: guest.id, mode: 'BY_GUESTS', partCount: 2 }).expect(400)
    expect(res.body.message).toBe('Error.SplitOrderAlreadyCollected')
  })

  it('đang tách thì không thu cả loạt được — nếu không là thu lại phần khách đã trả', async () => {
    const guest = await makeGuest()
    await makeMixedBill(guest.id)
    await createSplit({ guestId: guest.id, mode: 'BY_GUESTS', partCount: 2 }).expect(201)

    const res = await api().post(`/orders/pay-guest/${guest.id}`).set(auth()).send({ method: 'CASH' }).expect(400)
    expect(res.body.message).toBe('Error.OrderHasOpenSplit')
  })

  it('preflight CORS (OPTIONS) không bị đòi token — nếu không, trình duyệt chặn luôn request thật', async () => {
    const res = await request(app.getHttpServer())
      .options('/order-splits')
      .set('Origin', 'http://localhost:3000')
      .set('Access-Control-Request-Method', 'POST')
      .set('Access-Control-Request-Headers', 'authorization,content-type')

    expect([200, 204]).toContain(res.status)
    expect(res.headers['access-control-allow-origin']).toBe('http://localhost:3000')
  })

  it('tách theo món: chọn một phần số lượng của một dòng, phần cuối nhận phần còn lại, Σ vẫn khớp', async () => {
    const guest = await makeGuest()
    const billOrders = await makeMixedBill(guest.id)
    const order = billOrders[0]
    const billTotal = billOrders.reduce((sum, row) => sum + Number(row.grandTotal), 0)
    const items = await prisma.productSKUSnapshot.findMany({
      where: { orderId: order.id, voidedAt: null },
      select: { id: true, productName: true, quantity: true },
      orderBy: { id: 'asc' },
    })
    const beer = items.find((item) => item.productName === 'Bia')!

    const res = await createSplit({
      guestId: guest.id,
      mode: 'BY_ITEMS',
      selections: [{ orderId: order.id, items: [{ itemId: beer.id, quantity: 1 }] }],
    }).expect(201)

    expect(res.body.parts).toHaveLength(2)
    // phần 1 chỉ có 1 bia; phần cuối nhận 2 bia còn lại + 2 phở
    expect(res.body.parts[0].allocations[0].lines).toEqual([expect.objectContaining({ itemId: beer.id, quantity: 1 })])
    const partsTotal = res.body.parts.reduce((sum: number, part: { amount: number }) => sum + part.amount, 0)
    expect(partsTotal).toBe(billTotal)
  })

  it('phiếu in của một phần: chỉ có sau khi phần đó đã thu', async () => {
    const guest = await makeGuest('Khách in phiếu lẻ')
    await makeMixedBill(guest.id)
    const split = await createSplit({ guestId: guest.id, mode: 'BY_GUESTS', partCount: 2 }).expect(201)

    const tooEarly = await api().get(`/order-splits/${split.body.id}/parts/1/receipt`).set(auth()).expect(403)
    expect(tooEarly.body.message).toBe('Error.SplitPartNotPaidYet')

    await payPart(split.body.id, 1).expect(200)
    const receipt = await api().get(`/order-splits/${split.body.id}/parts/1/receipt`).set(auth()).expect(200)

    expect(receipt.body.code).toContain(`SPLIT-${split.body.id}-1`)
    expect(receipt.body.amount).toBe(split.body.parts[0].amount)
    expect(receipt.body.guestName).toBe('Khách in phiếu lẻ')
    expect(receipt.body.branch.name).toContain('tách bill')
  })

  it('đường "hoá đơn của khách đã tách chưa" trả ĐỦ các phần để màn hình thu tiền dựng danh sách', async () => {
    const guest = await makeGuest()
    await makeMixedBill(guest.id)
    const split = await createSplit({ guestId: guest.id, mode: 'BY_GUESTS', partCount: 3 }).expect(201)

    const res = await api()
      .get('/order-splits/guest/' + guest.id)
      .set(auth())
      .expect(200)
    // thiếu `parts` là màn hình không có nút nào để bấm — lỗi này đã lọt qua e2e một lần, chỉ lộ ra
    // ở lượt bấm thật, nên phải ghim bằng đúng hình dạng màn hình cần
    expect(res.body.split.id).toBe(split.body.id)
    expect(res.body.split.parts).toHaveLength(3)
    expect(res.body.split.totalAmount).toBe(split.body.totalAmount)

    // khách không có kế hoạch tách: null, không phải lỗi
    const other = await makeGuest()
    await makeMixedBill(other.id)
    const none = await api()
      .get('/order-splits/guest/' + other.id)
      .set(auth())
      .expect(200)
    expect(none.body.split).toBe(null)
  })

  it('tách lần hai khi đang có kế hoạch mở: từ chối, không đẻ kế hoạch chồng nhau', async () => {
    const guest = await makeGuest()
    await makeMixedBill(guest.id)
    await createSplit({ guestId: guest.id, mode: 'BY_GUESTS', partCount: 2 }).expect(201)

    const again = await createSplit({ guestId: guest.id, mode: 'BY_GUESTS', partCount: 3 }).expect(400)
    expect(again.body.message).toBe('Error.OrderSplitAlreadyOpen')
  })
})
