import { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import request from 'supertest'
import { AppModule } from '../src/app.module'
import { PrismaService } from '../src/shared/service/prisma.service'

/**
 * Chống trùng giờ đặt bàn (ticket #02 / plan §F1 lát cắt 2).
 *
 * Trước đây bàn được giữ bằng một cờ `TableNode.status = RESERVED`: đặt một lượt là cái bàn biến
 * mất khỏi bản đồ cho MỌI khung giờ, còn hai request cùng lúc thì cùng đọc "trống" rồi cùng ghi.
 * Test này khoá cả hai mặt: giữ theo khung giờ, và chặn được cả khi hai request chạy song song thật.
 */
describe('Chống trùng giờ đặt bàn (e2e)', () => {
  let app: INestApplication
  let prisma: PrismaService
  let token: string
  const createdTableIds: number[] = []
  const createdReservationIds: number[] = []

  const api = () => request(app.getHttpServer())
  const auth = () => ({ Authorization: `Bearer ${token}` })

  /** một tối cố định, tránh phụ thuộc dữ liệu dev và giờ chạy test */
  const evening = (hour: number, minute = 0) => {
    const day = new Date()
    day.setDate(day.getDate() + 7)
    day.setHours(hour, minute, 0, 0)
    return day.toISOString()
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile()
    app = moduleRef.createNestApplication()
    await app.init()
    prisma = app.get(PrismaService)
    const login = await api().post('/auth/login').send({ email: 'admin@order.com', password: '123456' })
    token = login.body.accessToken
  })

  afterAll(async () => {
    if (createdTableIds.length) {
      // mọi lượt trên bàn của test này đều do test này tạo — kể cả lượt thắng trong ca chạy song song
      await prisma.reservation.deleteMany({ where: { tableNodeId: { in: createdTableIds } } })
      await prisma.guest.deleteMany({ where: { tableNodeId: { in: createdTableIds } } })
      await prisma.tableNode.deleteMany({ where: { id: { in: createdTableIds } } })
    }
    if (createdReservationIds.length) {
      await prisma.reservation.deleteMany({ where: { id: { in: createdReservationIds } } })
    }
    await app.close()
  })

  const makeTable = async (status: 'AVAILABLE' | 'OCCUPIED' | 'RESERVED' = 'AVAILABLE') => {
    const area = await prisma.area.findFirstOrThrow({ where: { deletedAt: null }, orderBy: { id: 'asc' } })
    const table = await prisma.tableNode.create({
      data: {
        name: `e2e trùng giờ ${Date.now()}-${Math.round(Math.random() * 1000)}`,
        seats: 4,
        type: 'TABLE',
        status,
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

  /** đặt bàn qua API thật; trả nguyên response để test tự khẳng định 201 hay 409 */
  const bookAt = (tableNodeId: number, reservationTime: string, customerName = 'Khách E2E') =>
    api()
      .post('/reservation')
      .set(auth())
      .send({
        customerName,
        customerPhone: '0900000000',
        tableNodeId,
        guestCount: 2,
        reservationTime,
        note: null,
        hasPreOrder: false,
        preOrderItems: [],
        depositPercent: null,
      })

  const book = async (tableNodeId: number, reservationTime: string, customerName?: string) => {
    const res = await bookAt(tableNodeId, reservationTime, customerName)
    if (res.status !== 201) {
      throw new Error(`Không đặt được bàn: ${res.status} ${JSON.stringify(res.body)}`)
    }
    const reservation = res.body.reservation ?? res.body
    createdReservationIds.push(reservation.id)
    return reservation
  }

  const act = (id: number, action: string) => api().post(`/reservation/${id}/${action}`).set(auth()).send({})

  it('hai request cùng bàn cùng giờ chạy song song: đúng một cái thành công, cái kia 409', async () => {
    const table = await makeTable()
    const time = evening(19)

    const [first, second] = await Promise.all([
      bookAt(table.id, time, 'Khách A'),
      bookAt(table.id, time, 'Khách B'),
    ])
    expect([first.status, second.status].sort()).toEqual([201, 409])

    // cửa hàng không bán cùng một bàn hai lần: DB phải có đúng một lượt còn giữ giờ đó
    const stored = await prisma.reservation.findMany({
      where: { tableNodeId: table.id, deletedAt: null },
      select: { id: true },
    })
    expect(stored).toHaveLength(1)
  })

  it('lượt đã huỷ và khách không tới không chiếm giờ', async () => {
    const cancelledTable = await makeTable()
    const cancelled = await book(cancelledTable.id, evening(19), 'Khách huỷ rồi đặt lại')
    await act(cancelled.id, 'cancel').expect(201)
    const rebooked = await book(cancelledTable.id, evening(19), 'Khách đặt lại')
    expect(rebooked.status).toBe('PENDING')

    const noShowTable = await makeTable()
    const noShow = await book(noShowTable.id, evening(19, 30), 'Khách không tới')
    await act(noShow.id, 'no-show').expect(201)
    const afterNoShow = await book(noShowTable.id, evening(19, 30), 'Khách thay chỗ')
    expect(afterNoShow.status).toBe('PENDING')
  })

  it('lượt đã xoá mềm cũng không chiếm giờ', async () => {
    const table = await makeTable()
    const removed = await book(table.id, evening(19), 'Khách bị xoá')
    await prisma.reservation.update({ where: { id: removed.id }, data: { deletedAt: new Date() } })

    const rebooked = await book(table.id, evening(19), 'Khách đặt lại sau khi xoá')
    expect(rebooked.status).toBe('PENDING')
  })

  it('chồng lấn tính theo khung giờ, không theo ngày: lệch 1 phút vẫn 409, sát mép thì được', async () => {
    const table = await makeTable()
    await book(table.id, evening(19), 'Khách 19:00')

    // 20:59 + 2 giờ vắt qua 21:00 ⇒ vẫn chồng lấn với khung 19:00–21:00
    await bookAt(table.id, evening(20, 59), 'Khách 20:59').then((res) => expect(res.status).toBe(409))
    // 21:00 là lượt kế tiếp, khách trước vừa đứng lên
    const adjacent = await book(table.id, evening(21), 'Khách 21:00')
    expect(adjacent.status).toBe('PENDING')
    // và ngày khác cùng giờ thì không liên quan
    const tomorrow = new Date(evening(19))
    tomorrow.setDate(tomorrow.getDate() + 1)
    const nextDay = await book(table.id, tomorrow.toISOString(), 'Khách hôm sau')
    expect(nextDay.status).toBe('PENDING')
  })

  it('hai bàn khác nhau cùng giờ vẫn đặt được bình thường', async () => {
    const firstTable = await makeTable()
    const secondTable = await makeTable()
    const time = evening(19)

    const [first, second] = await Promise.all([
      book(firstTable.id, time, 'Khách bàn 1'),
      book(secondTable.id, time, 'Khách bàn 2'),
    ])
    expect([first.status, second.status]).toEqual(['PENDING', 'PENDING'])
  })

  it('bàn đang có khách vẫn đặt được cho khung giờ khác, và khách đang ngồi không bị đuổi khỏi bản đồ', async () => {
    const table = await makeTable('OCCUPIED')
    const reserved = await book(table.id, evening(21), 'Khách đặt tối')

    expect(reserved.status).toBe('PENDING')
    // cờ "đang có khách" là chuyện của hiện tại, không được bị lượt đặt cho tối nay ghi đè
    const after = await prisma.tableNode.findUniqueOrThrow({ where: { id: table.id } })
    expect(after.status).toBe('OCCUPIED')
  })
})
