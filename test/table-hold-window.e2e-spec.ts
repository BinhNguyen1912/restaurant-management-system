import { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import request from 'supertest'
import { AppModule } from '../src/app.module'
import { PrismaService } from '../src/shared/service/prisma.service'
import { topUpStockForOrders } from './helpers/stock'

/**
 * Cờ `TableNode.status = RESERVED` không còn là cổng phục vụ tại chỗ (ticket #04).
 *
 * Cờ đó bật cho MỌI lượt chưa kết thúc, không biết giờ: đặt một lượt cho tuần sau là cái bàn biến
 * khỏi danh sách phục vụ ngay hôm nay, và lễ tân phải ghi sổ ngoài hệ thống để xếp khách vãng lai.
 * Câu hỏi đúng là "có khách nào đang giữ khung giờ này mà chưa vào bàn không".
 *
 * Hai chiều đều phải giữ: bàn có lượt tối mai thì phục vụ được ngay bây giờ, còn bàn đang chờ khách
 * đặt trước tới thì không được nhận khách vãng lai — chiếm là mất lượt của họ. Và khách của lượt đã
 * vào bàn thì phải gọi món được, nếu không chính cái cổng này đuổi khách của mình ra khỏi bàn.
 */
describe('Bàn có lượt đặt: chỉ chặn phục vụ tại chỗ khi khung giờ đang chạy (e2e)', () => {
  let app: INestApplication
  let prisma: PrismaService
  let stock: { restore: () => Promise<void> } | null = null
  let token: string
  let adminUserId: number
  let branchId: number
  let areaId: number
  let skuId: number
  const createdTableIds: number[] = []
  const createdReservationIds: number[] = []

  const api = () => request(app.getHttpServer())
  const auth = () => ({ Authorization: `Bearer ${token}` })
  const inHours = (hours: number) => new Date(Date.now() + hours * 60 * 60 * 1000)
  const tomorrowAt = (hour: number) => {
    const day = new Date(Date.now() + 24 * 60 * 60 * 1000)
    day.setHours(hour, 0, 0, 0)
    return day
  }
  const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000)

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile()
    app = moduleRef.createNestApplication()
    await app.init()
    prisma = app.get(PrismaService)
    // suite này gọi món thật (trừ kho Redis): tự nạp tồn trước, đừng dựa vào suite chạy trước
    stock = await topUpStockForOrders(app)
    const login = await api().post('/auth/login').send({ email: 'admin@order.com', password: '123456' })
    token = login.body.accessToken
    const admin = await prisma.user.findFirstOrThrow({ where: { email: 'admin@order.com' } })
    adminUserId = admin.id
    branchId = admin.branchId!
    const area = await prisma.area.findFirstOrThrow({ where: { deletedAt: null }, orderBy: { id: 'asc' } })
    areaId = area.id
    if (!branchId) branchId = area.branchId
    skuId = (await inStockSkuId()) ?? 0
  })

  /**
   * Món mà kho còn đủ nguyên liệu: luồng gọi món trừ kho thật, nên chọn bừa một SKU là test đỏ vì
   * "hết hàng" của DB dev chứ không phải vì khung giờ.
   */
  const inStockSkuId = async () => {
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
    // `every()` trên mảng RỖNG trả true, nên phải đòi có ít nhất một dòng công thức: SKU chưa khai
    // định lượng vẫn lọt qua điều kiện cũ rồi bị tạo đơn từ chối, đúng thông điệp như thiếu tồn kho.
    const inStock = candidates.find(
      (sku) => sku.skuRecipeIngredients.length > 0 && sku.skuRecipeIngredients.every((line) => line.ingredient.stock >= line.quantity),
    )
    if (!inStock) throw new Error('DB dev không còn món nào đủ nguyên liệu để test luồng gọi món tại bàn')
    return inStock.id
  }

  afterAll(async () => {
    await stock?.restore()
    const orders = await prisma.order.findMany({
      where: { tableNodeId: { in: createdTableIds } },
      select: { id: true, paymentId: true },
    })
    if (orders.length) {
      const orderIds = orders.map((order) => order.id)
      const paymentIds = orders.map((order) => order.paymentId)
      await prisma.productSKUSnapshot.deleteMany({ where: { orderId: { in: orderIds } } })
      await prisma.order.deleteMany({ where: { id: { in: orderIds } } })
      await prisma.payment.deleteMany({ where: { id: { in: paymentIds } } })
    }
    if (createdReservationIds.length) {
      await prisma.reservation.deleteMany({ where: { id: { in: createdReservationIds } } })
    }
    if (createdTableIds.length) {
      await prisma.guest.deleteMany({ where: { tableNodeId: { in: createdTableIds } } })
      await prisma.tableNode.deleteMany({ where: { id: { in: createdTableIds } } })
    }
    await app.close()
  })

  const makeTable = async () => {
    const table = await prisma.tableNode.create({
      data: {
        name: `e2e cổng giờ ${Date.now()}-${Math.round(Math.random() * 10_000)}`,
        seats: 4,
        type: 'TABLE',
        status: 'AVAILABLE',
        positionX: 0,
        positionY: 0,
        width: 60,
        height: 60,
        imageUrl: '',
        token: `e2ehold${Date.now()}${Math.round(Math.random() * 10_000)}`,
        area: { connect: { id: areaId } },
        branch: { connect: { id: branchId } },
      },
    })
    createdTableIds.push(table.id)
    return table
  }

  /** lượt đặt bàn đi qua API thật, cho một khung giờ ở tương lai */
  const book = async (tableNodeId: number, at: Date) => {
    const res = await api()
      .post('/reservation')
      .set(auth())
      .send({
        customerName: 'Khách đặt trước',
        customerPhone: '0900000000',
        tableNodeId,
        guestCount: 2,
        reservationTime: at.toISOString(),
        note: null,
        hasPreOrder: false,
        preOrderItems: [],
        depositPercent: null,
      })
    if (res.status !== 201) throw new Error(`Không đặt được bàn: ${res.status} ${JSON.stringify(res.body)}`)
    const reservation = res.body.reservation ?? res.body
    createdReservationIds.push(reservation.id)
    return reservation
  }

  /**
   * Lượt đặt bàn đang diễn ra — dựng thẳng bằng DB vì API chỉ nhận giờ tương lai.
   *
   * Hình dạng có thật: khách đặt hôm qua cho 19:00 hôm nay, lễ tân đã xác nhận (hoặc đã cho vào bàn).
   */
  const makeReservationAt = async (tableNodeId: number, at: Date, status: 'CONFIRMED' | 'CHECKED_IN') => {
    const reservation = await prisma.reservation.create({
      data: {
        userId: adminUserId,
        createdById: adminUserId,
        customerName: 'Khách đang tới',
        customerPhone: '0900000000',
        guestCount: 2,
        reservationTime: at,
        hasPreOrder: false,
        status,
        tableNodeId,
        branchId,
        check_in_time: status === 'CHECKED_IN' ? at : null,
      },
    })
    createdReservationIds.push(reservation.id)
    return reservation
  }

  const openTable = (tableId: number) => api().post(`/table-node/${tableId}/open`).set(auth()).expect(201)

  const guestLogin = (table: { id: number; token: string }) =>
    api().post('/guest/login').send({ tableNodeId: table.id, token: table.token, name: 'Khách vãng lai' })

  const orderAsGuest = (accessToken: string) =>
    api()
      .post('/guest/new-order')
      .set({ Authorization: `Bearer ${accessToken}` })
      .send([{ skuId, quantity: 1 }])

  it('bàn có lượt tối mai: khách vãng lai ngồi được và gọi món được ngay hôm nay', async () => {
    const table = await makeTable()
    await book(table.id, tomorrowAt(19))
    expect((await prisma.tableNode.findUniqueOrThrow({ where: { id: table.id } })).status).toBe('RESERVED')

    await openTable(table.id)
    const login = await guestLogin(table).expect(201)
    await orderAsGuest(login.body.accessToken).expect(201)
  })

  it('bàn đang chờ khách đặt trước tới: mở bàn được nhưng không nhận đơn vãng lai', async () => {
    const table = await makeTable()
    await makeReservationAt(table.id, minutesAgo(30), 'CONFIRMED')

    await openTable(table.id)
    const login = await guestLogin(table).expect(201)
    const res = await orderAsGuest(login.body.accessToken).expect(400)
    expect(res.body.message).toContain('đã được đặt trước')
  })

  it('khách của lượt đã vào bàn vẫn gọi món được (bàn là của họ)', async () => {
    const table = await makeTable()
    await makeReservationAt(table.id, minutesAgo(10), 'CHECKED_IN')

    await openTable(table.id)
    const login = await guestLogin(table).expect(201)
    await orderAsGuest(login.body.accessToken).expect(201)
  })

  it('chuyển bàn sang bàn có lượt tối mai: được; sang bàn đang chờ khách tới: 400', async () => {
    const from = await makeTable()
    const futureHold = await makeTable()
    const currentHold = await makeTable()
    // ba tiếng nữa mới tới giờ: khung giờ đang chạy không chạm tới nó
    await book(futureHold.id, inHours(3))
    await makeReservationAt(currentHold.id, minutesAgo(20), 'CONFIRMED')

    await openTable(from.id)
    const login = await guestLogin(from).expect(201)
    const order = await orderAsGuest(login.body.accessToken).expect(201)
    const orderId = (Array.isArray(order.body) ? order.body[0] : order.body).id

    const moved = await api().post(`/orders/${orderId}/transfer-table`).set(auth()).send({ tableNodeId: futureHold.id })
    expect(moved.status).toBe(201)

    // đơn thứ hai để thử bàn đang bận (đơn đầu đã rời bàn cũ)
    const second = await orderAsGuest(login.body.accessToken).expect(201)
    const secondId = (Array.isArray(second.body) ? second.body[0] : second.body).id
    const blocked = await api()
      .post(`/orders/${secondId}/transfer-table`)
      .set(auth())
      .send({ tableNodeId: currentHold.id })
      .expect(400)
    expect(blocked.body.message).toBe('Error.TargetTableReserved')
  })
})
