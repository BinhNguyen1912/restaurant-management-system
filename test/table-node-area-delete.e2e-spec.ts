import { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import request from 'supertest'
import { AppModule } from '../src/app.module'
import { PrismaService } from '../src/shared/service/prisma.service'
import { removeBranches } from './helpers/remove-branches'

/**
 * Xoá cả khu bàn (màn cài đặt sơ đồ bàn).
 *
 * Lỗi đã gặp: `DELETE /table-node/area/:areaId` xoá CỨNG (`deleteMany`), nên bàn đã có lượt đặt bị
 * khoá ngoại `Reservation_tableNodeId_fkey` chặn lại và người dùng nhận 500
 * `PrismaClientKnownRequestError`. Hậu quả: khu đã từng có khách đặt bàn thì vĩnh viễn không xoá
 * được, dù nghiệp vụ chỉ cần bàn biến khỏi sơ đồ.
 *
 * Điều phải giữ:
 *  1. Bàn đã có lịch sử (lượt đặt) vẫn xoá được, và lịch sử KHÔNG bị xoá theo.
 *  2. Bàn đang có khách thì từ chối (409) — xoá là đá khách ra khỏi phiên QR và mất chỗ thu tiền.
 */
describe('Xoá cả khu bàn: xoá mềm, không đụng khoá ngoại (e2e)', () => {
  let app: INestApplication
  let prisma: PrismaService
  let token: string
  let adminId: number
  let branchId: number

  const createdTableIds: number[] = []
  const createdReservationIds: number[] = []

  const api = () => request(app.getHttpServer())
  const auth = () => ({ Authorization: `Bearer ${token}` })

  const stamp = Date.now().toString().slice(-6)

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile()
    app = moduleRef.createNestApplication()
    await app.init()
    prisma = app.get(PrismaService)

    const login = await api().post('/auth/login').send({ email: 'admin@order.com', password: '123456' }).expect(201)
    token = login.body.accessToken

    const admin = await prisma.user.findUnique({ where: { email: 'admin@order.com' }, select: { id: true } })
    adminId = admin!.id

    const branch = await prisma.branch.create({
      data: {
        code: `E2EAREADEL${stamp}`,
        name: 'Chi nhánh xoá khu E2E',
        address: '12 Nguyễn Huệ, Q.1, TP.HCM',
        logo: 'https://cdn.example.com/logo.png',
        phone: '02838221234',
        taxCode: '0312345678',
        taxRate: 0,
        serviceChargeRate: 0,
        pricesIncludeTax: true,
      },
      select: { id: true },
    })
    branchId = branch.id
  }, 120_000)

  afterAll(async () => {
    if (createdReservationIds.length) {
      await prisma.reservation.deleteMany({ where: { id: { in: createdReservationIds } } })
    }
    if (createdTableIds.length) {
      await prisma.guest.deleteMany({ where: { tableNodeId: { in: createdTableIds } } })
      await prisma.tableNode.deleteMany({ where: { id: { in: createdTableIds } } })
    }
    if (branchId) {
      await prisma.area.deleteMany({ where: { branchId } })
      await removeBranches(prisma, [branchId])
    }
    await app.close()
  })

  const makeArea = async (suffix: string) =>
    prisma.area.create({
      data: { name: `Khu ${suffix} ${stamp}`, branchId, isActive: true },
      select: { id: true },
    })

  const makeTable = async (areaIdValue: number, suffix: string) => {
    const table = await prisma.tableNode.create({
      data: {
        name: `e2e bàn ${suffix} ${stamp}`,
        seats: 4,
        type: 'TABLE',
        status: 'AVAILABLE',
        positionX: 0,
        positionY: 0,
        width: 60,
        height: 60,
        imageUrl: '',
        areaId: areaIdValue,
        branchId,
        token: `e2eareadel${suffix}${stamp}${Math.round(Math.random() * 1000)}`,
      },
      select: { id: true },
    })
    createdTableIds.push(table.id)
    return table
  }

  it('bàn đã có lượt đặt: xoá được, và lượt đặt vẫn còn (đây là lỗi 500 trước đây)', async () => {
    const area = await makeArea('có lượt đặt')
    const table = await makeTable(area.id, 'dat')

    const reservation = await prisma.reservation.create({
      data: {
        userId: adminId,
        customerName: 'Khách đặt bàn E2E',
        customerPhone: '0901234567',
        guestCount: 4,
        reservationTime: new Date(),
        hasPreOrder: false,
        status: 'COMPLETED',
        tableNodeId: table.id,
        branchId,
      },
      select: { id: true },
    })
    createdReservationIds.push(reservation.id)

    const res = await api().delete(`/table-node/area/${area.id}`).set(auth()).expect(200)
    expect(res.body.count).toBe(1)

    // bàn biến khỏi sơ đồ (xoá mềm) ...
    const after = await prisma.tableNode.findUnique({ where: { id: table.id }, select: { deletedAt: true } })
    expect(after?.deletedAt).toBeTruthy()

    const list = await api().get(`/table-node?limit=100&areaId=${area.id}`).set(auth()).expect(200)
    expect((list.body.data as { id: number }[]).some((row) => row.id === table.id)).toBe(false)

    // ... còn lịch sử trỏ đúng bàn cũ, không bị xoá theo
    const reservationAfter = await prisma.reservation.findUnique({
      where: { id: reservation.id },
      select: { tableNodeId: true },
    })
    expect(reservationAfter?.tableNodeId).toBe(table.id)
  })

  it('bàn đang có khách: từ chối xoá (409) và không xoá bàn nào', async () => {
    const area = await makeArea('đang có khách')
    const busy = await makeTable(area.id, 'dangngoi')
    const free = await makeTable(area.id, 'trong')

    await api().post(`/table-node/${busy.id}/open`).set(auth()).expect(201)

    const res = await api().delete(`/table-node/area/${area.id}`).set(auth()).expect(409)
    expect(res.body.message).toBe('Error.TableNodeInUseByArea')
    expect(res.body.inUse).toBe(1)

    const rows = await prisma.tableNode.findMany({
      where: { id: { in: [busy.id, free.id] } },
      select: { deletedAt: true },
    })
    expect(rows.every((row) => row.deletedAt === null)).toBe(true)
  })
})
