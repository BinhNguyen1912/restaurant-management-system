import { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import request from 'supertest'
import { AppModule } from '../src/app.module'
import { PrismaService } from '../src/shared/service/prisma.service'
import { removeBranches } from './helpers/remove-branches'

/**
 * `GET /orders/:id` phải trả ĐỦ trường tiền của đơn.
 *
 * Lý do có test này: controller bọc `@ZodSerializerDto(OrderDetailResDTO)`, tức response được
 * serialize QUA ZOD — trường nào không khai trong `OrderDetailSchema` bị cắt khỏi JSON dù Prisma
 * đã đọc (repo dùng `include`, lấy đủ cột). Triệu chứng thật, thấy trên trình duyệt: phiếu tính
 * tiền in "Tổng trên đơn (đã tính thuế/phí): NaN đ" vì `Number(undefined)`.
 *
 * Test khoá đúng biên đó: JSON trả ra phải có số, không phải `undefined`.
 */
describe('Chi tiết đơn trả đủ trường tiền (e2e)', () => {
  let app: INestApplication
  let prisma: PrismaService
  let token: string
  let branchId: number
  let orderId: number

  const createdOrderIds: number[] = []
  const createdPaymentIds: number[] = []
  const createdTableIds: number[] = []
  const createdAreaIds: number[] = []

  const api = () => request(app.getHttpServer())

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile()
    app = moduleRef.createNestApplication()
    await app.init()
    prisma = app.get(PrismaService)

    const login = await api().post('/auth/login').send({ email: 'admin@order.com', password: '123456' }).expect(201)
    token = login.body.accessToken

    const branch = await prisma.branch.create({
      data: {
        code: `E2EDT${Date.now().toString().slice(-6)}`,
        name: 'Nhà hàng chi tiết đơn',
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

    const area = await prisma.area.create({ data: { name: `Khu chi tiết ${Date.now()}`, branchId } })
    createdAreaIds.push(area.id)

    const table = await prisma.tableNode.create({
      data: {
        name: `bàn chi tiết ${Date.now()}`,
        seats: 4,
        type: 'TABLE',
        status: 'AVAILABLE',
        positionX: 0,
        positionY: 0,
        width: 60,
        height: 60,
        imageUrl: '',
        areaId: area.id,
        branchId,
        token: `e2edt${Date.now()}`,
      },
    })
    createdTableIds.push(table.id)

    const payment = await prisma.payment.create({
      data: { amount: 76_000, method: 'CASH', status: 'PENDING', branchId },
    })
    createdPaymentIds.push(payment.id)

    const order = await prisma.order.create({
      data: {
        paymentId: payment.id,
        branchId,
        status: 'PENDING',
        type: 'AT_TABLE',
        subtotal: 70_000,
        discountTotal: 2_000,
        serviceChargeAmount: 3_000,
        taxTotal: 5_000,
        grandTotal: 76_000,
        currency: 'VND',
        tableNodeId: table.id,
      },
    })
    orderId = order.id
    createdOrderIds.push(order.id)
  }, 120_000)

  afterAll(async () => {
    if (createdOrderIds.length) {
      await prisma.productSKUSnapshot.deleteMany({ where: { orderId: { in: createdOrderIds } } })
      await prisma.order.deleteMany({ where: { id: { in: createdOrderIds } } })
    }
    if (createdPaymentIds.length) await prisma.payment.deleteMany({ where: { id: { in: createdPaymentIds } } })
    if (createdTableIds.length) await prisma.tableNode.deleteMany({ where: { id: { in: createdTableIds } } })
    if (createdAreaIds.length) await prisma.area.deleteMany({ where: { id: { in: createdAreaIds } } })
    if (branchId) await removeBranches(prisma, [branchId])
    await app.close()
  })

  it('GET /orders/:id trả tiền dạng số, không phải undefined (nguồn của "NaN đ" trên phiếu)', async () => {
    const res = await api().get(`/orders/${orderId}`).set({ Authorization: `Bearer ${token}` }).expect(200)

    const order = res.body.payload ?? res.body
    expect(order).toMatchObject({
      id: orderId,
      subtotal: 70_000,
      discountTotal: 2_000,
      serviceChargeAmount: 3_000,
      taxTotal: 5_000,
      grandTotal: 76_000,
      currency: 'VND',
    })
    // Đúng kiểu dữ liệu: Decimal đã được đổi sang number, không còn chuỗi "76000.00"
    for (const field of ['subtotal', 'discountTotal', 'serviceChargeAmount', 'taxTotal', 'grandTotal']) {
      expect(typeof order[field]).toBe('number')
    }
  })
})
