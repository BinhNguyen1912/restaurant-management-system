import { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import request from 'supertest'
import { AppModule } from '../src/app.module'
import { PrismaService } from '../src/shared/service/prisma.service'
import { removeBranches } from './helpers/remove-branches'

/**
 * VAT phải theo ĐƠN, không theo chi nhánh tại thời điểm bấm.
 *
 * `Order` đã snapshot `taxRate` và `serviceChargeRate` từ lâu, nhưng công tắc `pricesIncludeTax`
 * (giá menu đã gồm VAT hay chưa) lại được đọc TRỰC TIẾP từ chi nhánh mỗi lần tính lại tiền. Nên
 * khi chủ quán bật/tắt công tắc đó — hoặc đổi VAT 8% lên 10% đầu năm — trong lúc còn đơn chưa thu
 * tiền, CÙNG một đơn được hiểu hai cách: trích thuế ra khỏi tổng, hoặc cộng thuế lên trên. Khách
 * đã được báo giá một đằng, hoá đơn ra một nẻo.
 *
 * Test khoá cả ba đường ghi tiền: huỷ món, gộp đơn, cấp phiếu — mỗi đường đều đổi chi nhánh giữa
 * chừng rồi kiểm số tiền của đơn cũ.
 */
describe('Thuế snapshot theo đơn (e2e)', () => {
  let app: INestApplication
  let prisma: PrismaService
  let token: string
  let branchId: number
  let skuId: number
  const createdOrderIds: number[] = []
  const createdPaymentIds: number[] = []

  const api = () => request(app.getHttpServer())
  const auth = () => ({ Authorization: `Bearer ${token}` })
  const BRANCH_CODE = `E2ETAX${Date.now().toString().slice(-6)}`

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile()
    app = moduleRef.createNestApplication()
    await app.init()
    prisma = app.get(PrismaService)

    const login = await api().post('/auth/login').send({ email: 'admin@order.com', password: '123456' }).expect(201)
    token = login.body.accessToken

    // Chi nhánh VN điển hình: VAT 8% ĐÃ gồm trong giá menu, phí phục vụ 5%
    const branch = await prisma.branch.create({
      data: {
        code: BRANCH_CODE,
        name: 'Nhà hàng E2E thuế',
        taxRate: 8,
        serviceChargeRate: 5,
        pricesIncludeTax: true,
      },
    })
    branchId = branch.id

    const sku = await prisma.sKU.findFirstOrThrow({ where: { deletedAt: null }, select: { id: true } })
    skuId = sku.id
  }, 120_000)

  afterAll(async () => {
    if (createdOrderIds.length) {
      await prisma.invoice.deleteMany({ where: { orderId: { in: createdOrderIds } } })
      await prisma.pointRedemption.deleteMany({ where: { orderId: { in: createdOrderIds } } })
      await prisma.productSKUSnapshot.deleteMany({ where: { orderId: { in: createdOrderIds } } })
      await prisma.order.deleteMany({ where: { id: { in: createdOrderIds } } })
    }
    if (createdPaymentIds.length) {
      await prisma.payment.deleteMany({ where: { id: { in: createdPaymentIds } } })
    }
    if (branchId) {
      await prisma.invoiceSequence.deleteMany({ where: { branchId } })
      // Audit log là append-only (trigger DB chặn DELETE) và trỏ tới chi nhánh: helper tắt đi.
      await removeBranches(prisma, [branchId])
    }
    await app.close()
  })

  /**
   * Đơn dựng thẳng bằng Prisma với số tiền ĐÚNG như lúc tạo qua API (giá đã gồm VAT 8%, phí 5%):
   * `bill = (subtotal - giảm giá) × 1,05`, `tax = bill × 8/108`, `grandTotal = bill`.
   */
  const makeOrder = async ({
    lines,
    status = 'PENDING',
    paymentStatus = 'PENDING',
  }: {
    lines: { quantity: number; price: number }[]
    status?: 'PENDING' | 'PAID'
    paymentStatus?: 'PENDING' | 'SUCCESS'
  }) => {
    const subtotal = lines.reduce((sum, line) => sum + line.quantity * line.price, 0)
    const serviceChargeAmount = Math.round(subtotal * 0.05)
    const bill = subtotal + serviceChargeAmount
    const taxTotal = Math.round((bill * 8) / 108)

    const payment = await prisma.payment.create({
      data: { amount: bill, method: 'CASH', status: paymentStatus, branchId },
    })
    createdPaymentIds.push(payment.id)

    const order = await prisma.order.create({
      data: {
        paymentId: payment.id,
        branchId,
        status,
        type: 'AT_TABLE',
        subtotal,
        discountTotal: 0,
        serviceChargeRate: 5,
        serviceChargeAmount,
        taxRate: 8,
        taxTotal,
        grandTotal: bill,
        currency: 'VND',
        // Thứ đang được kiểm: công tắc lúc TẠO đơn
        pricesIncludeTax: true,
        items: {
          create: lines.map((line) => ({
            skuId,
            productName: 'Phở bò',
            skuValue: 'Lớn',
            quantity: line.quantity,
            skuPrice: line.price,
            image: '',
            productTranslations: [],
          })),
        },
      },
      include: { items: { orderBy: { id: 'asc' } } },
    })
    createdOrderIds.push(order.id)
    return order
  }

  /** chủ quán đổi cấu hình giữa chừng: VAT 10% và giá menu CHƯA gồm thuế */
  const branchFlippedToExclusive = () =>
    prisma.branch.update({ where: { id: branchId }, data: { taxRate: 10, pricesIncludeTax: false } })

  it('huỷ món sau khi chi nhánh đổi công tắc: đơn cũ vẫn trích VAT 8% như lúc báo giá', async () => {
    const order = await makeOrder({ lines: [{ quantity: 1, price: 100_000 }, { quantity: 1, price: 50_000 }] })
    expect(Number(order.grandTotal)).toBe(157_500) // 150.000 + 5% phí

    await branchFlippedToExclusive()

    // huỷ dòng 50.000, còn 100.000
    const res = await api()
      .post(`/orders/${order.id}/items/${order.items[1].id}/void`)
      .set(auth())
      .send({ reason: 'khách đổi ý' })
      .expect(201)

    // 100.000 + 5% = 105.000 (VAT đã nằm trong giá), KHÔNG phải 105.000 + 10% = 115.500
    expect(res.body.order.subtotal).toBe(100_000)
    expect(res.body.order.serviceChargeAmount).toBe(5_000)
    expect(res.body.order.grandTotal).toBe(105_000)
    expect(res.body.order.taxRate).toBe(8)
    expect(res.body.order.taxTotal).toBe(7_778) // 105.000 × 8/108

    // và response phải nói rõ đơn này tính VAT kiểu nào (không lấy từ chi nhánh đã đổi)
    const detail = await api().get(`/orders/${order.id}`).set(auth()).expect(200)
    const detailOrder = detail.body.payload ?? detail.body
    expect(detailOrder.pricesIncludeTax).toBe(true)
    expect(detailOrder.taxRate).toBe(8)

    const stored = await prisma.order.findUniqueOrThrow({ where: { id: order.id } })
    expect(stored.pricesIncludeTax).toBe(true)
  })

  it('gộp đơn sau khi chi nhánh đổi công tắc: tiền đơn đích vẫn tính kiểu của đơn đích', async () => {
    const target = await makeOrder({ lines: [{ quantity: 1, price: 100_000 }] })
    const source = await makeOrder({ lines: [{ quantity: 1, price: 50_000 }] })

    await branchFlippedToExclusive()

    const res = await api()
      .post(`/orders/${source.id}/merge-into`)
      .set(auth())
      .send({ targetOrderId: target.id, reason: 'khách gộp bàn' })
      .expect(201)

    // 150.000 + 5% = 157.500, KHÔNG phải 157.500 + 10% = 173.250
    expect(res.body.grandTotal).toBe('157500')

    const targetAfter = await prisma.order.findUniqueOrThrow({ where: { id: target.id } })
    expect(Number(targetAfter.subtotal)).toBe(150_000)
    expect(Number(targetAfter.serviceChargeAmount)).toBe(7_500)
    expect(Number(targetAfter.grandTotal)).toBe(157_500)
    expect(Number(targetAfter.taxTotal)).toBe(11_667) // 157.500 × 8/108
    expect(Number(targetAfter.taxRate)).toBe(8)
    expect(targetAfter.pricesIncludeTax).toBe(true)
  })

  it('phiếu tính tiền chụp đúng công tắc của ĐƠN, không phải của chi nhánh lúc in', async () => {
    const order = await makeOrder({
      lines: [{ quantity: 1, price: 100_000 }],
      status: 'PAID',
      paymentStatus: 'SUCCESS',
    })

    await branchFlippedToExclusive()

    const invoice = await api()
      .post('/invoices')
      .set(auth())
      .send({ orderId: order.id, customerName: 'Chị Hoa' })
      .expect(201)

    // Phiếu phải in "VAT 8% (đã gồm trong giá)" — đúng cách đơn đã được tính tiền
    expect(invoice.body.branchSnapshot.pricesIncludeTax).toBe(true)
    expect(invoice.body.taxRate).toBe(8)
    // 100.000 + 5% phí = 105.000 đã gồm VAT ⇒ thuế trích ra = 105.000 × 8/108
    expect(invoice.body.serviceChargeAmount).toBe(5_000)
    expect(invoice.body.taxTotal).toBe(7_778)
    expect(invoice.body.grandTotal).toBe(105_000)
  })
})
