import { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import request from 'supertest'
import { AppModule } from '../src/app.module'
import { PrismaService } from '../src/shared/service/prisma.service'
import { topUpStockForOrders } from './helpers/stock'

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
  let stock: { restore: () => Promise<void> } | null = null
  let token: string
  const createdTableIds: number[] = []
  const createdReservationIds: number[] = []

  const api = () => request(app.getHttpServer())
  const auth = () => ({ Authorization: `Bearer ${token}` })

  /**
   * Ngày của cả file, tính MỘT lần. Nếu tính lại theo đồng hồ ở mỗi lời gọi thì một ca chạy qua nửa
   * đêm sẽ đặt hai lượt lệch nhau một ngày, và "lệch 1 phút vẫn chồng lấn" thành 409 vì lý do khác.
   */
  const testDay = new Date()
  testDay.setDate(testDay.getDate() + 7)
  testDay.setHours(0, 0, 0, 0)

  const evening = (hour: number, minute = 0) => {
    const day = new Date(testDay)
    day.setHours(hour, minute, 0, 0)
    return day.toISOString()
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile()
    app = moduleRef.createNestApplication()
    await app.init()
    prisma = app.get(PrismaService)
    // đặt món trước có trừ kho Redis: tự nạp tồn trước, đừng dựa vào suite chạy trước
    stock = await topUpStockForOrders(app)
    const login = await api().post('/auth/login').send({ email: 'admin@order.com', password: '123456' })
    token = login.body.accessToken
  })

  afterAll(async () => {
    await stock?.restore()
    try {
      if (createdTableIds.length) {
        const reservations = await prisma.reservation.findMany({
          where: { tableNodeId: { in: createdTableIds } },
          select: { id: true },
        })
        const reservationIds = reservations.map((reservation) => reservation.id)
        // Đơn đặt món trước có item: `ProductSKUSnapshot` chặn xoá đơn, nên đúng thứ tự khoá ngoại.
        const orders = await prisma.order.findMany({
          where: { reservationId: { in: reservationIds } },
          select: { id: true, paymentId: true },
        })
        for (const order of orders) {
          await prisma.productSKUSnapshot.deleteMany({ where: { orderId: order.id } })
          await prisma.order.deleteMany({ where: { id: order.id } })
          await prisma.payment.deleteMany({ where: { id: order.paymentId } })
        }
        await prisma.reservation.deleteMany({ where: { tableNodeId: { in: createdTableIds } } })
        await prisma.guest.deleteMany({ where: { tableNodeId: { in: createdTableIds } } })
        await prisma.tableNode.deleteMany({ where: { id: { in: createdTableIds } } })
      }
      if (createdReservationIds.length) {
        await prisma.reservation.deleteMany({ where: { id: { in: createdReservationIds } } })
      }
    } finally {
      // đóng app dù dọn dẹp lỗi: không đóng thì jest treo vì handle còn mở, và lỗi thật bị che
      await app.close()
    }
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
    api().post('/reservation').set(auth()).send({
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
    return { reservation, response: res }
  }

  const act = (id: number, action: string) => api().post(`/reservation/${id}/${action}`).set(auth()).send({})

  it('hai request cùng bàn cùng giờ chạy song song: đúng một cái thành công, cái kia 409', async () => {
    const table = await makeTable()
    const time = evening(19)

    const [first, second] = await Promise.all([bookAt(table.id, time, 'Khách A'), bookAt(table.id, time, 'Khách B')])
    expect([first.status, second.status].sort()).toEqual([201, 409])

    // người đến sau phải biết bàn nào kín giờ nào, không chỉ "hết bàn"
    const rejected = first.status === 409 ? first : second
    expect(rejected.body).toMatchObject({
      message: 'Error.ReservationSlotTaken',
      path: 'reservationTime',
      tableName: table.name,
      conflictFrom: time,
    })

    // cửa hàng không bán cùng một bàn hai lần: DB phải có đúng một lượt còn giữ giờ đó
    const stored = await prisma.reservation.findMany({
      where: { tableNodeId: table.id, deletedAt: null },
      select: { id: true },
    })
    expect(stored).toHaveLength(1)
  })

  it('lượt đã huỷ và khách không tới không chiếm giờ', async () => {
    const cancelledTable = await makeTable()
    const { reservation: cancelled } = await book(cancelledTable.id, evening(19), 'Khách huỷ rồi đặt lại')
    await act(cancelled.id, 'cancel').expect(201)
    const rebooked = await book(cancelledTable.id, evening(19), 'Khách đặt lại')
    expect(rebooked.reservation.status).toBe('PENDING')

    const noShowTable = await makeTable()
    const { reservation: noShow } = await book(noShowTable.id, evening(19, 30), 'Khách không tới')
    await act(noShow.id, 'no-show').expect(201)
    const afterNoShow = await book(noShowTable.id, evening(19, 30), 'Khách thay chỗ')
    expect(afterNoShow.reservation.status).toBe('PENDING')
  })

  it('lượt đã xoá mềm không chiếm giờ (giữ cho điều kiện deletedAt trong câu kiểm không bị bỏ quên)', async () => {
    const table = await makeTable()
    const { reservation: removed } = await book(table.id, evening(19), 'Khách bị xoá')
    await prisma.reservation.update({ where: { id: removed.id }, data: { deletedAt: new Date() } })

    const rebooked = await book(table.id, evening(19), 'Khách đặt lại sau khi xoá')
    expect(rebooked.reservation.status).toBe('PENDING')
  })

  it('chồng lấn tính theo khung giờ: lệch 1 phút vẫn 409, sát mép thì được, khác ngày thì không liên quan', async () => {
    const table = await makeTable()
    await book(table.id, evening(19), 'Khách 19:00')

    // 20:59 + 2 giờ vắt qua 21:00 ⇒ vẫn chồng lấn với khung 19:00–21:00
    const justOverlapping = await bookAt(table.id, evening(20, 59), 'Khách 20:59')
    expect(justOverlapping.status).toBe(409)
    // 21:00 là lượt kế tiếp, khách trước vừa đứng lên
    const adjacent = await book(table.id, evening(21), 'Khách 21:00')
    expect(adjacent.reservation.status).toBe('PENDING')
    // và ngày khác cùng giờ thì không liên quan
    const tomorrow = new Date(evening(19))
    tomorrow.setDate(tomorrow.getDate() + 1)
    const nextDay = await book(table.id, tomorrow.toISOString(), 'Khách hôm sau')
    expect(nextDay.reservation.status).toBe('PENDING')
  })

  it('hai bàn khác nhau cùng giờ vẫn đặt được bình thường', async () => {
    const firstTable = await makeTable()
    const secondTable = await makeTable()
    const time = evening(19)

    const [first, second] = await Promise.all([
      book(firstTable.id, time, 'Khách bàn 1'),
      book(secondTable.id, time, 'Khách bàn 2'),
    ])
    expect([first.reservation.status, second.reservation.status]).toEqual(['PENDING', 'PENDING'])
  })

  it('bàn đang có khách vẫn đặt được cho khung giờ khác, và khách đang ngồi không bị đuổi khỏi bản đồ', async () => {
    const table = await makeTable('OCCUPIED')
    const reserved = await book(table.id, evening(21), 'Khách đặt tối nay')

    expect(reserved.reservation.status).toBe('PENDING')
    // cờ "đang có khách" là chuyện của hiện tại, không được bị lượt đặt cho tối nay ghi đè
    const after = await prisma.tableNode.findUniqueOrThrow({ where: { id: table.id } })
    expect(after.status).toBe('OCCUPIED')

    // còn bán đúng cái bàn khách đang ngồi thì API không cho tạo lượt ngay từ đầu: giờ đặt bàn phải
    // ở tương lai, nên "khung giờ đang diễn ra" không thể trở thành một lượt đặt bàn.
    const rightNow = await bookAt(table.id, new Date().toISOString(), 'Khách đặt giờ này')
    expect(rightNow.status).toBe(400)
    expect(JSON.stringify(rightNow.body)).toContain('lớn hơn thời điểm hiện tại')
  })

  it('huỷ một lượt KHÔNG trả bàn về trống khi lượt khác còn giữ, huỷ nốt thì mới trống', async () => {
    const table = await makeTable()
    const first = await book(table.id, evening(19), 'Khách 19:00')
    const second = await book(table.id, evening(21), 'Khách 21:00')

    await act(first.reservation.id, 'cancel').expect(201)
    const afterFirstCancel = await prisma.tableNode.findUniqueOrThrow({ where: { id: table.id } })
    // 21:00 vẫn còn khách: trả bàn về trống lúc này là mời khách vãng lai vào bàn đã có người giữ
    expect(afterFirstCancel.status).toBe('RESERVED')

    await act(second.reservation.id, 'cancel').expect(201)
    const afterSecondCancel = await prisma.tableNode.findUniqueOrThrow({ where: { id: table.id } })
    expect(afterSecondCancel.status).toBe('AVAILABLE')
  })

  it('nhánh đặt món trước (có cọc) cũng đi qua cùng luật khung giờ, và cờ bàn của lượt khác không chặn oan', async () => {
    // Món mà kho còn đủ nguyên liệu: luồng đặt món trước có trừ kho thật, nên chọn bừa một SKU là
    // test đỏ vì "hết hàng" của DB dev chứ không phải vì khung giờ.
    const candidates = await prisma.sKU.findMany({
      where: { deletedAt: null, product: { deletedAt: null } },
      orderBy: { id: 'asc' },
      take: 50,
      select: {
        id: true,
        skuRecipeIngredients: {
          where: { deletedAt: null },
          select: { quantity: true, ingredient: { select: { stock: true } } },
        },
      },
    })
    // `every()` trên mảng RỖNG trả true: SKU chưa khai định lượng vẫn lọt, rồi tạo đơn bị từ chối
    // với đúng thông điệp của "thiếu tồn kho" — nên phải đòi có ít nhất một dòng công thức.
    const inStock = candidates.find(
      (sku) => sku.skuRecipeIngredients.length > 0 && sku.skuRecipeIngredients.every((line) => line.ingredient.stock >= line.quantity),
    )
    if (!inStock) throw new Error('DB dev không còn món nào đủ nguyên liệu để test nhánh đặt món trước')
    const sku = { id: inStock.id }
    const table = await makeTable()
    const preOrder = (time: string, customerName: string) =>
      api()
        .post('/reservation')
        .set(auth())
        .send({
          customerName,
          customerPhone: '0900000000',
          tableNodeId: table.id,
          guestCount: 2,
          reservationTime: time,
          note: null,
          hasPreOrder: true,
          preOrderItems: [{ skuId: sku.id, quantity: 1 }],
          depositPercent: 30,
        })

    await book(table.id, evening(19), 'Khách lượt trước')
    // bàn đang bật cờ RESERVED vì lượt 19:00; trước #02 luồng tạo đơn đặt trước chặn bằng
    // "bàn đã được đặt trước" (400) nên khách đặt tiệc 21:00 không đặt được dù giờ còn trống
    const preOrdered = await preOrder(evening(21), 'Khách đặt món trước')
    expect(preOrdered.status).toBe(201)
    createdReservationIds.push((preOrdered.body.reservation ?? preOrdered.body).id)

    // và chồng giờ thì vẫn 409, không phải 400 của luồng đơn
    const overlapping = await preOrder(evening(20, 30), 'Khách chồng giờ')
    expect(overlapping.status).toBe(409)
    expect(overlapping.body.message).toBe('Error.ReservationSlotTaken')
  })
})
