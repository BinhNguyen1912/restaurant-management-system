import { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import request from 'supertest'
import { AppModule } from '../src/app.module'
import { PrismaService } from '../src/shared/service/prisma.service'
import { HashingService } from '../src/shared/service/hashing.service'
import { removeBranches } from './helpers/remove-branches'

/**
 * Chuyển đơn sang bàn khác — nghiệp vụ quầy thu ngân VN ("khách xin đổi bàn"). Trước đây phải làm
 * bằng "huỷ đơn + tạo lại": mất phần đã báo bếp và hoá đơn cũ vẫn nằm trong sổ.
 *
 * Điều phải chứng minh:
 *  - đơn đổi bàn, TIỀN KHÔNG ĐỔI, phiên QR của khách đi theo đơn;
 *  - bàn đích bị chiếm nguyên tử: hai thu ngân chuyển cùng lúc về một bàn thì đúng một người thắng;
 *  - bàn cũ chỉ trả về trống khi không còn ai (còn đơn sống hoặc còn khách thì giữ nguyên);
 *  - bàn đích phải CÙNG CHI NHÁNH, còn dùng được, chưa ai ngồi, chưa bị đặt trước;
 *  - đơn đã thu tiền / đã huỷ / không gắn bàn thì không chuyển;
 *  - nhật ký audit ghi bàn cũ → bàn mới, và `/audit-logs` vẫn đọc được sau khi thêm action mới.
 */
describe('Chuyển đơn sang bàn khác (e2e)', () => {
  let app: INestApplication
  let prisma: PrismaService
  let token: string
  let adminId: number
  let branchId: number
  let otherBranchId: number
  let areaId: number
  let otherAreaId: number
  let skuId: number

  const createdOrderIds: number[] = []
  const createdPaymentIds: number[] = []
  const createdTableIds: number[] = []
  const createdGuestIds: number[] = []
  const createdUserIds: number[] = []
  const createdAreaIds: number[] = []
  const createdReservationIds: number[] = []

  const api = () => request(app.getHttpServer())
  const auth = () => ({ Authorization: `Bearer ${token}` })

  const makeBranch = (label: string) =>
    prisma.branch.create({
      data: {
        code: `E2ETR${label}${Date.now().toString().slice(-6)}`,
        name: `Nhà hàng chuyển bàn ${label}`,
        address: '1 Lê Lợi, Q.1, TP.HCM',
        logo: '',
        phone: '02838220000',
        taxRate: 0,
        serviceChargeRate: 0,
        pricesIncludeTax: true,
        isActive: true,
      },
    })

  const makeArea = async (branch: number, label: string) => {
    const area = await prisma.area.create({ data: { name: `Khu ${label} ${Date.now()}`, branchId: branch } })
    createdAreaIds.push(area.id)
    return area
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile()
    app = moduleRef.createNestApplication()
    await app.init()
    prisma = app.get(PrismaService)

    const login = await api().post('/auth/login').send({ email: 'admin@order.com', password: '123456' }).expect(201)
    token = login.body.accessToken
    const admin = await prisma.user.findFirst({ where: { email: 'admin@order.com' }, select: { id: true } })
    adminId = admin!.id

    const branch = await makeBranch('A')
    branchId = branch.id
    const otherBranch = await makeBranch('B')
    otherBranchId = otherBranch.id
    areaId = (await makeArea(branchId, 'A')).id
    otherAreaId = (await makeArea(otherBranchId, 'B')).id

    const sku = await prisma.sKU.findFirst({ where: { deletedAt: null }, select: { id: true } })
    skuId = sku!.id
  }, 120_000)

  afterAll(async () => {
    if (createdReservationIds.length) {
      await prisma.reservation.deleteMany({ where: { id: { in: createdReservationIds } } })
    }
    if (createdOrderIds.length) {
      await prisma.productSKUSnapshot.deleteMany({ where: { orderId: { in: createdOrderIds } } })
      await prisma.order.deleteMany({ where: { id: { in: createdOrderIds } } })
    }
    if (createdPaymentIds.length) {
      await prisma.payment.deleteMany({ where: { id: { in: createdPaymentIds } } })
    }
    if (createdGuestIds.length) {
      await prisma.guest.deleteMany({ where: { id: { in: createdGuestIds } } })
    }
    if (createdTableIds.length) {
      await prisma.tableNode.deleteMany({ where: { id: { in: createdTableIds } } })
    }
    if (createdUserIds.length) {
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } })
    }
    if (createdAreaIds.length) {
      await prisma.area.deleteMany({ where: { id: { in: createdAreaIds } } })
    }
    // Chi nhánh ở lại: `AuditLog` là append-only và các dòng audit trỏ tới nó (khoá ngoại) — helper
    // xoá được thì xoá, vướng khoá ngoại thì tắt hoạt động.
    await removeBranches(prisma, [branchId, otherBranchId].filter(Boolean) as number[])
    await app.close()
  })

  /** bàn mới tinh; mặc định thuộc chi nhánh chính */
  const makeTable = async ({
    status = 'AVAILABLE',
    branch = branchId,
    area = areaId,
  }: { status?: 'AVAILABLE' | 'OCCUPIED' | 'RESERVED' | 'OUT_OF_SERVICE' | 'HIDE'; branch?: number; area?: number } = {}) => {
    const table = await prisma.tableNode.create({
      data: {
        name: `bàn ${Date.now()}-${Math.round(Math.random() * 10_000)}`,
        seats: 4,
        type: 'TABLE',
        status,
        positionX: 0,
        positionY: 0,
        width: 60,
        height: 60,
        imageUrl: '',
        areaId: area,
        branchId: branch,
        token: `e2etf${Date.now()}${Math.round(Math.random() * 10_000)}`,
      },
    })
    createdTableIds.push(table.id)
    return table
  }

  /** mở bàn bằng endpoint thật: `openedAt`/`openedById` chỉ có khi nhân viên mở */
  const openTable = (tableId: number) => api().post(`/table-node/${tableId}/open`).set(auth()).expect(201)

  const makeGuest = async (tableId: number, name = 'Khách E2E') => {
    const guest = await prisma.guest.create({ data: { name, tableNodeId: tableId } })
    createdGuestIds.push(guest.id)
    return guest
  }

  const makeOrder = async ({
    tableNodeId,
    status = 'PENDING',
    paymentStatus = 'PENDING',
    guestId = null,
    branch = branchId,
  }: {
    tableNodeId: number | null
    status?: 'PENDING' | 'CONFIRMED' | 'PREPARING' | 'READY' | 'COMPLETED' | 'PAID' | 'CANCELLED'
    paymentStatus?: 'PENDING' | 'SUCCESS'
    guestId?: number | null
    branch?: number
  }) => {
    const amount = 40_000
    const payment = await prisma.payment.create({
      data: { amount, method: 'CASH', status: paymentStatus, branchId: branch },
    })
    createdPaymentIds.push(payment.id)

    const order = await prisma.order.create({
      data: {
        paymentId: payment.id,
        branchId: branch,
        status,
        type: 'AT_TABLE',
        subtotal: amount,
        grandTotal: amount,
        currency: 'VND',
        tableNodeId,
        guestId,
        items: {
          create: [
            {
              skuId,
              productName: 'Phở bò',
              skuValue: 'Lớn',
              quantity: 2,
              skuPrice: 20_000,
              image: '',
              productTranslations: [],
            },
          ],
        },
      },
    })
    createdOrderIds.push(order.id)
    return order
  }

  const transfer = (orderId: number, tableNodeId: number, reason?: string) =>
    api().post(`/orders/${orderId}/transfer-table`).set(auth()).send({ tableNodeId, reason })

  it('chuyển sang bàn trống: đổi bàn, tiền không đổi, khách đi theo, bàn cũ trả về trống, có nhật ký', async () => {
    const from = await makeTable()
    const to = await makeTable()
    await openTable(from.id)
    const guest = await makeGuest(from.id)
    const order = await makeOrder({ tableNodeId: from.id, guestId: guest.id })

    const res = await transfer(order.id, to.id, 'khách xin bàn gần cửa sổ').expect(201)

    // đơn đổi bàn, TIỀN KHÔNG ĐỔI
    expect(res.body.orderId).toBe(order.id)
    expect(res.body.tableNodeId).toBe(to.id)
    expect(res.body.tableName).toBe(to.name)
    // bàn cũ không còn ai -> báo cho thu ngân biết đã trả bàn
    expect(res.body.fromTableReleased).toBe(true)
    const after = await prisma.order.findUnique({ where: { id: order.id } })
    expect(Number(after!.grandTotal)).toBe(40_000)
    expect(after!.tableNodeId).toBe(to.id)

    // bàn đích thành bàn có khách, do chính người chuyển mở
    const toAfter = await prisma.tableNode.findUnique({ where: { id: to.id } })
    expect(toAfter!.status).toBe('OCCUPIED')
    expect(toAfter!.openedAt).toBeTruthy()
    expect(toAfter!.openedById).toBe(adminId)

    // bàn cũ không còn ai -> trả về trống, xoá phiên
    const fromAfter = await prisma.tableNode.findUnique({ where: { id: from.id } })
    expect(fromAfter!.status).toBe('AVAILABLE')
    expect(fromAfter!.openedAt).toBeNull()
    expect(fromAfter!.openedById).toBeNull()

    // phiên QR của khách phải trỏ về bàn mới, nếu không khách gọi thêm món vẫn vào bàn cũ
    const guestAfter = await prisma.guest.findUnique({ where: { id: guest.id } })
    expect(guestAfter!.tableNodeId).toBe(to.id)

    const audit = await prisma.auditLog.findFirst({
      where: { action: 'ORDER_TABLE_TRANSFERRED', entityId: order.id },
      orderBy: { id: 'desc' },
    })
    expect(audit?.reason).toBe('khách xin bàn gần cửa sổ')
    expect((audit?.before as { tableNodeId: number }).tableNodeId).toBe(from.id)
    expect((audit?.after as { tableNodeId: number }).tableNodeId).toBe(to.id)
  })

  it('bàn cũ còn đơn khác đang mở ⇒ bàn cũ KHÔNG bị đóng', async () => {
    const from = await makeTable()
    const to = await makeTable()
    await openTable(from.id)
    const movedOrder = await makeOrder({ tableNodeId: from.id, guestId: (await makeGuest(from.id, 'Khách 1')).id })
    await makeOrder({ tableNodeId: from.id, guestId: (await makeGuest(from.id, 'Khách 2')).id })

    await transfer(movedOrder.id, to.id).expect(201)

    const fromAfter = await prisma.tableNode.findUnique({ where: { id: from.id } })
    expect(fromAfter!.status).toBe('OCCUPIED')
    expect(fromAfter!.openedAt).toBeTruthy()
    // khách còn lại vẫn gọi món được: phiên của họ không bị đóng
    const guest2 = await prisma.guest.findFirst({ where: { tableNodeId: from.id, deletedAt: null } })
    expect(guest2).toBeTruthy()
  })

  it('bàn cũ còn đơn COMPLETED chưa thu ⇒ không đóng (chuyển bàn không được là đường vòng đóng bàn)', async () => {
    const from = await makeTable()
    const to = await makeTable()
    await openTable(from.id)
    const movedOrder = await makeOrder({ tableNodeId: from.id, guestId: (await makeGuest(from.id)).id })
    await makeOrder({ tableNodeId: from.id, status: 'COMPLETED' })

    await transfer(movedOrder.id, to.id).expect(201)

    const fromAfter = await prisma.tableNode.findUnique({ where: { id: from.id } })
    expect(fromAfter!.status).toBe('OCCUPIED')
    expect(fromAfter!.openedAt).toBeTruthy()
  })

  it('bàn đích đang có khách ⇒ 409 Error.TargetTableNotAvailable', async () => {
    const from = await makeTable()
    const to = await makeTable()
    await openTable(from.id)
    await openTable(to.id)
    const order = await makeOrder({ tableNodeId: from.id, guestId: (await makeGuest(from.id)).id })

    const res = await transfer(order.id, to.id).expect(409)
    expect(res.body.message).toBe('Error.TargetTableNotAvailable')

    // đơn vẫn ở bàn cũ, không có thay đổi nửa vời
    const after = await prisma.order.findUnique({ where: { id: order.id } })
    expect(after!.tableNodeId).toBe(from.id)
  })

  it('bàn đích đang chờ khách đặt trước tới ⇒ 400 Error.TargetTableReserved (không chiếm lượt của khách khác)', async () => {
    const from = await makeTable()
    const reserved = await makeTable({ status: 'RESERVED' })
    /**
     * Lượt **đang diễn ra**, dựng thẳng bằng DB: API chỉ nhận giờ tương lai, còn đây là hình dạng có
     * thật của "khách đặt 19:00 hôm qua cho 19:00 hôm nay, lễ tân đã xác nhận".
     */
    const hold = await prisma.reservation.create({
      data: {
        userId: adminId!,
        createdById: adminId,
        customerName: 'Khách đang tới',
        customerPhone: '0900000000',
        guestCount: 2,
        reservationTime: new Date(Date.now() - 20 * 60_000),
        hasPreOrder: false,
        status: 'CONFIRMED',
        tableNodeId: reserved.id,
        branchId,
      },
    })
    createdReservationIds.push(hold.id)

    await openTable(from.id)
    const order = await makeOrder({ tableNodeId: from.id })

    const res = await transfer(order.id, reserved.id).expect(400)
    expect(res.body.message).toBe('Error.TargetTableReserved')
  })

  it('bàn chỉ bật cờ RESERVED mà không có lượt nào đang giữ: chuyển được (cờ không còn là cổng)', async () => {
    // Cờ bật cho mọi lượt chưa kết thúc, kể cả lượt tuần sau; lễ tân phải xếp được khách vãng lai
    // vào bàn đó trong khung giờ đang trống (ticket #04).
    const from = await makeTable()
    const futureOnly = await makeTable({ status: 'RESERVED' })
    await openTable(from.id)
    const order = await makeOrder({ tableNodeId: from.id })

    await transfer(order.id, futureOnly.id).expect(201)
    const moved = await prisma.order.findUniqueOrThrow({ where: { id: order.id } })
    expect(moved.tableNodeId).toBe(futureOnly.id)
  })

  it('bàn đích hỏng ⇒ 400 Error.TableBrokenOrUnavailable', async () => {
    const from = await makeTable()
    const broken = await makeTable({ status: 'OUT_OF_SERVICE' })
    await openTable(from.id)
    const order = await makeOrder({ tableNodeId: from.id })

    const res = await transfer(order.id, broken.id).expect(400)
    expect(res.body.message).toBe('Error.TableBrokenOrUnavailable')
  })

  it('chuyển sang chính bàn đang ngồi ⇒ 400 Error.SameTableSelected', async () => {
    const from = await makeTable()
    await openTable(from.id)
    const order = await makeOrder({ tableNodeId: from.id })

    const res = await transfer(order.id, from.id).expect(400)
    expect(res.body.message).toBe('Error.SameTableSelected')
  })

  it('đơn đã thu tiền ⇒ 400 Error.OrderAlreadyPaidCannotChangeTable', async () => {
    const from = await makeTable()
    const to = await makeTable()
    await openTable(from.id)
    const order = await makeOrder({ tableNodeId: from.id, status: 'PAID', paymentStatus: 'SUCCESS' })

    const res = await transfer(order.id, to.id).expect(400)
    expect(res.body.message).toBe('Error.OrderAlreadyPaidCannotChangeTable')
    // bàn đích không bị chiếm
    const toAfter = await prisma.tableNode.findUnique({ where: { id: to.id } })
    expect(toAfter!.status).toBe('AVAILABLE')
  })

  it('đơn đã huỷ ⇒ 400 Error.OrderCancelledCannotChange', async () => {
    const from = await makeTable()
    const to = await makeTable()
    const order = await makeOrder({ tableNodeId: from.id, status: 'CANCELLED' })

    const res = await transfer(order.id, to.id).expect(400)
    expect(res.body.message).toBe('Error.OrderCancelledCannotChange')
  })

  it('đơn không gắn bàn (mang về) ⇒ 400 Error.OrderHasNoTable', async () => {
    const to = await makeTable()
    const order = await makeOrder({ tableNodeId: null })

    const res = await transfer(order.id, to.id).expect(400)
    expect(res.body.message).toBe('Error.OrderHasNoTable')
  })

  it('bàn đích của chi nhánh khác ⇒ 400 Error.TableNotFound', async () => {
    const from = await makeTable()
    const otherBranchTable = await makeTable({ branch: otherBranchId, area: otherAreaId })
    await openTable(from.id)
    const order = await makeOrder({ tableNodeId: from.id })

    const res = await transfer(order.id, otherBranchTable.id).expect(400)
    expect(res.body.message).toBe('Error.TableNotFound')
  })

  it('hai thu ngân chuyển cùng lúc vào một bàn ⇒ đúng một thắng, một nhận 409', async () => {
    const fromA = await makeTable()
    const fromB = await makeTable()
    const target = await makeTable()
    await openTable(fromA.id)
    await openTable(fromB.id)
    const orderA = await makeOrder({ tableNodeId: fromA.id })
    const orderB = await makeOrder({ tableNodeId: fromB.id })

    const [first, second] = await Promise.all([transfer(orderA.id, target.id), transfer(orderB.id, target.id)])
    const statuses = [first.status, second.status].sort()
    expect(statuses).toEqual([201, 409])

    // đúng MỘT đơn nằm ở bàn đích (không có chuyện hai đơn chen vào một bàn)
    const ordersOnTarget = await prisma.order.count({ where: { tableNodeId: target.id, deletedAt: null } })
    expect(ordersOnTarget).toBe(1)
  })

  it('thu ngân chi nhánh khác không chuyển được đơn của chi nhánh này', async () => {
    const hashing = app.get(HashingService)
    const staffRole = await prisma.role.findFirst({ where: { name: 'STAFF' } })
    expect(staffRole).toBeTruthy()

    const outsider = await prisma.user.create({
      data: {
        email: `e2e.transfer.outsider.${Date.now()}@order.com`,
        password: await hashing.hashPassword('123456'),
        name: 'Thu ngân chi nhánh khác',
        status: 'ACTIVE',
        branchId: otherBranchId,
        roleId: staffRole!.id,
      },
    })
    createdUserIds.push(outsider.id)
    const login = await api().post('/auth/login').send({ email: outsider.email, password: '123456' }).expect(201)
    const outsiderAuth = { Authorization: `Bearer ${login.body.accessToken}` }

    const from = await makeTable()
    const to = await makeTable()
    await openTable(from.id)
    const order = await makeOrder({ tableNodeId: from.id })

    const res = await api()
      .post(`/orders/${order.id}/transfer-table`)
      .set(outsiderAuth)
      .send({ tableNodeId: to.id })
      .expect(400)
    expect(res.body.message).toContain('Không tìm thấy đơn')

    const after = await prisma.order.findUnique({ where: { id: order.id } })
    expect(after!.tableNodeId).toBe(from.id)
  })

  it('nhật ký audit vẫn đọc được sau khi thêm action mới (chuyển bàn)', async () => {
    const from = await makeTable()
    const to = await makeTable()
    await openTable(from.id)
    const order = await makeOrder({ tableNodeId: from.id })
    await transfer(order.id, to.id, 'khách đổi bàn').expect(201)

    const logs = await api().get('/audit-logs').query({ limit: 100, entityType: 'ORDER' }).set(auth()).expect(200)
    expect((logs.body.data as { action: string }[]).map((row) => row.action)).toContain('ORDER_TABLE_TRANSFERRED')
  })
})
