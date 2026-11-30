import { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import request from 'supertest'

import { AppModule } from '../src/app.module'
import { HashingService } from '../src/shared/service/hashing.service'
import { PrismaService } from '../src/shared/service/prisma.service'
import { CONSENT_POLICY_VERSION } from '../src/routes/customer/customer.consent-policy'

/**
 * Chiến dịch quảng cáo (ticket #14, F6) — đi qua HTTP thật.
 *
 * Điều phải chứng minh:
 *  1. Phân khúc tính từ đơn **đã thu tiền**; đơn đang mở không được tính vào chi tiêu.
 *  2. Mỗi lý do loại trừ đúng một người: đã rút, chưa từng hỏi, đồng ý bản cũ, hồ sơ đã ẩn danh.
 *     Bốn lý do + số người nhận phải CỘNG LẠI bằng số khách khớp tiêu chí (không ai biến mất lặng lẽ).
 *  3. **Con số xem trước BẰNG số dòng log thực tế** — đây là tiêu chí nghiệm thu chính của vé.
 *  4. Log không chứa PII; nhật ký thao tác cũng không (chỉ có số người nhận).
 *  5. Danh sách người nhận (có tên/SĐT) là lần ĐỌC PII ⇒ phải có nhật ký truy cập.
 *  6. Danh sách đổi giữa lúc xem trước và lúc gửi ⇒ 409 và KHÔNG ghi gì.
 *  7. Chỉ ADMIN: gửi tin quảng cáo là quyết định, không phải thao tác vận hành.
 *
 * Vì sao các con số được khẳng định bằng CHÊNH LỆCH so với lúc bắt đầu suite: DB dev có sẵn khách và
 * đơn của dữ liệu mẫu, nên con số tuyệt đối không nói lên điều gì. Chênh lệch thì nói đúng một điều:
 * dữ liệu vừa dựng làm con số đổi bao nhiêu.
 */
describe('Chiến dịch quảng cáo: phân khúc, xem trước, gửi, log (e2e)', () => {
  let app: INestApplication
  let prisma: PrismaService
  let hashing: HashingService
  let token: string
  let staffToken: string
  let staffUserId: number
  let branchId: number
  let skuId: number

  const campaignIds: number[] = []
  const orderIds: number[] = []
  const paymentIds: number[] = []
  const customerIds: number[] = []
  const phones = new Map<number, string>()

  const stamp = Date.now().toString().slice(-6)

  let cNew: number
  let cBig: number
  let cReturning: number
  let cRevoked: number
  let cNeverAsked: number
  let cStale: number
  let cAnonymized: number
  let cDormant: number
  let cNotPaid: number

  type Preview = {
    segment: string
    params: { days?: number; amount?: number }
    matched: number
    receivable: number
    excluded: { anonymized: number; neverAsked: number; revoked: number; stale: number }
  }

  const baseline = new Map<string, Preview>()

  const api = () => request(app.getHttpServer())
  const auth = () => ({ Authorization: `Bearer ${token}` })
  const asStaff = () => ({ Authorization: `Bearer ${staffToken}` })

  const atDaysAgo = (days: number) => new Date(Date.now() - days * 24 * 60 * 60 * 1000)

  const preview = async (query: string): Promise<Preview> => {
    const res = await api()
      .get(`/campaigns/preview?${query}`)
      .set(auth())
      .expect(200)
    return res.body.data as Preview
  }

  const makeCustomer = async (suffix: string, name: string) => {
    const phone = `0999${stamp}${suffix}`
    const customer = await prisma.customer.create({
      data: { phone, name },
      select: { id: true },
    })
    customerIds.push(customer.id)
    phones.set(customer.id, phone)
    return customer.id
  }

  const grant = async (customerId: number, granted: boolean, createdAt: Date, version = CONSENT_POLICY_VERSION) => {
    await prisma.consentLog.create({
      data: { customerId, purpose: 'MARKETING', version, granted, createdAt },
    })
  }

  /** Đơn của một khách. `status` để dựng ca "đơn đang mở không phải chi tiêu". */
  const makeOrder = async (
    customerId: number,
    { daysAgo, total }: { daysAgo: number; total: number },
    status: 'PAID' | 'PENDING' = 'PAID',
  ) => {
    const payment = await prisma.payment.create({
      data: { amount: total, method: 'CASH', status: status === 'PAID' ? 'SUCCESS' : 'PENDING', branchId },
      select: { id: true },
    })
    paymentIds.push(payment.id)
    const order = await prisma.order.create({
      data: {
        paymentId: payment.id,
        branchId,
        customerId,
        status,
        type: 'AT_TABLE',
        subtotal: total,
        grandTotal: total,
        currency: 'VND',
        createdAt: atDaysAgo(daysAgo),
      },
      select: { id: true },
    })
    orderIds.push(order.id)
    return order.id
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile()
    app = moduleRef.createNestApplication()
    await app.init()
    prisma = app.get(PrismaService)
    hashing = app.get(HashingService)

    const login = await api().post('/auth/login').send({ email: 'admin@order.com', password: '123456' }).expect(201)
    token = login.body.accessToken

    const branch = await prisma.branch.findFirst({ select: { id: true }, orderBy: { id: 'asc' } })
    expect(branch).toBeTruthy()
    branchId = branch!.id
    const sku = await prisma.sKU.findFirst({ where: { deletedAt: null }, select: { id: true } })
    expect(sku).toBeTruthy()
    skuId = sku!.id

    // Nhân viên chi nhánh. Tạo thẳng bằng Prisma: `POST /users` đòi vé step-up, mà thứ test này cần
    // là MỘT tài khoản STAFF để chứng minh quyền — không phải kiểm luồng tạo tài khoản.
    const staffRole = await prisma.role.findFirst({ where: { name: 'STAFF' } })
    const staffEmail = `e2e-crm-staff-${stamp}@example.com`
    const createdStaff = await prisma.user.create({
      data: {
        email: staffEmail,
        password: await hashing.hashPassword('123456'),
        name: 'Nhân viên CRM',
        status: 'ACTIVE',
        branchId,
        roleId: staffRole!.id,
      },
      select: { id: true },
    })
    staffUserId = createdStaff.id
    const staffLogin = await api().post('/auth/login').send({ email: staffEmail, password: '123456' }).expect(201)
    staffToken = staffLogin.body.accessToken

    // Đo nền TRƯỚC khi dựng dữ liệu của suite này.
    for (const segment of ['NEW', 'RETURNING', 'HIGH_SPENDER', 'DORMANT']) {
      baseline.set(segment, await preview(`segment=${segment}`))
    }

    // ---- Dữ liệu dựng: mỗi khách đại diện đúng một tình huống ----
    cNew = await makeCustomer('001', 'Khách mới')
    await makeOrder(cNew, { daysAgo: 5, total: 100_000 })
    await grant(cNew, true, atDaysAgo(2))

    // một đơn 3 triệu ⇒ chi tiêu cao, nhưng chỉ 1 đơn nên KHÔNG phải khách quay lại
    cBig = await makeCustomer('002', 'Khách chi tiêu cao')
    await makeOrder(cBig, { daysAgo: 5, total: 3_000_000 })
    await grant(cBig, true, atDaysAgo(2))

    cReturning = await makeCustomer('003', 'Khách quay lại')
    await makeOrder(cReturning, { daysAgo: 10, total: 1_500_000 })
    await makeOrder(cReturning, { daysAgo: 3, total: 1_500_000 })
    await grant(cReturning, true, atDaysAgo(2))

    cRevoked = await makeCustomer('004', 'Khách đã rút')
    await makeOrder(cRevoked, { daysAgo: 10, total: 200_000 })
    await makeOrder(cRevoked, { daysAgo: 3, total: 200_000 })
    await grant(cRevoked, true, atDaysAgo(10))
    await grant(cRevoked, false, atDaysAgo(2))

    // cho SĐT để quán gọi về đơn KHÔNG phải đồng ý nhận quảng cáo
    cNeverAsked = await makeCustomer('005', 'Khách chỉ cho gọi về đơn')
    await makeOrder(cNeverAsked, { daysAgo: 10, total: 200_000 })
    await makeOrder(cNeverAsked, { daysAgo: 3, total: 200_000 })
    await prisma.consentLog.create({
      data: {
        customerId: cNeverAsked,
        purpose: 'SERVICE',
        version: CONSENT_POLICY_VERSION,
        granted: true,
        createdAt: atDaysAgo(3),
      },
    })

    cStale = await makeCustomer('006', 'Khách đồng ý bản cũ')
    await makeOrder(cStale, { daysAgo: 10, total: 200_000 })
    await makeOrder(cStale, { daysAgo: 3, total: 200_000 })
    await grant(cStale, true, atDaysAgo(3), '2025-01')

    cAnonymized = await makeCustomer('007', 'Khách đã ẩn danh')
    await makeOrder(cAnonymized, { daysAgo: 10, total: 200_000 })
    await makeOrder(cAnonymized, { daysAgo: 3, total: 200_000 })
    await grant(cAnonymized, true, atDaysAgo(2))
    await prisma.customer.update({ where: { id: cAnonymized }, data: { anonymizedAt: atDaysAgo(1) } })

    cDormant = await makeCustomer('008', 'Khách ngủ đông')
    await makeOrder(cDormant, { daysAgo: 100, total: 400_000 })
    await grant(cDormant, true, atDaysAgo(2))

    cNotPaid = await makeCustomer('009', 'Khách chưa trả tiền')
    await makeOrder(cNotPaid, { daysAgo: 5, total: 900_000 }, 'PENDING')
    await grant(cNotPaid, true, atDaysAgo(2))
  }, 180_000)

  afterAll(async () => {
    if (campaignIds.length) {
      await prisma.campaign.deleteMany({ where: { id: { in: campaignIds } } })
    }
    // Chiến dịch gửi trong test 409 (nếu có ai sửa code làm nó lọt) — dọn theo tên riêng của suite.
    await prisma.campaign.deleteMany({ where: { name: { contains: `E2E CRM ${stamp}` } } })
    if (orderIds.length) await prisma.order.deleteMany({ where: { id: { in: orderIds } } })
    if (paymentIds.length) await prisma.payment.deleteMany({ where: { id: { in: paymentIds } } })
    if (customerIds.length) {
      // ConsentLog + CampaignRecipient xoá theo CASCADE; trigger chặn UPDATE chứ không chặn DELETE.
      await prisma.customer.deleteMany({ where: { id: { in: customerIds } } })
    }
    if (staffUserId) {
      const deactivated = await prisma.user
        .update({ where: { id: staffUserId }, data: { status: 'INACTIVE' }, select: { id: true } })
        .catch(() => null)
      if (deactivated) await prisma.user.delete({ where: { id: staffUserId } }).catch(() => null)
    }
    await app.close()
  })

  it('phân khúc chỉ tính đơn ĐÃ THU TIỀN: đơn đang mở không vào chi tiêu', async () => {
    const newAfter = await preview('segment=NEW')
    const delta = newAfter.receivable - baseline.get('NEW')!.receivable
    // cNew (5 ngày, 100k), cBig (5 ngày, 3tr), cReturning (10 ngày) — KHÔNG có cNotPaid (đơn PENDING)
    expect(delta).toBe(3)
    expect(newAfter.params.days).toBe(30)

    const highAfter = await preview('segment=HIGH_SPENDER')
    expect(highAfter.receivable - baseline.get('HIGH_SPENDER')!.receivable).toBe(2)
    expect(highAfter.params.amount).toBe(2_000_000)

    const dormantAfter = await preview('segment=DORMANT')
    expect(dormantAfter.receivable - baseline.get('DORMANT')!.receivable).toBe(1)
    expect(dormantAfter.params.days).toBe(60)
  })

  it('mỗi lý do loại trừ đúng một người, và các con số cộng lại bằng số khớp tiêu chí', async () => {
    const after = await preview('segment=RETURNING')
    const before = baseline.get('RETURNING')!

    // 5 khách có ≥ 2 đơn đã thu tiền: quay lại, đã rút, chưa hỏi, bản cũ, đã ẩn danh
    expect(after.matched - before.matched).toBe(5)
    expect(after.receivable - before.receivable).toBe(1)
    expect(after.excluded.revoked - before.excluded.revoked).toBe(1)
    expect(after.excluded.neverAsked - before.excluded.neverAsked).toBe(1)
    expect(after.excluded.stale - before.excluded.stale).toBe(1)
    expect(after.excluded.anonymized - before.excluded.anonymized).toBe(1)

    // Không ai được biến mất lặng lẽ: khớp = bốn lý do loại trừ + số người nhận.
    expect(after.matched).toBe(
      after.excluded.anonymized + after.excluded.neverAsked + after.excluded.revoked + after.excluded.stale + after.receivable,
    )
  })

  it('gửi: số dòng log BẰNG số đã xem trước, và khách không đồng ý không nằm trong log', async () => {
    const before = await preview('segment=RETURNING')
    expect(before.receivable).toBeGreaterThan(0)

    const res = await api()
      .post('/campaigns')
      .set(auth())
      .send({
        name: `E2E CRM ${stamp} đợt 1`,
        message: 'Tuần này giảm 20% món nướng, mời bạn ghé quán.',
        channel: 'SMS',
        segment: 'RETURNING',
        expectedCount: before.receivable,
      })
      .expect(201)

    const campaign = res.body.data as {
      id: number
      segment: string
      channel: string
      previewCount: number
      recipientCount: number
      segmentDays: number | null
      segmentAmount: number | null
    }
    campaignIds.push(campaign.id)

    // TIÊU CHÍ NGHIỆM THU: con số đã xem trước = con số thực tế ghi log
    expect(campaign.recipientCount).toBe(before.receivable)
    expect(campaign.previewCount).toBe(before.receivable)
    expect(campaign.segment).toBe('RETURNING')
    expect(campaign.channel).toBe('SMS')
    // RETURNING không dùng tham số nào ⇒ ghi đúng "không có tham số", không bịa ngưỡng
    expect(campaign.segmentDays).toBeNull()
    expect(campaign.segmentAmount).toBeNull()

    const rows = await prisma.campaignRecipient.findMany({
      where: { campaignId: campaign.id },
      select: { customerId: true },
    })
    expect(rows.length).toBe(before.receivable)

    const logged = new Set(rows.map((row) => row.customerId))
    expect(logged.has(cReturning)).toBe(true)
    // ba người không được nhận: đã rút, chưa từng hỏi, đồng ý bản cũ; và hồ sơ đã ẩn danh
    expect(logged.has(cRevoked)).toBe(false)
    expect(logged.has(cNeverAsked)).toBe(false)
    expect(logged.has(cStale)).toBe(false)
    expect(logged.has(cAnonymized)).toBe(false)
  })

  it('log và nhật ký thao tác không chứa dữ liệu cá nhân', async () => {
    const campaignId = campaignIds[0]
    const row = await prisma.campaignRecipient.findFirst({ where: { campaignId } })
    expect(row).toBeTruthy()
    // Không có cột SĐT/tên: danh tính chỉ trỏ qua `customerId`.
    expect(Object.keys(row!).sort()).toEqual(['campaignId', 'createdAt', 'customerId', 'id'])

    const audit = await prisma.auditLog.findFirst({
      where: { action: 'CAMPAIGN_SENT', entityId: campaignId, entityType: 'CAMPAIGN' },
    })
    expect(audit).toBeTruthy()
    const serialized = JSON.stringify(audit!.after)
    expect(serialized).toContain('RETURNING')
    expect(serialized).not.toContain('0999')
    expect(serialized).not.toContain('Khách quay lại')
  })

  it('danh sách người nhận trả tên + SĐT cho người vận hành, và lần đọc đó có nhật ký truy cập', async () => {
    const campaignId = campaignIds[0]
    const route = 'GET /campaigns/:id/recipients'
    const accessBefore = await prisma.accessLog.count({ where: { route } })

    const res = await api()
      .get(`/campaigns/${campaignId}/recipients?limit=200`)
      .set(auth())
      .expect(200)
    const rows = res.body.data as { customerId: number; name: string; phone: string }[]

    const mine = rows.find((row) => row.customerId === cReturning)
    expect(mine).toBeTruthy()
    expect(mine!.name).toBe('Khách quay lại')
    expect(mine!.phone).toBe(phones.get(cReturning))
    expect(rows.some((row) => row.customerId === cRevoked)).toBe(false)

    const accessAfter = await prisma.accessLog.count({ where: { route } })
    expect(accessAfter).toBeGreaterThan(accessBefore)
  })

  it('ngưỡng ngày là tham số thật của phân khúc, và tham số sai phân khúc bị từ chối', async () => {
    const sixDays = await preview('segment=NEW&days=6')
    // chỉ còn người mua trong 6 ngày qua: cNew và cBig (5 ngày); cReturning là 10 ngày
    expect(sixDays.receivable - baseline.get('NEW')!.receivable).toBe(2)
    expect(sixDays.params.days).toBe(6)

    const threeDays = await preview('segment=NEW&days=3')
    expect(threeDays.receivable - baseline.get('NEW')!.receivable).toBe(0)

    // `days` không thuộc HIGH_SPENDER ⇒ 400, không lặng lẽ bỏ qua
    await api().get('/campaigns/preview?segment=HIGH_SPENDER&days=10').set(auth()).expect(400)
  })

  it('danh sách đổi giữa lúc xem trước và lúc gửi ⇒ 409 và KHÔNG ghi gì', async () => {
    const before = await preview('segment=RETURNING')
    expect(before.receivable).toBeGreaterThan(0)

    // khách đổi ý đúng sau khi người dùng đã nhìn con số
    await grant(cReturning, false, new Date())

    const campaignsBefore = await prisma.campaign.count()
    await api()
      .post('/campaigns')
      .set(auth())
      .send({
        name: `E2E CRM ${stamp} lệch số`,
        message: 'Tin này không được gửi vì danh sách đã đổi.',
        channel: 'SMS',
        segment: 'RETURNING',
        expectedCount: before.receivable,
      })
      .expect(409)

    expect(await prisma.campaign.count()).toBe(campaignsBefore)
    expect(await prisma.campaign.count({ where: { name: `E2E CRM ${stamp} lệch số` } })).toBe(0)
  })

  it('chỉ ADMIN: nhân viên không xem trước, không gửi, không lấy danh sách khách', async () => {
    await api().get('/campaigns/preview?segment=RETURNING').set(asStaff()).expect(403)
    await api()
      .post('/campaigns')
      .set(asStaff())
      .send({
        name: 'STAFF gửi trộm',
        message: 'không được',
        channel: 'SMS',
        segment: 'RETURNING',
        expectedCount: 0,
      })
      .expect(403)
    await api().get('/campaigns').set(asStaff()).expect(403)
    await api().get(`/campaigns/${campaignIds[0]}/recipients`).set(asStaff()).expect(403)
  })
})
