import { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import request from 'supertest'
import { AppModule } from '../src/app.module'
import { HashingService } from '../src/shared/service/hashing.service'
import { PrismaService } from '../src/shared/service/prisma.service'
import { KitchenService } from '../src/routes/kitchen/kitchen.service'
import { AppGateway } from '../src/webSockets/app.gateway'
import { removeBranches } from './helpers/remove-branches'

/**
 * Màn hình bếp (ticket #11, F5) — đi qua HTTP thật.
 *
 * Điều phải chứng minh:
 *  1. Món **chưa gửi bếp** không tồn tại với bếp; gửi xong mới hiện, và gửi hai lần không nhân đôi.
 *  2. Trạng thái bếp đi MỘT chiều (chờ → đang làm → xong); bấm lại cùng trạng thái không sinh nhật
 *     ký trùng, quay lui bị chặn.
 *  3. Huỷ món đã gửi ⇒ biến khỏi snapshot ngay; huỷ món CHƯA gửi thì bếp không liên quan.
 *  4. Snapshot là nguồn sự thật: đơn đã đóng sổ thì món không nằm trên màn hình bếp nữa.
 *  5. Lọc chi nhánh: bếp A không thấy món của B, và STAFF A xin B thì bị ép về A.
 *  6. Sự kiện phát đúng room `branch:<id>` với payload đúng hình dạng snapshot.
 *
 * Độ trễ "dưới 1 giây" không đo ở đây (e2e không mở cổng socket) — đo bằng lượt bấm thật trên
 * trình duyệt, xem biên bản của vé.
 */
describe('Màn hình bếp: gửi bếp, trạng thái, huỷ món, snapshot (e2e)', () => {
  let app: INestApplication
  let prisma: PrismaService
  let gateway: AppGateway
  let hashing: HashingService
  let token: string
  let staffToken: string
  let branchA: { id: number; name: string }
  let branchB: { id: number; name: string }
  let skuId: number
  let secondSkuId: number
  let staffUserId: number
  let branchAdminToken: string
  let branchAdminUserId: number

  const createdOrderIds: number[] = []
  const createdPaymentIds: number[] = []
  const branchIds: number[] = []

  const api = () => request(app.getHttpServer())
  const auth = () => ({ Authorization: `Bearer ${token}` })
  const asStaff = () => ({ Authorization: `Bearer ${staffToken}` })
  const asBranchAdmin = () => ({ Authorization: `Bearer ${branchAdminToken}` })

  const stamp = Date.now().toString().slice(-6)

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile()
    app = moduleRef.createNestApplication()
    await app.init()
    prisma = app.get(PrismaService)
    gateway = app.get(AppGateway)
    hashing = app.get(HashingService)

    const login = await api().post('/auth/login').send({ email: 'admin@order.com', password: '123456' }).expect(201)
    token = login.body.accessToken

    const makeBranch = async (suffix: string, name: string) => {
      const branch = await prisma.branch.create({
        data: {
          code: `E2EKDS${suffix}${stamp}`,
          name,
          address: '12 Nguyễn Huệ, Q.1, TP.HCM',
          logo: 'https://cdn.example.com/logo.png',
          phone: '02838221234',
          taxCode: '0312345678',
          taxRate: 0,
          serviceChargeRate: 0,
          pricesIncludeTax: true,
        },
        select: { id: true, name: true },
      })
      branchIds.push(branch.id)
      return branch
    }
    branchA = await makeBranch('A', 'Bếp A E2E')
    branchB = await makeBranch('B', 'Bếp B E2E')

    const skus = await prisma.sKU.findMany({ where: { deletedAt: null }, take: 2, select: { id: true } })
    expect(skus.length).toBe(2)
    skuId = skus[0].id
    secondSkuId = skus[1].id

    // Nhân viên của chi nhánh A. Tạo thẳng bằng Prisma: `POST /users` đòi vé step-up, mà thứ test
    // này cần là MỘT tài khoản STAFF có chi nhánh — không phải kiểm luồng tạo tài khoản.
    const staffRole = await prisma.role.findFirst({ where: { name: 'STAFF' } })
    const staffEmail = `e2e-kds-staff-${stamp}@example.com`
    const createdStaff = await prisma.user.create({
      data: {
        email: staffEmail,
        password: await hashing.hashPassword('123456'),
        name: 'Nhân viên bếp A',
        status: 'ACTIVE',
        branchId: branchA.id,
        roleId: staffRole!.id,
      },
      select: { id: true },
    })
    staffUserId = createdStaff.id

    const staffLogin = await api().post('/auth/login').send({ email: staffEmail, password: '123456' }).expect(201)
    staffToken = staffLogin.body.accessToken

    // ADMIN CÓ chi nhánh: tài khoản của chuỗi nhưng được giao đứng một chi nhánh. Màn hình bếp của
    // người này phải là bếp A, không phải cả chuỗi — đó là yêu cầu "đăng nhập ở chi nhánh nào chỉ
    // biết chi nhánh đó".
    const adminRole = await prisma.role.findFirst({ where: { name: 'ADMIN' } })
    const branchAdminEmail = `e2e-kds-branch-admin-${stamp}@example.com`
    const createdBranchAdmin = await prisma.user.create({
      data: {
        email: branchAdminEmail,
        password: await hashing.hashPassword('123456'),
        name: 'Quản lý chi nhánh A',
        status: 'ACTIVE',
        branchId: branchA.id,
        roleId: adminRole!.id,
      },
      select: { id: true },
    })
    branchAdminUserId = createdBranchAdmin.id

    const branchAdminLogin = await api()
      .post('/auth/login')
      .send({ email: branchAdminEmail, password: '123456' })
      .expect(201)
    branchAdminToken = branchAdminLogin.body.accessToken
  }, 120_000)

  afterAll(async () => {
    if (createdOrderIds.length) {
      await prisma.productSKUSnapshot.deleteMany({ where: { orderId: { in: createdOrderIds } } })
      await prisma.order.deleteMany({ where: { id: { in: createdOrderIds } } })
    }
    if (createdPaymentIds.length) {
      await prisma.payment.deleteMany({ where: { id: { in: createdPaymentIds } } })
    }
    for (const userId of [staffUserId, branchAdminUserId].filter(Boolean)) {
      // Audit của lượt chạy này trỏ tới nhân viên (khoá ngoại NoAction) nên có thể không xoá được;
      // khi đó tắt hoạt động là đủ để nó không lọt vào con số của quản lý.
      const stillActive = await prisma.user
        .update({ where: { id: userId }, data: { status: 'INACTIVE' }, select: { id: true } })
        .catch(() => null)
      if (stillActive) {
        await prisma.user.delete({ where: { id: userId } }).catch(() => null)
      }
      await prisma.user.delete({ where: { id: userId } }).catch(() => null)
    }
    if (branchIds.length) await removeBranches(prisma, branchIds)
    await app.close()
  })

  /** Đơn + payment + dòng món, tạo thẳng bằng Prisma (luồng tạo đơn đã có test riêng). */
  const makeOrder = async ({
    branch = 'A',
    status = 'PENDING',
    itemCount = 2,
  }: {
    branch?: 'A' | 'B'
    status?: 'PENDING' | 'PAID' | 'CANCELLED'
    itemCount?: 1 | 2
  } = {}) => {
    const branchId = branch === 'A' ? branchA.id : branchB.id
    const lines = [
      { skuId, productName: 'Phở bò bếp', skuValue: 'Lớn', quantity: 2, skuPrice: 20000 },
      ...(itemCount === 2
        ? [{ skuId: secondSkuId, productName: 'Trà đá bếp', skuValue: 'Ly', quantity: 1, skuPrice: 10000 }]
        : []),
    ]
    const subtotal = lines.reduce((total, line) => total + line.quantity * line.skuPrice, 0)

    const payment = await prisma.payment.create({
      data: { amount: subtotal, method: 'CASH', status: status === 'PAID' ? 'SUCCESS' : 'PENDING', branchId },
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

  const snapshotOf = async (branchId: number) => {
    const res = await api().get(`/kitchen/items?branchId=${branchId}`).set(auth()).expect(200)
    return res.body.data as {
      items: { id: number; orderId: number; kitchenStatus: string; branchId: number; sentToKitchenAt: string }[]
      counts: { PENDING: number; COOKING: number; READY: number }
      branchId: number | null
      serverTime: string
    }
  }

  it('món mới gọi CHƯA gửi bếp thì bếp không thấy; gửi xong mới hiện kèm phiếu bếp', async () => {
    const order = await makeOrder()
    const itemIds = order.items.map((item) => item.id)

    const before = await snapshotOf(branchA.id)
    for (const id of itemIds) expect(before.items.map((item) => item.id)).not.toContain(id)

    const sent = await api()
      .post(`/kitchen/orders/${order.id}/send`)
      .set(auth())
      .send({})
      .expect(200)

    expect(sent.body.data.items).toHaveLength(2)
    for (const item of sent.body.data.items) {
      expect(item.kitchenStatus).toBe('PENDING')
      expect(item.branchId).toBe(branchA.id)
      expect(item.sentToKitchenAt).toBeTruthy()
    }
    // phiếu bếp: đủ dữ liệu in, KHÔNG có giá
    expect(sent.body.data.ticket.items).toHaveLength(2)
    expect(sent.body.data.ticket.branchName).toBe(branchA.name)
    expect(sent.body.data.ticket.items[0].productName).toBe('Phở bò bếp')
    expect(sent.body.data.ticket.items[0].quantity).toBe(2)
    expect(JSON.stringify(sent.body.data.ticket)).not.toContain('20000')

    const after = await snapshotOf(branchA.id)
    const seen = after.items.filter((item) => item.orderId === order.id)
    expect(seen).toHaveLength(2)
    expect(after.counts.PENDING).toBeGreaterThanOrEqual(2)

    // Nhật ký: ai gửi, gửi món nào
    const audit = await prisma.auditLog.findFirst({
      where: { action: 'KITCHEN_ITEM_SENT', entityId: order.id },
      orderBy: { id: 'desc' },
    })
    expect(audit).toBeTruthy()

    /**
     * Chi tiết đơn phải MANG trạng thái bếp. Thiếu trường này ở schema Zod của đơn là bộ serialize
     * lặng lẽ bỏ đi, và chi tiết đơn không bao giờ hiện được "đang làm / xong" — lỗi im lặng đúng
     * kiểu bộ lọc trường.
     */
    const detail = await api().get(`/orders/${order.id}`).set(auth()).expect(200)
    const detailItems = (detail.body.items ?? []) as { id: number; kitchenStatus?: string; sentToKitchenAt?: string }[]
    expect(detailItems.length).toBeGreaterThan(0)
    expect(detailItems[0].kitchenStatus).toBe('PENDING')
    expect(detailItems[0].sentToKitchenAt).toBeTruthy()
  })

  it('gửi lại khi không còn món mới ⇒ 400 và không nhân đôi món trên bếp', async () => {
    const order = await makeOrder()
    await api().post(`/kitchen/orders/${order.id}/send`).set(auth()).send({}).expect(200)

    const again = await api().post(`/kitchen/orders/${order.id}/send`).set(auth()).send({})
    expect(again.status).toBe(400)
    expect(again.body.message).toBe('Error.KitchenNothingToSend')

    const snapshot = await snapshotOf(branchA.id)
    expect(snapshot.items.filter((item) => item.orderId === order.id)).toHaveLength(2)
  })

  it('gửi theo danh sách món: chỉ món được chọn, món đã gửi thì bỏ qua, món lạ bị từ chối', async () => {
    const order = await makeOrder()
    const [first, second] = order.items

    const one = await api()
      .post(`/kitchen/orders/${order.id}/send`)
      .set(auth())
      .send({ itemIds: [first.id] })
      .expect(200)
    expect(one.body.data.items.map((item: { id: number }) => item.id)).toEqual([first.id])

    // first đã gửi rồi -> bỏ qua, chỉ gửi second
    const rest = await api()
      .post(`/kitchen/orders/${order.id}/send`)
      .set(auth())
      .send({ itemIds: [first.id, second.id] })
      .expect(200)
    expect(rest.body.data.items.map((item: { id: number }) => item.id)).toEqual([second.id])

    const stray = await api()
      .post(`/kitchen/orders/${order.id}/send`)
      .set(auth())
      .send({ itemIds: [999_999_999] })
    expect(stray.status).toBe(400)
    expect(stray.body.message).toBe('Error.OrderItemNotFound')
  })

  it('trạng thái bếp đi một chiều; bấm lại cùng trạng thái không sinh nhật ký trùng', async () => {
    const order = await makeOrder({ itemCount: 1 })
    const item = order.items[0]
    await api().post(`/kitchen/orders/${order.id}/send`).set(auth()).send({}).expect(200)

    const cooking = await api()
      .patch(`/kitchen/items/${item.id}/status`)
      .set(auth())
      .send({ status: 'COOKING' })
      .expect(200)
    expect(cooking.body.data.kitchenStatus).toBe('COOKING')

    const ready = await api()
      .patch(`/kitchen/items/${item.id}/status`)
      .set(auth())
      .send({ status: 'READY' })
      .expect(200)
    expect(ready.body.data.kitchenStatus).toBe('READY')

    // quay lui bị chặn
    const back = await api().patch(`/kitchen/items/${item.id}/status`).set(auth()).send({ status: 'COOKING' })
    expect(back.status).toBe(400)
    expect(back.body.message).toBe('Error.KitchenStatusCannotGoBack')

    // bấm lại "xong" lần nữa (hai máy cùng bấm) -> 200, không thêm nhật ký
    const auditsBefore = await prisma.auditLog.count({
      where: { action: 'KITCHEN_ITEM_STATUS_CHANGED', entityId: order.id },
    })
    await api().patch(`/kitchen/items/${item.id}/status`).set(auth()).send({ status: 'READY' }).expect(200)
    const auditsAfter = await prisma.auditLog.count({
      where: { action: 'KITCHEN_ITEM_STATUS_CHANGED', entityId: order.id },
    })
    expect(auditsAfter).toBe(auditsBefore)
    expect(auditsBefore).toBe(2)
  })

  it('chưa gửi bếp thì không đổi được trạng thái', async () => {
    const order = await makeOrder({ itemCount: 1 })
    const res = await api()
      .patch(`/kitchen/items/${order.items[0].id}/status`)
      .set(auth())
      .send({ status: 'COOKING' })
    expect(res.status).toBe(400)
    expect(res.body.message).toBe('Error.KitchenItemNotSent')
  })

  it('huỷ món đã gửi bếp ⇒ biến khỏi màn hình bếp, dòng vẫn còn trong đơn để đối soát', async () => {
    const order = await makeOrder()
    const [first, second] = order.items
    await api().post(`/kitchen/orders/${order.id}/send`).set(auth()).send({}).expect(200)

    await api()
      .post(`/orders/${order.id}/items/${second.id}/void`)
      .set(auth())
      .send({ reason: 'Bếp báo hết nguyên liệu' })
      .expect(201)

    const snapshot = await snapshotOf(branchA.id)
    const seen = snapshot.items.filter((item) => item.orderId === order.id).map((item) => item.id)
    expect(seen).toContain(first.id)
    expect(seen).not.toContain(second.id)

    // dòng vẫn nằm trong đơn với dấu vết huỷ
    const row = await prisma.productSKUSnapshot.findUnique({ where: { id: second.id } })
    expect(row?.voidedAt).toBeTruthy()
    expect(row?.voidReason).toBe('Bếp báo hết nguyên liệu')
  })

  it('đơn đã thu tiền thì món không còn trên màn hình bếp', async () => {
    const order = await makeOrder()
    await api().post(`/kitchen/orders/${order.id}/send`).set(auth()).send({}).expect(200)
    expect((await snapshotOf(branchA.id)).items.filter((item) => item.orderId === order.id)).toHaveLength(2)

    await prisma.order.update({ where: { id: order.id }, data: { status: 'PAID' } })

    const snapshot = await snapshotOf(branchA.id)
    expect(snapshot.items.filter((item) => item.orderId === order.id)).toHaveLength(0)
  })

  it('lọc chi nhánh: bếp A không thấy món của B, STAFF A xin chi nhánh B thì bị ép về A', async () => {
    const orderA = await makeOrder({ branch: 'A' })
    const orderB = await makeOrder({ branch: 'B' })
    await api().post(`/kitchen/orders/${orderA.id}/send`).set(auth()).send({}).expect(200)
    await api().post(`/kitchen/orders/${orderB.id}/send`).set(auth()).send({}).expect(200)

    const onlyA = await snapshotOf(branchA.id)
    const idsA = onlyA.items.map((item) => item.id)
    expect(idsA).toContain(orderA.items[0].id)
    expect(idsA).not.toContain(orderB.items[0].id)
    expect(onlyA.branchId).toBe(branchA.id)

    // ADMIN của chuỗi (KHÔNG gắn chi nhánh) không truyền branchId -> 400, không phải "mọi chi nhánh".
    // Trước đây rơi về toàn hệ thống: bếp của hai quán trộn thành một hàng đợi, món ra nhầm quán.
    const noBranch = await api().get('/kitchen/items').set(auth()).expect(400)
    expect(noBranch.body.message).toBe('Error.BranchRequired')

    // ADMIN chọn B -> chỉ món của B, không lẫn món của A
    const adminB = await snapshotOf(branchB.id)
    expect(adminB.branchId).toBe(branchB.id)
    const adminIds = adminB.items.map((item) => item.id)
    expect(adminIds).toContain(orderB.items[0].id)
    expect(adminIds).not.toContain(orderA.items[0].id)

    // ADMIN CÓ gắn chi nhánh A: đăng nhập ở A thì chỉ biết A, kể cả khi xin B
    const adminAskB = await api().get(`/kitchen/items?branchId=${branchB.id}`).set(asBranchAdmin()).expect(200)
    expect(adminAskB.body.data.branchId).toBe(branchA.id)
    const adminOwnIds = (adminAskB.body.data.items as { id: number }[]).map((item) => item.id)
    expect(adminOwnIds).not.toContain(orderB.items[0].id)

    // STAFF A xin B -> bị ép về A (không lộ món chi nhánh khác)
    const staffAskB = await api().get(`/kitchen/items?branchId=${branchB.id}`).set(asStaff()).expect(200)
    expect(staffAskB.body.data.branchId).toBe(branchA.id)
    const staffIds = (staffAskB.body.data.items as { id: number }[]).map((item) => item.id)
    expect(staffIds).not.toContain(orderB.items[0].id)

    // STAFF A đổi trạng thái món của B -> không tìm thấy (không xác nhận món đó có tồn tại)
    const cross = await api()
      .patch(`/kitchen/items/${orderB.items[0].id}/status`)
      .set(asStaff())
      .send({ status: 'COOKING' })
    expect(cross.status).toBe(404)
    expect(cross.body.message).toBe('Error.KitchenItemNotFound')

    // STAFF A gửi bếp đơn của B -> không tìm thấy đơn
    const staffSendB = await api().post(`/kitchen/orders/${orderB.id}/send`).set(asStaff()).send({})
    expect(staffSendB.status).toBe(404)
  })

  /**
   * Socket là đường thứ hai vào cùng dữ liệu, và trước đây nó không lọc chi nhánh: snapshot thì ép
   * về chi nhánh mình, còn `join-room` chỉ kiểm tiền tố `branch:` — STAFF chi nhánh A emit
   * `join-room { roomId: 'branch:<B>' }` là nhận món của bếp B theo thời gian thực.
   */
  it('socket: không vào được room chi nhánh khác, ADMIN thì được', async () => {
    const makeSocket = (data: { userId?: number; roleName?: string }) =>
      ({ data, join: jest.fn(), emit: jest.fn() }) as any

    const admin = await prisma.user.findUnique({ where: { email: 'admin@order.com' }, select: { id: true } })

    // chi nhánh của mình: vào được
    const ownStaff = makeSocket({ userId: staffUserId, roleName: 'STAFF' })
    await gateway.handleJoinRoom({ roomId: `branch:${branchA.id}` }, ownStaff)
    expect(ownStaff.join).toHaveBeenCalledWith(`branch:${branchA.id}`)

    // chi nhánh khác: chặn
    const crossStaff = makeSocket({ userId: staffUserId, roleName: 'STAFF' })
    await expect(gateway.handleJoinRoom({ roomId: `branch:${branchB.id}` }, crossStaff)).rejects.toMatchObject({
      message: 'Error.PermissionDenied',
    })
    expect(crossStaff.join).not.toHaveBeenCalled()

    // ADMIN cấp tổng: mọi chi nhánh
    const adminSocket = makeSocket({ userId: admin!.id, roleName: 'ADMIN' })
    await gateway.handleJoinRoom({ roomId: `branch:${branchB.id}` }, adminSocket)
    expect(adminSocket.join).toHaveBeenCalledWith(`branch:${branchB.id}`)

    // tên room không phải chi nhánh: chặn
    const weird = makeSocket({ userId: staffUserId, roleName: 'STAFF' })
    await expect(gateway.handleJoinRoom({ roomId: 'branch:abc' }, weird)).rejects.toMatchObject({
      message: 'Error.RoomNotAllowed',
    })
  })

  it('sự kiện phát đúng room chi nhánh với payload đúng hình dạng snapshot', async () => {
    const calls: { room: string; event: string; payload: any }[] = []
    /**
     * `AppGateway` được provide ở BA module (Shared, WebSockets, Orders), nên `app.get(AppGateway)`
     * không chắc trả đúng bản mà `KitchenService`/`SharedOrdersRepo` đang giữ. Lấy instance từ chính
     * service để chắc chắn thay đúng chỗ phát sự kiện.
     */
    const serviceGateway = (app.get(KitchenService, { strict: false }) as unknown as { appGateway: AppGateway })
      .appGateway
    const original = (serviceGateway as any).server
    ;(serviceGateway as any).server = {
      to: (room: string) => ({
        emit: (event: string, payload: any) => calls.push({ room, event, payload }),
      }),
    }

    try {
      const order = await makeOrder()
      await api().post(`/kitchen/orders/${order.id}/send`).set(auth()).send({}).expect(200)

      const sentEvent = calls.find((call) => call.event === 'kitchen-items-sent')
      expect(sentEvent).toBeTruthy()
      expect(sentEvent!.room).toBe(`branch:${branchA.id}`)
      expect(sentEvent!.payload.items).toHaveLength(2)
      expect(sentEvent!.payload.items[0].kitchenStatus).toBe('PENDING')
      expect(sentEvent!.payload.items[0]).toHaveProperty('sentToKitchenAt')

      const itemId = order.items[0].id
      await api().patch(`/kitchen/items/${itemId}/status`).set(auth()).send({ status: 'COOKING' }).expect(200)
      const statusEvent = calls.find((call) => call.event === 'kitchen-item-status')
      expect(statusEvent).toBeTruthy()
      expect(statusEvent!.room).toBe(`branch:${branchA.id}`)
      expect(statusEvent!.payload.item.id).toBe(itemId)
      expect(statusEvent!.payload.item.kitchenStatus).toBe('COOKING')

      await api()
        .post(`/orders/${order.id}/items/${itemId}/void`)
        .set(auth())
        .send({ reason: 'Khách đổi ý' })
        .expect(201)
      const voidEvent = calls.find((call) => call.event === 'kitchen-item-voided')
      expect(voidEvent).toBeTruthy()
      expect(voidEvent!.room).toBe(`branch:${branchA.id}`)
      expect(voidEvent!.payload.itemId).toBe(itemId)
    } finally {
      ;(serviceGateway as any).server = original
    }
  })
})
