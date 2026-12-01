import { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import request from 'supertest'

import { AppModule } from '../src/app.module'
import { PrismaService } from '../src/shared/service/prisma.service'

/**
 * Đơn mua hàng & nhận hàng một phần (ticket #08, F2.2). Điều phải chứng minh:
 *
 *  - đặt 5 → nhận 2 → nhận 3: đơn đi `ORDERED → PARTIALLY_RECEIVED → RECEIVED`, mỗi lần nhận sinh
 *    MỘT phiếu nhập kho gắn dòng đơn, và tồn kho cộng đúng số nhận;
 *  - nhận thừa bị chặn: nhận 4 khi còn 3 phải 400 và **không** để lại phiếu nhập nào (không nửa vời);
 *  - gửi hai dòng trùng `lineId` cộng lại vượt số còn lại cũng bị chặn (nếu kiểm riêng từng dòng thì
 *    mỗi dòng đều "còn 3" và tổng nhận thành 4);
 *  - nhà cung cấp của phiếu lấy từ ĐƠN, không cho client gửi;
 *  - huỷ đơn đã nhận một phần bị chặn, nhưng đóng phần còn lại thì được (có lý do) — quyết định đã
 *    ghi trong Comments của vé;
 *  - nhập lẻ từ màn hình nguyên liệu vẫn chạy và không gắn dòng đơn.
 */
describe('Đơn mua hàng (e2e)', () => {
  let app: INestApplication
  let prisma: PrismaService
  let token: string
  let unitId: string
  let supplierId: number

  const createdOrderIds: number[] = []
  const createdIngredientIds: number[] = []
  const unique = () => Date.now().toString().slice(-7)

  const api = () => request(app.getHttpServer())
  const auth = () => ({ Authorization: `Bearer ${token}` })

  const makeIngredient = async (name: string) => {
    const ingredient = await prisma.ingredient.create({
      data: { name, stock: 0, unitId, unitCost: 0, minStock: 0, isActive: true },
    })
    createdIngredientIds.push(ingredient.id)
    return ingredient
  }

  const makeOrder = async (
    ingredientId: number,
    orderedQty: number,
    extra: Record<string, unknown> = {},
  ) => {
    const res = await api()
      .post('/purchase-orders')
      .set(auth())
      .send({
        supplierId,
        status: 'ORDERED',
        lines: [{ ingredientId, orderedQty, unitCost: 12_000 }],
        ...extra,
      })
      .expect(201)
    createdOrderIds.push(res.body.data.id)
    return res.body.data
  }

  const stockOf = async (ingredientId: number) => {
    const row = await prisma.ingredient.findUniqueOrThrow({ where: { id: ingredientId } })
    return Number(row.stock)
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile()
    app = moduleRef.createNestApplication()
    app.enableCors({ origin: true, credentials: true })
    await app.init()
    prisma = app.get(PrismaService)

    const login = await api()
      .post('/auth/login')
      .send({ email: 'admin@order.com', password: '123456' })
      .expect(201)
    token = login.body.accessToken

    const unit = await prisma.unit.findFirst({ select: { name: true } })
    if (!unit) throw new Error('DB chưa có đơn vị nào — chạy `npm run unit-seed` trước khi test')
    unitId = unit.name

    const supplier = await api()
      .post('/suppliers')
      .set(auth())
      .send({ name: `NCC đơn mua e2e ${unique()}`, phone: '0909111222' })
      .expect(201)
    supplierId = supplier.body.data.id
  }, 180_000)

  afterAll(async () => {
    /**
     * Dọn theo NHÀ CUNG CẤP chứ không chỉ theo id đã ghi: một ca fail giữa chừng (500 ở serialize) vẫn
     * commit được đơn vào DB mà test không kịp nhận id, và đơn mồ côi đó chặn `ingredient.deleteMany`
     * bằng FK ở lần chạy sau.
     */
    const bySupplier = supplierId
      ? await prisma.purchaseOrder.findMany({ where: { supplierId }, select: { id: true } })
      : []
    const orderIds = [...new Set([...createdOrderIds, ...bySupplier.map((row) => row.id)])]

    if (orderIds.length) {
      await prisma.stockReceipt.deleteMany({ where: { purchaseOrderLine: { purchaseOrderId: { in: orderIds } } } })
      await prisma.purchaseOrderLine.deleteMany({ where: { purchaseOrderId: { in: orderIds } } })
      await prisma.purchaseOrder.deleteMany({ where: { id: { in: orderIds } } })
    }
    if (createdIngredientIds.length) {
      await prisma.stockReceipt.deleteMany({ where: { ingredientId: { in: createdIngredientIds } } })
      await prisma.ingredient.deleteMany({ where: { id: { in: createdIngredientIds } } })
    }
    if (supplierId) await prisma.supplier.deleteMany({ where: { id: supplierId } })
    await app.close()
  })

  it('đặt 5 → nhận 2 → nhận 3: đơn đóng, mỗi lần nhận một phiếu nhập gắn dòng đơn, tồn kho khớp', async () => {
    const ingredient = await makeIngredient(`Nguyên liệu đơn mua e2e ${unique()}`)
    const order = await makeOrder(ingredient.id, 5)

    expect(order.code).toMatch(/^DH-\d{6}$/)
    expect(order.status).toBe('ORDERED')
    expect(order.lines[0].remainingQty).toBe(5)
    expect(Number(order.totalAmount)).toBe(60_000)
    const lineId = order.lines[0].id

    // --- nhận 2 trong 5
    const first = await api()
      .post(`/purchase-orders/${order.id}/receipts`)
      .set(auth())
      .send({ lines: [{ lineId, quantity: 2 }], note: 'đợt 1' })
      .expect(200)

    expect(first.body.data.status).toBe('PARTIALLY_RECEIVED')
    expect(first.body.data.lines[0].receivedQty).toBe(2)
    expect(first.body.data.lines[0].remainingQty).toBe(3)
    expect(Number(first.body.data.receivedAmount)).toBe(24_000)
    expect(await stockOf(ingredient.id)).toBe(2)

    // --- nhận thừa: còn 3 mà nhận 4 => chặn, và KHÔNG để lại phiếu nhập nào
    const before = await prisma.stockReceipt.count({ where: { ingredientId: ingredient.id } })
    const tooMuch = await api()
      .post(`/purchase-orders/${order.id}/receipts`)
      .set(auth())
      .send({ lines: [{ lineId, quantity: 4 }] })
      .expect(400)
    expect(String(tooMuch.body.message)).toContain('còn 3')
    expect(await prisma.stockReceipt.count({ where: { ingredientId: ingredient.id } })).toBe(before)
    expect(await stockOf(ingredient.id)).toBe(2)

    // --- hai dòng trùng lineId: 2 + 2 = 4 > 3 cũng phải bị chặn
    await api()
      .post(`/purchase-orders/${order.id}/receipts`)
      .set(auth())
      .send({
        lines: [
          { lineId, quantity: 2 },
          { lineId, quantity: 2 },
        ],
      })
      .expect(400)
    expect(await stockOf(ingredient.id)).toBe(2)

    // --- nhận nốt 3: đơn đóng
    const second = await api()
      .post(`/purchase-orders/${order.id}/receipts`)
      .set(auth())
      .send({ lines: [{ lineId, quantity: 3 }] })
      .expect(200)

    expect(second.body.data.status).toBe('RECEIVED')
    expect(second.body.data.lines[0].remainingQty).toBe(0)
    expect(Number(second.body.data.receivedAmount)).toBe(60_000)
    expect(await stockOf(ingredient.id)).toBe(5)

    // --- phiếu nhập: hai phiếu, gắn đúng dòng đơn, nhà cung cấp lấy từ ĐƠN
    const receipts = await prisma.stockReceipt.findMany({
      where: { ingredientId: ingredient.id },
      orderBy: { id: 'asc' },
    })
    expect(receipts).toHaveLength(2)
    expect(receipts.map((row) => row.quantity)).toEqual([2, 3])
    expect(receipts.every((row) => row.purchaseOrderLineId === lineId)).toBe(true)
    expect(receipts.every((row) => row.supplierId === supplierId)).toBe(true)
    expect(receipts.map((row) => row.stockAfter)).toEqual([2, 5])

    // --- nhận nữa thì bị chặn vì đơn đã đóng
    await api()
      .post(`/purchase-orders/${order.id}/receipts`)
      .set(auth())
      .send({ lines: [{ lineId, quantity: 1 }] })
      .expect(400)

    // --- lịch sử nhận đọc từ chi tiết đơn
    const detail = await api().get(`/purchase-orders/${order.id}`).set(auth()).expect(200)
    expect(detail.body.data.receipts).toHaveLength(2)
    expect(detail.body.data.receipts[0].quantity).toBe(3)
  })

  it('đơn nháp chưa nhận được; xác nhận xong mới nhận', async () => {
    const ingredient = await makeIngredient(`Nguyên liệu nháp e2e ${unique()}`)
    const res = await api()
      .post('/purchase-orders')
      .set(auth())
      .send({ supplierId, lines: [{ ingredientId: ingredient.id, orderedQty: 2, unitCost: 5_000 }] })
      .expect(201)
    createdOrderIds.push(res.body.data.id)
    expect(res.body.data.status).toBe('DRAFT')

    const lineId = res.body.data.lines[0].id
    const blocked = await api()
      .post(`/purchase-orders/${res.body.data.id}/receipts`)
      .set(auth())
      .send({ lines: [{ lineId, quantity: 1 }] })
      .expect(400)
    expect(String(blocked.body.message)).toContain('Error.PurchaseOrderNotReceivable')

    const confirmed = await api()
      .post(`/purchase-orders/${res.body.data.id}/confirm`)
      .set(auth())
      .expect(200)
    expect(confirmed.body.data.status).toBe('ORDERED')

    const received = await api()
      .post(`/purchase-orders/${res.body.data.id}/receipts`)
      .set(auth())
      .send({ lines: [{ lineId, quantity: 2 }] })
      .expect(200)
    expect(received.body.data.status).toBe('RECEIVED')
  })

  it('huỷ chỉ khi chưa nhận gì; đã nhận một phần thì đóng phần còn lại với lý do', async () => {
    const ingredient = await makeIngredient(`Nguyên liệu huỷ e2e ${unique()}`)

    // đơn chưa nhận: huỷ được
    const cancellable = await makeOrder(ingredient.id, 3)
    const cancelled = await api()
      .post(`/purchase-orders/${cancellable.id}/cancel`)
      .set(auth())
      .send({ reason: 'NCC báo hết hàng' })
      .expect(200)
    expect(cancelled.body.data.status).toBe('CANCELLED')

    // đơn đã nhận 2/3: huỷ bị chặn, đóng được
    const partial = await makeOrder(ingredient.id, 3)
    const lineId = partial.lines[0].id
    await api()
      .post(`/purchase-orders/${partial.id}/receipts`)
      .set(auth())
      .send({ lines: [{ lineId, quantity: 2 }] })
      .expect(200)

    const blocked = await api()
      .post(`/purchase-orders/${partial.id}/cancel`)
      .set(auth())
      .send({ reason: 'thôi' })
      .expect(400)
    expect(String(blocked.body.message)).toContain('không huỷ được')

    const closed = await api()
      .post(`/purchase-orders/${partial.id}/close`)
      .set(auth())
      .send({ reason: 'NCC giao thiếu, không giao nữa' })
      .expect(200)
    expect(closed.body.data.status).toBe('CLOSED')
    expect(closed.body.data.closedReason).toContain('giao thiếu')
    expect(closed.body.data.lines[0].remainingQty).toBe(1)
    // phần đã nhận vẫn nằm trong kho
    expect(await stockOf(ingredient.id)).toBe(2)

    // đóng lần hai: không còn gì để đóng
    await api()
      .post(`/purchase-orders/${partial.id}/close`)
      .set(auth())
      .send({ reason: 'đóng lần nữa' })
      .expect(400)
  })

  it('sửa dòng chỉ khi đơn còn nháp', async () => {
    const ingredient = await makeIngredient(`Nguyên liệu sửa e2e ${unique()}`)
    const other = await makeIngredient(`Nguyên liệu sửa 2 e2e ${unique()}`)
    const draft = await api()
      .post('/purchase-orders')
      .set(auth())
      .send({ supplierId, lines: [{ ingredientId: ingredient.id, orderedQty: 4, unitCost: 10_000 }] })
      .expect(201)
    createdOrderIds.push(draft.body.data.id)

    const updated = await api()
      .put(`/purchase-orders/${draft.body.data.id}`)
      .set(auth())
      .send({
        note: 'đổi sang hai dòng',
        lines: [
          { ingredientId: ingredient.id, orderedQty: 2, unitCost: 10_000 },
          { ingredientId: other.id, orderedQty: 1, unitCost: 30_000 },
        ],
      })
      .expect(200)
    expect(updated.body.data.lines).toHaveLength(2)
    expect(Number(updated.body.data.totalAmount)).toBe(50_000)

    await api().post(`/purchase-orders/${draft.body.data.id}/confirm`).set(auth()).expect(200)
    await api()
      .put(`/purchase-orders/${draft.body.data.id}`)
      .set(auth())
      .send({ note: 'sửa sau khi đã gửi NCC' })
      .expect(400)
  })

  it('nhập lẻ từ màn hình nguyên liệu vẫn chạy và không gắn dòng đơn', async () => {
    const ingredient = await makeIngredient(`Nguyên liệu nhập lẻ e2e ${unique()}`)
    const res = await api()
      .post(`/ingredients/${ingredient.id}/receipts`)
      .set(auth())
      .send({ quantity: 3, unitCost: 7_000, supplierId })
      .expect(201)

    expect(res.body.data.stock).toBe(3)
    const receipt = await prisma.stockReceipt.findFirstOrThrow({
      where: { ingredientId: ingredient.id },
    })
    expect(receipt.purchaseOrderLineId).toBeNull()
    expect(receipt.supplierId).toBe(supplierId)
  })
})
