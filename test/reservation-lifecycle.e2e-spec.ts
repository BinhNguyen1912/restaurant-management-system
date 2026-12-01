import { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import request from 'supertest'
import { AppModule } from '../src/app.module'
import { PrismaService } from '../src/shared/service/prisma.service'
import { topUpStockForOrders } from './helpers/stock'
import { HashingService } from '../src/shared/service/hashing.service'
import { removeBranches } from './helpers/remove-branches'

/**
 * Vòng đời một lượt đặt bàn (ticket #01 / plan §F1 lát cắt 1).
 *
 * Trước đây `ReservationStatus` có 7 trạng thái nhưng mã nguồn chỉ ghi được 2 (`DEPOSITED` khi thu
 * cọc xong, `CANCELLED` khi thanh toán cọc hỏng). Bốn trạng thái còn lại khai trong schema mà
 * không có đường nào tới, nên lễ tân vẫn ghi sổ ngoài hệ thống.
 *
 * Test này khoá đúng thứ mở ra: đổi trạng thái bằng HÀNH ĐỘNG nghiệp vụ, sai chiều thì bị từ chối
 * và dữ liệu không đổi, mỗi lần đổi để lại nhật ký, và chi nhánh khác không đụng được.
 */
describe('Vòng đời đặt bàn: xác nhận / vào bàn / không tới / hoàn tất / huỷ (e2e)', () => {
  let app: INestApplication
  let prisma: PrismaService
  let stock: { restore: () => Promise<void> } | null = null
  let token: string
  let adminUserId: number
  const createdTableIds: number[] = []
  const createdReservationIds: number[] = []
  const createdUserIds: number[] = []
  const createdBranchIds: number[] = []

  const api = () => request(app.getHttpServer())
  const auth = () => ({ Authorization: `Bearer ${token}` })
  const future = () => new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString()

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile()
    app = moduleRef.createNestApplication()
    await app.init()
    prisma = app.get(PrismaService)
    // lượt đặt có món trước và cọc đều đi qua trừ kho/ghi sổ: tự nạp tồn trước
    stock = await topUpStockForOrders(app)
    const login = await api().post('/auth/login').send({ email: 'admin@order.com', password: '123456' })
    token = login.body.accessToken
    adminUserId = login.body.userId ?? (await prisma.user.findFirstOrThrow({ where: { email: 'admin@order.com' } })).id
  })

  afterAll(async () => {
    await stock?.restore()
    if (createdReservationIds.length) {
      await prisma.reservation.deleteMany({ where: { id: { in: createdReservationIds } } })
    }
    if (createdTableIds.length) {
      await prisma.guest.deleteMany({ where: { tableNodeId: { in: createdTableIds } } })
      await prisma.tableNode.deleteMany({ where: { id: { in: createdTableIds } } })
    }
    if (createdUserIds.length) await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } })
    await removeBranches(prisma, createdBranchIds)
    await app.close()
  })

  /** bàn trống thuộc chi nhánh của admin */
  const makeTable = async (branchId?: number) => {
    const area = branchId
      ? await prisma.area.create({
          data: { name: `e2e khu đặt bàn ${Date.now()}`, branchId },
        })
      : await prisma.area.findFirstOrThrow({ where: { deletedAt: null }, orderBy: { id: 'asc' } })
    const table = await prisma.tableNode.create({
      data: {
        name: `e2e đặt bàn ${Date.now()}-${Math.round(Math.random() * 1000)}`,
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
        token: `e2etoken${Date.now()}${Math.round(Math.random() * 1000)}`,
      },
    })
    createdTableIds.push(table.id)
    return table
  }

  /** lượt đặt bàn mới đi qua API thật (không đặt món trước ⇒ không có cọc) */
  const book = async (tableNodeId: number, customerName = 'Khách E2E', headers = auth()) => {
    const res = await api()
      .post('/reservation')
      .set(headers)
      .send({
        customerName,
        customerPhone: '0900000000',
        tableNodeId,
        guestCount: 2,
        reservationTime: future(),
        note: null,
        hasPreOrder: false,
        preOrderItems: [],
        // không đặt món trước ⇒ không có cọc; schema đòi trường này phải có (null, không phải undefined)
        depositPercent: null,
      })
    if (res.status !== 201) {
      throw new Error(`Không đặt được bàn: ${res.status} ${JSON.stringify(res.body)}`)
    }
    const reservation = res.body.reservation ?? res.body
    createdReservationIds.push(reservation.id)
    return reservation
  }

  const act = (id: number, action: string, headers = auth()) =>
    api().post(`/reservation/${id}/${action}`).set(headers).send({})

  /** ngày mai, để mọi lượt dựng trong test rơi vào một cửa sổ ngày xác định */
  const tomorrow = (hour = 0) => {
    const day = new Date(Date.now() + 24 * 60 * 60 * 1000)
    day.setHours(hour, 0, 0, 0)
    return day
  }
  const tomorrowWindow = () => ({ fromDate: tomorrow(0).toISOString(), toDate: tomorrow(23).toISOString() })

  /** một lễ tân khác của cùng chi nhánh — lượt người khác nhận vẫn phải hiện trên màn hình của mình */
  const makeColleague = async (branchId: number, label: string) => {
    const hashing = app.get(HashingService)
    const staffRole = await prisma.role.findFirstOrThrow({ where: { name: 'STAFF' } })
    const user = await prisma.user.create({
      data: {
        email: `e2e.reservation.${label}.${Date.now()}@order.com`,
        password: await hashing.hashPassword('123456'),
        name: `Lễ tân ${label}`,
        status: 'ACTIVE',
        branchId,
        roleId: staffRole.id,
      },
    })
    createdUserIds.push(user.id)
    const login = await api().post('/auth/login').send({ email: user.email, password: '123456' }).expect(201)
    return { userId: user.id, auth: { Authorization: `Bearer ${login.body.accessToken}` } }
  }

  /**
   * Màn hình lễ tân đọc đúng thứ nó cần (ticket #04).
   *
   * Ba thứ dễ hỏng và đều im lặng: lọc theo *người tạo* thay vì theo chi nhánh (màn hình của tôi chỉ
   * thấy lượt tôi nhận), trả về thứ tự tuỳ database (không sắp theo giờ), và không nói được nút nào
   * bấm được ở trạng thái hiện tại (FE phải chép lại ma trận trạng thái, rồi lệch).
   */
  it('danh sách lễ tân: đủ lượt của chi nhánh, sắp theo giờ, mỗi dòng kèm hành động bấm được', async () => {
    const admin = await prisma.user.findUniqueOrThrow({ where: { id: adminUserId }, select: { branchId: true } })
    const colleague = await makeColleague(admin.branchId!, 'ca-toi')

    const late = await book((await makeTable()).id, 'Lễ tân ca tối', colleague.auth)
    const early = await book((await makeTable()).id, 'Lễ tân ca sáng')
    await prisma.reservation.update({ where: { id: late.id }, data: { reservationTime: tomorrow(19) } })
    await prisma.reservation.update({ where: { id: early.id }, data: { reservationTime: tomorrow(11) } })

    const res = await api()
      .get('/reservation/listReservation')
      .query({ ...tomorrowWindow(), limit: 100 })
      .set(auth())
      .expect(200)

    const rows = res.body.data as { id: number; customerName: string; status: string; allowedActions: string[] }[]
    const names = rows.map((row) => row.customerName)
    expect(names).toContain('Lễ tân ca sáng')
    expect(names).toContain('Lễ tân ca tối')
    // sắp theo giờ khách tới, không theo thứ tự ghi
    expect(names.indexOf('Lễ tân ca sáng')).toBeLessThan(names.indexOf('Lễ tân ca tối'))

    // nút trên màn hình lấy từ ma trận của #01, không chép lại ở FE
    const earlyRow = rows.find((row) => row.id === early.id)!
    expect(earlyRow.allowedActions.sort()).toEqual(['CANCEL', 'CONFIRM', 'NO_SHOW'])
    const lateRow = rows.find((row) => row.id === late.id)!
    expect(lateRow.allowedActions.sort()).toEqual(['CANCEL', 'CONFIRM', 'NO_SHOW'])
  })

  it('danh sách lễ tân lọc được theo trạng thái đã cọc (DEPOSITED)', async () => {
    const table = await makeTable()
    const reservation = await book(table.id, 'Khách đã cọc lọc')
    await prisma.reservation.update({ where: { id: reservation.id }, data: { status: 'DEPOSITED' } })

    const res = await api()
      .get('/reservation/listReservation')
      .query({ ...tomorrowWindow(), status: 'DEPOSITED', limit: 100 })
      .set(auth())
      .expect(200)

    const rows = res.body.data as { id: number; status: string }[]
    expect(rows.map((row) => row.id)).toContain(reservation.id)
    expect(rows.every((row) => row.status === 'DEPOSITED')).toBe(true)
  })

  it('danh sách lễ tân: tài khoản khách không đọc được lượt của chi nhánh (403)', async () => {
    const hashing = app.get(HashingService)
    const userRole = await prisma.role.findFirstOrThrow({ where: { name: 'USER' } })
    const admin = await prisma.user.findUniqueOrThrow({ where: { id: adminUserId }, select: { branchId: true } })
    const customer = await prisma.user.create({
      data: {
        email: `e2e.reservation.customer.${Date.now()}@order.com`,
        password: await hashing.hashPassword('123456'),
        name: 'Khách có tài khoản',
        status: 'ACTIVE',
        branchId: admin.branchId,
        roleId: userRole.id,
      },
    })
    createdUserIds.push(customer.id)
    const login = await api().post('/auth/login').send({ email: customer.email, password: '123456' }).expect(201)

    // Danh sách này là toàn bộ lượt của chi nhánh, kèm tên và số điện thoại khách: không phải của
    // người dùng cuối. Chặn mỗi GUEST là hở.
    await api()
      .get('/reservation/listReservation')
      .query({ ...tomorrowWindow(), limit: 100 })
      .set({ Authorization: `Bearer ${login.body.accessToken}` })
      .expect(403)
  })

  it('đi hết vòng đời: chờ → xác nhận → vào bàn → hoàn tất', async () => {
    const table = await makeTable()
    const reservation = await book(table.id)
    expect(reservation.status).toBe('PENDING')

    const confirmed = await act(reservation.id, 'confirm').expect(201)
    expect(confirmed.body.data.status).toBe('CONFIRMED')

    const checkedIn = await act(reservation.id, 'check-in').expect(201)
    expect(checkedIn.body.data.status).toBe('CHECKED_IN')
    expect(checkedIn.body.data.check_in_time).toBeTruthy()

    const completed = await act(reservation.id, 'complete').expect(201)
    expect(completed.body.data.status).toBe('COMPLETED')
  })

  it('khách không tới, và lượt huỷ trả bàn về trống', async () => {
    const noShowTable = await makeTable()
    const noShow = await book(noShowTable.id, 'Khách không tới')
    const afterNoShow = await act(noShow.id, 'no-show').expect(201)
    expect(afterNoShow.body.data.status).toBe('NO_SHOW')

    const cancelTable = await makeTable()
    const toCancel = await book(cancelTable.id, 'Khách huỷ')
    // đặt bàn không cọc đã khoá bàn (RESERVED) ⇒ huỷ phải nhả bàn, nếu không bàn chết vĩnh viễn
    const reserved = await prisma.tableNode.findUniqueOrThrow({ where: { id: cancelTable.id } })
    expect(reserved.status).toBe('RESERVED')

    const cancelled = await act(toCancel.id, 'cancel').expect(201)
    expect(cancelled.body.data.status).toBe('CANCELLED')

    const released = await prisma.tableNode.findUniqueOrThrow({ where: { id: cancelTable.id } })
    expect(released.status).toBe('AVAILABLE')
  })

  it('huỷ được sau khi khách đã vào bàn (khách về giữa bữa)', async () => {
    const table = await makeTable()
    const reservation = await book(table.id, 'Khách về sớm')
    await act(reservation.id, 'confirm').expect(201)
    await act(reservation.id, 'check-in').expect(201)

    const cancelled = await act(reservation.id, 'cancel').expect(201)
    expect(cancelled.body.data.status).toBe('CANCELLED')
  })

  it('hai người cùng bấm "khách vào bàn": chỉ một lần ghi, mốc giờ không bị ghi đè', async () => {
    const table = await makeTable()
    const reservation = await book(table.id, 'Khách vào bàn cùng lúc')
    await act(reservation.id, 'confirm').expect(201)

    const [first, second] = await Promise.all([act(reservation.id, 'check-in'), act(reservation.id, 'check-in')])
    expect([first.status, second.status].sort()).toEqual([201, 409])

    const after = await prisma.reservation.findUniqueOrThrow({ where: { id: reservation.id } })
    expect(after.status).toBe('CHECKED_IN')
    expect(after.check_in_time).not.toBeNull()

    // bấm lại lần nữa (tuần tự) thì ma trận từ chối, và mốc giờ của lần đầu vẫn nguyên
    await act(reservation.id, 'check-in').expect(400)
    const later = await prisma.reservation.findUniqueOrThrow({ where: { id: reservation.id } })
    expect(later.check_in_time).toEqual(after.check_in_time)
  })

  it('chuyển sai chiều: 400 và dữ liệu KHÔNG đổi', async () => {
    const table = await makeTable()
    const reservation = await book(table.id, 'Khách sai chiều')
    await act(reservation.id, 'confirm').expect(201)
    await act(reservation.id, 'check-in').expect(201)
    await act(reservation.id, 'complete').expect(201)

    // COMPLETED → CHECKED_IN là lùi thời gian
    await act(reservation.id, 'check-in').expect(400)
    const after = await prisma.reservation.findUniqueOrThrow({ where: { id: reservation.id } })
    expect(after.status).toBe('COMPLETED')
  })

  it('lượt đã cọc (DEPOSITED) vẫn xác nhận và cho khách vào bàn được', async () => {
    const table = await makeTable()
    const reservation = await book(table.id, 'Khách đã cọc')
    // DEPOSITED chỉ đặt được bằng thanh toán VNPay thật; ở đây dựng tiền điều kiện, không phải hành vi đang test
    await prisma.reservation.update({ where: { id: reservation.id }, data: { status: 'DEPOSITED' } })

    const confirmed = await act(reservation.id, 'confirm').expect(201)
    expect(confirmed.body.data.status).toBe('CONFIRMED')
  })

  it('mỗi lần chuyển để lại một dòng nhật ký đọc được qua API', async () => {
    const table = await makeTable()
    const reservation = await book(table.id, 'Khách có nhật ký')
    await act(reservation.id, 'confirm').expect(201)
    await act(reservation.id, 'cancel').expect(201)

    const logs = await api()
      .get('/audit-logs')
      .query({ entityType: 'RESERVATION', entityId: reservation.id, limit: 50 })
      .set(auth())
      .expect(200)

    const rows = logs.body.data as { action: string; before: any; after: any; actorId: number | null }[]
    expect(rows).toHaveLength(2)
    expect(rows.map((row) => row.action)).toEqual(['RESERVATION_STATUS_CHANGED', 'RESERVATION_STATUS_CHANGED'])
    // nhật ký phải nói được TỪ ĐÂU SANG ĐÂU, không chỉ "có ai đó vừa bấm".
    // (/audit-logs trả mới nhất trước, nên so theo tập chuyển trạng thái chứ không theo thứ tự)
    const transitions = rows.map((row) => `${row.before?.status}->${row.after?.status}`).sort()
    expect(transitions).toEqual(['CONFIRMED->CANCELLED', 'PENDING->CONFIRMED'])
    expect(rows.every((row) => row.actorId === adminUserId)).toBe(true)
  })

  it('thu ngân chi nhánh khác không đổi được trạng thái lượt của chi nhánh này', async () => {
    const hashing = app.get(HashingService)
    const staffRole = await prisma.role.findFirstOrThrow({ where: { name: 'STAFF' } })
    const otherBranch = await prisma.branch.create({
      data: { code: `E2E-RS-${Date.now()}`, name: 'Chi nhánh đặt bàn e2e', isActive: true },
    })
    createdBranchIds.push(otherBranch.id)

    const outsider = await prisma.user.create({
      data: {
        email: `e2e.reservation.outsider.${Date.now()}@order.com`,
        password: await hashing.hashPassword('123456'),
        name: 'Lễ tân chi nhánh khác',
        status: 'ACTIVE',
        branchId: otherBranch.id,
        roleId: staffRole.id,
      },
    })
    createdUserIds.push(outsider.id)
    const outsiderLogin = await api()
      .post('/auth/login')
      .send({ email: outsider.email, password: '123456' })
      .expect(201)
    const outsiderAuth = { Authorization: `Bearer ${outsiderLogin.body.accessToken}` }

    const table = await makeTable()
    const reservation = await book(table.id, 'Khách chi nhánh này')

    await act(reservation.id, 'confirm', outsiderAuth).expect(404)
    const after = await prisma.reservation.findUniqueOrThrow({ where: { id: reservation.id } })
    expect(after.status).toBe('PENDING')

    // màn hình lễ tân của chi nhánh khác cũng không được thấy lượt này
    const outsiderList = await api()
      .get('/reservation/listReservation')
      .query({ ...tomorrowWindow(), limit: 100 })
      .set(outsiderAuth)
      .expect(200)
    expect((outsiderList.body.data as { id: number }[]).map((row) => row.id)).not.toContain(reservation.id)

    // ADMIN thì không bị chặn theo chi nhánh — chủ quán còn phải xử lý được sự cố ở chi nhánh khác
    const otherTable = await makeTable(otherBranch.id)
    const otherReservation = await book(otherTable.id, 'Khách chi nhánh khác')
    const asAdmin = await act(otherReservation.id, 'confirm').expect(201)
    expect(asAdmin.body.data.status).toBe('CONFIRMED')
  })

  it('không có đường đổi trạng thái tuỳ ý (PATCH status)', async () => {
    const table = await makeTable()
    const reservation = await book(table.id, 'Khách PATCH')

    await api().patch(`/reservation/${reservation.id}`).set(auth()).send({ status: 'COMPLETED' }).expect(404)
    const after = await prisma.reservation.findUniqueOrThrow({ where: { id: reservation.id } })
    expect(after.status).toBe('PENDING')
  })
})
