import { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import request from 'supertest'
import { AppModule } from '../src/app.module'
import { PrismaService } from '../src/shared/service/prisma.service'
import { HashingService } from '../src/shared/service/hashing.service'
import { removeBranches } from './helpers/remove-branches'

/**
 * Hai việc đi qua HTTP thật:
 *
 * 1. **Huỷ MỘT MÓN** trong đơn đang mở. Điều phải chứng minh: dòng món không bị xoá, bị đánh dấu
 *    huỷ, tiền của đơn (và `Payment.amount` còn PENDING) tính lại theo số món còn lại, nhật ký có
 *    lý do; huỷ lần hai / huỷ trên đơn đã thu tiền / đơn đã huỷ đều bị chặn.
 * 2. **Phiếu tính tiền**: chỉ cấp cho đơn đã thu tiền; số phiếu cấp tuần tự theo chi nhánh; gọi
 *    lại trả đúng phiếu cũ; dòng đã huỷ món KHÔNG lên phiếu; đầu phiếu chụp lại tên/địa chỉ/logo
 *    của chi nhánh tại thời điểm cấp.
 *
 * Dữ liệu nền tạo thẳng bằng Prisma (đơn + payment + món): test này kiểm hai endpoint, không kiểm
 * luồng tạo đơn (đã có test khác).
 */
describe('Huỷ món + phiếu tính tiền (e2e)', () => {
  let app: INestApplication
  let prisma: PrismaService
  let token: string
  let branchId: number
  let branchCode: string
  let skuId: number
  let secondSkuId: number
  const createdOrderIds: number[] = []
  const createdPaymentIds: number[] = []
  const createdCustomerIds: number[] = []
  const createdUserIds: number[] = []

  const api = () => request(app.getHttpServer())
  const auth = () => ({ Authorization: `Bearer ${token}` })

  const BRANCH_CODE = `E2EINV${Date.now().toString().slice(-6)}`

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile()
    app = moduleRef.createNestApplication()
    await app.init()
    prisma = app.get(PrismaService)

    const login = await api().post('/auth/login').send({ email: 'admin@order.com', password: '123456' }).expect(201)
    token = login.body.accessToken

    // Chi nhánh riêng, KHÔNG thuế / KHÔNG phí phục vụ để số tiền trong test là số món trừ giảm giá.
    const branch = await prisma.branch.create({
      data: {
        code: BRANCH_CODE,
        name: 'Nhà hàng E2E',
        address: '12 Nguyễn Huệ, Q.1, TP.HCM',
        logo: 'https://cdn.example.com/logo.png',
        phone: '02838221234',
        taxCode: '0312345678',
        taxRate: 0,
        serviceChargeRate: 0,
        pricesIncludeTax: true,
      },
    })
    branchId = branch.id
    branchCode = branch.code

    const skus = await prisma.sKU.findMany({ where: { deletedAt: null }, take: 2, select: { id: true } })
    expect(skus.length).toBe(2)
    skuId = skus[0].id
    secondSkuId = skus[1].id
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
    if (createdCustomerIds.length) {
      await prisma.customer.deleteMany({ where: { id: { in: createdCustomerIds } } })
    }
    if (createdUserIds.length) {
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } })
    }
    if (branchId) {
      await prisma.invoiceSequence.deleteMany({ where: { branchId } })
      /**
       * Chi nhánh ở lại: `AuditLog` là append-only (trigger DB chặn DELETE) và các dòng audit của
       * lượt chạy này trỏ tới nó, nên xoá chi nhánh sẽ vi phạm khoá ngoại. Dọn sạch nghiệp vụ,
       * để lại đúng một chi nhánh test đã tắt.
       */
      await removeBranches(prisma, [branchId])
    }
    await app.close()
  })

  /** đơn + payment + 2 dòng món (20.000 x2 và 50.000 x1) */
  const makeOrder = async ({
    status = 'PENDING',
    paymentStatus = 'PENDING',
    withSecondLine = true,
  }: {
    status?: 'PENDING' | 'PAID' | 'CANCELLED'
    paymentStatus?: 'PENDING' | 'SUCCESS'
    withSecondLine?: boolean
  } = {}) => {
    const lines = [
      { skuId, productName: 'Phở bò', skuValue: 'Lớn', quantity: 2, skuPrice: 20000 },
      ...(withSecondLine
        ? [{ skuId: secondSkuId, productName: 'Trà đá', skuValue: 'Ly', quantity: 1, skuPrice: 50000 }]
        : []),
    ]
    const subtotal = lines.reduce((total, line) => total + line.quantity * line.skuPrice, 0)

    const payment = await prisma.payment.create({
      data: { amount: subtotal, method: 'CASH', status: paymentStatus, branchId },
    })
    createdPaymentIds.push(payment.id)

    const order = await prisma.order.create({
      data: {
        paymentId: payment.id,
        branchId,
        status,
        type: 'AT_TABLE',
        subtotal,
        grandTotal: subtotal,
        currency: 'VND',
        items: {
          create: lines.map((line) => ({
            skuId: line.skuId,
            productName: line.productName,
            skuValue: line.skuValue,
            quantity: line.quantity,
            skuPrice: line.skuPrice,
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

  describe('huỷ một món', () => {
    it('trừ đúng tiền của món bị huỷ, giữ dòng món, tính lại Payment đang chờ thu', async () => {
      const order = await makeOrder()
      const [pho, tra] = order.items

      const res = await api()
        .post(`/orders/${order.id}/items/${tra.id}/void`)
        .set(auth())
        .send({ reason: 'Khách đổi ý, không lấy trà' })
        .expect(201)

      expect(res.body.order.subtotal).toBe(40000)
      expect(res.body.order.grandTotal).toBe(40000)
      // dòng bị huỷ vẫn còn trong đơn, có dấu vết
      const voidedLine = (res.body.order.items as any[]).find((item) => item.id === tra.id)
      expect(voidedLine).toBeTruthy()
      expect(voidedLine.voidedAt).toBeTruthy()
      expect(voidedLine.voidReason).toBe('Khách đổi ý, không lấy trà')
      expect(voidedLine.voidedById).toBeTruthy()
      // dòng còn sống không bị đụng
      expect((res.body.order.items as any[]).find((item) => item.id === pho.id).voidedAt).toBeNull()

      // tiền phải thu đi theo số món còn lại
      const payment = await prisma.payment.findUnique({ where: { id: order.paymentId } })
      expect(Number(payment!.amount)).toBe(40000)

      const audit = await prisma.auditLog.findFirst({
        where: { action: 'ORDER_ITEM_VOIDED', entityId: order.id },
        orderBy: { id: 'desc' },
      })
      expect(audit?.reason).toBe('Khách đổi ý, không lấy trà')
    })

    it('thiếu lý do ⇒ bị từ chối và không có gì bị huỷ', async () => {
      const order = await makeOrder()
      const res = await api()
        .post(`/orders/${order.id}/items/${order.items[0].id}/void`)
        .set(auth())
        .send({ reason: '   ' })
      // 422 khi có ZodValidationPipe toàn cục (bootstrap thật), 400 từ chốt chặn trong repo
      // (e2e dựng app bằng AppModule nên không có pipe của main.ts). Cả hai đều là "từ chối".
      expect([400, 422]).toContain(res.status)

      const line = await prisma.productSKUSnapshot.findUnique({ where: { id: order.items[0].id } })
      expect(line!.voidedAt).toBeNull()
    })

    it('huỷ lại cùng một món ⇒ 400 Error.OrderItemAlreadyVoided', async () => {
      const order = await makeOrder()
      const itemId = order.items[0].id
      await api().post(`/orders/${order.id}/items/${itemId}/void`).set(auth()).send({ reason: 'hết nguyên liệu' }).expect(201)

      const res = await api().post(`/orders/${order.id}/items/${itemId}/void`).set(auth()).send({ reason: 'hết nguyên liệu' })
      expect(res.status).toBe(400)
      expect(res.body.message).toBe('Error.OrderItemAlreadyVoided')
    })

    it('đơn đã thu tiền ⇒ 400: sửa tiền sau khi thu là lệch sổ', async () => {
      const order = await makeOrder({ status: 'PAID', paymentStatus: 'SUCCESS' })

      const res = await api()
        .post(`/orders/${order.id}/items/${order.items[1].id}/void`)
        .set(auth())
        .send({ reason: 'khách trả món' })

      expect(res.status).toBe(400)
      expect(res.body.message).toBe('Error.OrderAlreadyPaidCannotChangeMoney')
    })

    it('đơn đã huỷ ⇒ 400 Error.OrderCancelledCannotChange', async () => {
      const order = await makeOrder({ status: 'CANCELLED' })

      const res = await api()
        .post(`/orders/${order.id}/items/${order.items[0].id}/void`)
        .set(auth())
        .send({ reason: 'khách đổi ý' })

      expect(res.status).toBe(400)
      expect(res.body.message).toBe('Error.OrderCancelledCannotChange')
    })
  })

  describe('phiếu tính tiền', () => {
    it('đơn chưa thu tiền ⇒ 400 Error.InvoiceRequiresPaidOrder', async () => {
      const order = await makeOrder()

      const res = await api()
        .post('/invoices')
        .set(auth())
        .send({ orderId: order.id, customerName: 'Chị Lan', customerPhone: '0901234567' })

      expect(res.status).toBe(400)
      expect(res.body.message).toBe('Error.InvoiceRequiresPaidOrder')
    })

    it('cấp phiếu cho đơn đã thu tiền: số phiếu, đầu phiếu, dòng món; gọi lại trả đúng phiếu cũ', async () => {
      const order = await makeOrder({ status: 'PAID', paymentStatus: 'SUCCESS' })

      const first = await api()
        .post('/invoices')
        .set(auth())
        .send({ orderId: order.id, customerName: 'Anh Minh', customerPhone: '0901 234 567', note: 'khách trả tiền mặt' })
        .expect(201)

      expect(first.body.code).toMatch(new RegExp(`^${branchCode}-\\d{4}-\\d{6}$`))
      expect(first.body.customerName).toBe('Anh Minh')
      // SĐT được chuẩn hoá về dạng khoá nhận diện
      expect(first.body.customerPhone).toBe('0901234567')
      expect(first.body.grandTotal).toBe(90000)
      expect(first.body.branchSnapshot.name).toBe('Nhà hàng E2E')
      expect(first.body.branchSnapshot.address).toBe('12 Nguyễn Huệ, Q.1, TP.HCM')
      expect(first.body.branchSnapshot.logo).toBe('https://cdn.example.com/logo.png')
      expect(first.body.itemsSnapshot).toHaveLength(2)
      expect(first.body.itemsSnapshot[0]).toMatchObject({ productName: 'Phở bò', quantity: 2, unitPrice: 20000, amount: 40000 })

      // in lại: cùng phiếu, không cấp số mới
      const again = await api()
        .post('/invoices')
        .set(auth())
        .send({ orderId: order.id, customerName: 'Tên khác' })
        .expect(201)
      expect(again.body.id).toBe(first.body.id)
      expect(again.body.code).toBe(first.body.code)

      const byOrder = await api().get(`/invoices/order/${order.id}`).set(auth()).expect(200)
      expect(byOrder.body.code).toBe(first.body.code)

      // số phiếu tăng dần: phiếu của đơn khác phải khác số
      const otherOrder = await makeOrder({ status: 'PAID', paymentStatus: 'SUCCESS', withSecondLine: false })
      const second = await api()
        .post('/invoices')
        .set(auth())
        .send({ orderId: otherOrder.id, customerName: 'Chị Hoa' })
        .expect(201)
      expect(second.body.code).not.toBe(first.body.code)
    })

    it('dòng đã huỷ món KHÔNG lên phiếu, nhưng vẫn in đúng tiền đã thu', async () => {
      // huỷ món phải làm TRƯỚC khi thu tiền (đơn đã thu thì bị chặn), nên: tạo đơn chờ thu -> huỷ
      // trà đá -> đánh dấu đã thu -> cấp phiếu.
      const pending = await makeOrder()
      await api()
        .post(`/orders/${pending.id}/items/${pending.items[1].id}/void`)
        .set(auth())
        .send({ reason: 'bếp hết trà đá' })
        .expect(201)

      await prisma.order.update({ where: { id: pending.id }, data: { status: 'PAID' } })
      await prisma.payment.update({ where: { id: pending.paymentId }, data: { status: 'SUCCESS', paidAt: new Date() } })

      const invoice = await api()
        .post('/invoices')
        .set(auth())
        .send({ orderId: pending.id, customerName: 'Chú Bảy' })
        .expect(201)

      expect(invoice.body.itemsSnapshot).toHaveLength(1)
      expect(invoice.body.itemsSnapshot[0].productName).toBe('Phở bò')
      expect(invoice.body.grandTotal).toBe(40000)
    })

    it('SĐT không hợp lệ ⇒ 400 Error.InvalidPhoneNumber', async () => {
      const order = await makeOrder({ status: 'PAID', paymentStatus: 'SUCCESS' })

      const res = await api()
        .post('/invoices')
        .set(auth())
        .send({ orderId: order.id, customerName: 'Khách lạ', customerPhone: '12ab' })

      expect(res.status).toBe(400)
      expect(res.body.message).toBe('Error.InvalidPhoneNumber')
    })
  })

  /**
   * Dòng đã huỷ món ở lại trong đơn, nên MỌI chỗ tính tiền từ danh sách món phải lọc nó ra.
   * Hai chỗ dưới đây từng cộng cả món đã huỷ: đổi điểm làm hoá đơn tăng lại đúng giá món vừa
   * trả, và báo cáo doanh thu theo món báo cao hơn thực.
   */
  describe('món đã huỷ không bị tính ở nơi khác', () => {
    it('đổi điểm sau khi huỷ món: tiền đơn KHÔNG cộng lại món đã huỷ', async () => {
      const customer = await prisma.customer.create({
        data: { phone: `09${Date.now().toString().slice(-8)}`, name: 'Khách E2E điểm' },
      })
      createdCustomerIds.push(customer.id)

      // 200.000đ đã trả = 10 điểm (20.000đ/điểm) — nguồn của số dư điểm
      const earning = await makeOrder({ status: 'PAID', paymentStatus: 'SUCCESS' })
      await prisma.order.update({
        where: { id: earning.id },
        data: { customerId: customer.id, grandTotal: 200000 },
      })

      const open = await makeOrder()
      await prisma.order.update({ where: { id: open.id }, data: { customerId: customer.id } })

      await api()
        .post(`/orders/${open.id}/items/${open.items[1].id}/void`)
        .set(auth())
        .send({ reason: 'khách không lấy trà đá' })
        .expect(201)

      await api()
        .post(`/customers/${customer.id}/points/redeem`)
        .set(auth())
        .send({ orderId: open.id, points: 10 })
        .expect(201)

      const after = await prisma.order.findUnique({ where: { id: open.id } })
      // 40.000 (phở còn lại) − 10.000 (10 điểm) … KHÔNG phải 90.000 − 10.000
      expect(Number(after!.subtotal)).toBe(40000)
      expect(Number(after!.discountTotal)).toBe(10000)
      expect(Number(after!.grandTotal)).toBe(30000)
    })

    it('báo cáo doanh thu theo món bỏ dòng đã huỷ', async () => {
      const suffix = Date.now().toString().slice(-6)
      const liveName = `E2E Phở ${suffix}`
      const voidedName = `E2E Trà ${suffix}`

      const order = await makeOrder()
      await prisma.productSKUSnapshot.update({ where: { id: order.items[0].id }, data: { productName: liveName } })
      await prisma.productSKUSnapshot.update({ where: { id: order.items[1].id }, data: { productName: voidedName } })

      await api()
        .post(`/orders/${order.id}/items/${order.items[1].id}/void`)
        .set(auth())
        .send({ reason: 'bếp hết trà' })
        .expect(201)
      await prisma.order.update({ where: { id: order.id }, data: { status: 'PAID' } })
      await prisma.payment.update({ where: { id: order.paymentId }, data: { status: 'SUCCESS', paidAt: new Date() } })

      const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date())
      const res = await api()
        .get('/reports/revenue/by-item')
        .query({ fromDate: today, toDate: today, branchId })
        .set(auth())
        .expect(200)

      const rows = res.body.rows as { name: string; quantity: number; revenue: number }[]
      expect(rows.find((row) => row.name === liveName)).toMatchObject({ quantity: 2, revenue: 40000 })
      expect(rows.some((row) => row.name === voidedName)).toBe(false)
    })
  })

  /**
   * Nhật ký audit trả về qua `AuditLogResSchema`, nơi `action` là enum đóng. Thêm action mới mà
   * quên khai báo ở đó thì mọi dòng audit mới làm CẢ endpoint `/audit-logs` ném lỗi serialize —
   * trang nhật ký chết đúng lúc cần xem ai đã huỷ món.
   */
  it('nhật ký audit vẫn đọc được sau khi có action mới (huỷ món, cấp phiếu)', async () => {
    const order = await makeOrder()
    await api()
      .post(`/orders/${order.id}/items/${order.items[1].id}/void`)
      .set(auth())
      .send({ reason: 'khách đổi ý' })
      .expect(201)

    const paid = await makeOrder({ status: 'PAID', paymentStatus: 'SUCCESS' })
    await api().post('/invoices').set(auth()).send({ orderId: paid.id, customerName: 'Chị Mai' }).expect(201)

    const orderLogs = await api().get('/audit-logs').query({ limit: 100, entityType: 'ORDER' }).set(auth()).expect(200)
    expect((orderLogs.body.data as { action: string }[]).map((row) => row.action)).toContain('ORDER_ITEM_VOIDED')

    const invoiceLogs = await api().get('/audit-logs').query({ limit: 100, entityType: 'INVOICE' }).set(auth()).expect(200)
    expect((invoiceLogs.body.data as { action: string }[]).map((row) => row.action)).toContain('INVOICE_ISSUED')
  })

  /**
   * Quyền: hai route mới nằm ở module ORDERS (POST) và INVOICES (POST) — thu ngân phải dùng được
   * mà không cần ADMIN. Test bằng token STAFF thật, không chỉ đọc bảng Permission.
   */
  it('thu ngân của chi nhánh huỷ món và cấp phiếu được (không cần quyền ADMIN)', async () => {
    const hashing = app.get(HashingService)
    const staffRole = await prisma.role.findFirst({ where: { name: 'STAFF' } })
    expect(staffRole).toBeTruthy()

    const staff = await prisma.user.create({
      data: {
        email: `e2e.staff.${Date.now()}@order.com`,
        password: await hashing.hashPassword('123456'),
        name: 'Thu ngân E2E',
        status: 'ACTIVE',
        branchId,
        roleId: staffRole!.id,
      },
    })
    createdUserIds.push(staff.id)

    const login = await api().post('/auth/login').send({ email: staff.email, password: '123456' }).expect(201)
    const staffAuth = { Authorization: `Bearer ${login.body.accessToken}` }

    const order = await makeOrder()
    await api()
      .post(`/orders/${order.id}/items/${order.items[1].id}/void`)
      .set(staffAuth)
      .send({ reason: 'khách đổi món' })
      .expect(201)

    const paid = await makeOrder({ status: 'PAID', paymentStatus: 'SUCCESS' })
    const invoice = await api()
      .post('/invoices')
      .set(staffAuth)
      .send({ orderId: paid.id, customerName: 'Khách của thu ngân' })
      .expect(201)
    expect(invoice.body.code).toMatch(new RegExp(`^${branchCode}-\\d{4}-\\d{6}$`))
  })
})
