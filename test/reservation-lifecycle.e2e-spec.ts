import { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import request from 'supertest'
import { AppModule } from '../src/app.module'
import { PrismaService } from '../src/shared/service/prisma.service'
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
    const login = await api().post('/auth/login').send({ email: 'admin@order.com', password: '123456' })
    token = login.body.accessToken
    adminUserId = login.body.userId ?? (await prisma.user.findFirstOrThrow({ where: { email: 'admin@order.com' } })).id
  })

  afterAll(async () => {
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
  const book = async (tableNodeId: number, customerName = 'Khách E2E') => {
    const res = await api()
      .post('/reservation')
      .set(auth())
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
