import { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import request from 'supertest'
import { AppModule } from '../src/app.module'
import { PrismaService } from '../src/shared/service/prisma.service'
import { RedisService } from '../src/shared/service/redis.service'
import { purgeAppendOnly } from './helpers/purge-append-only'
import { removeBranches } from './helpers/remove-branches'

/**
 * VAT theo TỪNG MÓN (bia 10%, đồ ăn 8%) — đi trọn đường thật: sản phẩm → đơn → sổ cái → phiếu in.
 *
 * Vì sao cần test này: trước đây VAT là MỘT mức của cả đơn (`Branch.taxRate`). Quán có bia thì
 * hoặc khai 8% cho bia (thiếu thuế), hoặc khai 10% cho cơm (thu thừa khách) — không cách nào đúng,
 * vì mức thuế là thuộc tính của loại hàng chứ không của quán.
 *
 * Spec này dựng một chi nhánh RIÊNG (VAT 8%, phí 5%, giá đã gồm thuế) để mọi con số kỳ vọng tính
 * được bằng tay, và để không đụng vào dữ liệu báo cáo của chi nhánh thật.
 *
 * Ba thứ được khoá:
 * 1. đơn lưu mức thuế của TỪNG dòng (snapshot) và tổng thuế = Σ thuế của từng nhóm;
 * 2. bút toán ghi `TAX_PAYABLE` đúng bằng tổng đó (sổ và đơn không thể lệch);
 * 3. phiếu in ra bảng VAT theo mức, Σ các mức = tổng thuế trên phiếu.
 */
describe('VAT theo từng món (e2e)', () => {
  let app: INestApplication
  let prisma: PrismaService
  let redis: RedisService
  let token: string

  let branchId: number
  let areaId: number
  let tableId: number
  let tableToken: string

  /** Hai món khác loại hàng: cơm 8% và bia 10% */
  let foodSkuId: number
  let drinkSkuId: number
  let foodPrice: number
  let drinkPrice: number
  let foodProductId: number
  let drinkProductId: number
  const originalProductTaxRates = new Map<number, { original: string | null }>()
  const stockBackup = new Map<string, Record<string, string>>()

  const createdOrderIds: number[] = []
  const createdPaymentIds: number[] = []
  const createdGuestIds: number[] = []
  const createdInvoiceIds: number[] = []

  const api = () => request(app.getHttpServer())
  const auth = () => ({ Authorization: `Bearer ${token}` })

  /** Nạp tồn kho lớn cho nguyên liệu của HAI món test dùng, giữ bản gốc để trả lại. */
  const topUpStock = async (skuIds: number[]) => {
    const recipes = await prisma.sKURecipeIngredient.findMany({
      where: { skuId: { in: skuIds }, deletedAt: null },
      select: { ingredientId: true },
    })
    const ingredientIds = [...new Set(recipes.map((row) => row.ingredientId))]
    const ingredients = await prisma.ingredient.findMany({
      where: { id: { in: ingredientIds } },
      select: { id: true, unitId: true, name: true, minStock: true },
    })
    for (const ingredient of ingredients) {
      const key = `ingredient:${ingredient.id}`
      const hash = ((await redis.getHash<string>(key)) ?? {}) as Record<string, string>
      if (!stockBackup.has(key)) stockBackup.set(key, hash)
      await redis.setHash(key, {
        stock: 1_000_000,
        minStock: Number(hash.minStock ?? ingredient.minStock ?? 0),
        unitId: hash.unitId ?? ingredient.unitId,
        name: hash.name ?? ingredient.name,
      })
    }
  }

  const restoreStock = async () => {
    for (const [key, hash] of stockBackup) {
      if (Object.keys(hash).length === 0) await redis.del(key)
      else await redis.setHash(key, hash)
    }
  }

  /** Đơn khách gọi tại bàn của chi nhánh test (chưa thu tiền). */
  const createOrder = async (items: { skuId: number; quantity: number }[]) => {
    const guestLogin = await api()
      .post('/guest/login')
      .send({ name: `e2e thuế theo món ${Date.now()}`, tableNodeId: tableId, token: tableToken })
      .expect(201)
    const guestId = guestLogin.body.guest.id as number
    createdGuestIds.push(guestId)

    const order = await api()
      .post(`/orders/create-order-for-guest/${guestId}`)
      .set(auth())
      .send(items)
      .expect(201)
    createdOrderIds.push(order.body.id as number)
    createdPaymentIds.push(order.body.paymentId as number)
    return { guestId, orderId: order.body.id as number, order }
  }

  const payCash = async (guestId: number) => {
    await api().post(`/orders/pay-guest/${guestId}`).set(auth()).send({ method: 'CASH' }).expect(200)
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile()
    app = moduleRef.createNestApplication()
    await app.init()
    prisma = app.get(PrismaService)
    redis = app.get(RedisService)

    const login = await api().post('/auth/login').send({ email: 'admin@order.com', password: '123456' }).expect(201)
    token = login.body.accessToken
    const adminUserId = login.body.user.id as number

    // Chi nhánh riêng, cấu hình biết trước: VAT 8% đã gồm trong giá, phí phục vụ 5%
    const branch = await prisma.branch.create({
      data: {
        code: `E2EVAT${Date.now().toString().slice(-6)}`,
        name: 'Nhà hàng E2E VAT theo món',
        taxRate: 8,
        serviceChargeRate: 5,
        pricesIncludeTax: true,
      },
    })
    branchId = branch.id

    const area = await prisma.area.create({ data: { name: `Khu E2E ${Date.now()}`, branchId, isActive: true } })
    areaId = area.id

    const table = await prisma.tableNode.create({
      data: {
        name: `Bàn E2E ${Date.now().toString().slice(-4)}`,
        seats: 4,
        type: 'TABLE',
        status: 'OCCUPIED',
        positionX: 0,
        positionY: 0,
        width: 100,
        height: 100,
        imageUrl: '',
        area: { connect: { id: areaId } },
        branch: { connect: { id: branchId } },
        token: `e2e-vat-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        openedAt: new Date(),
        openedBy: { connect: { id: adminUserId } },
      },
    })
    tableId = table.id
    tableToken = table.token

    // Hai SKU của HAI sản phẩm khác nhau, có định lượng để việc trừ kho chạy như thật
    const skus = await prisma.sKU.findMany({
      where: {
        deletedAt: null,
        product: { deletedAt: null, status: 'ACTIVE' },
        skuRecipeIngredients: { some: { deletedAt: null } },
      },
      orderBy: { id: 'asc' },
      take: 40,
      select: { id: true, price: true, productId: true, product: { select: { taxRate: true } } },
    })
    const first = skus[0]
    const second = skus.find((sku) => sku.productId !== first?.productId)
    if (!first || !second) throw new Error('Cần 2 SKU thuộc 2 sản phẩm khác nhau — dữ liệu nền thiếu')

    foodSkuId = first.id
    foodProductId = first.productId
    foodPrice = Number(first.price)
    // "Đồ ăn": mức của chi nhánh (8%) — chính là đường mặc định
    drinkSkuId = second.id
    drinkProductId = second.productId
    drinkPrice = Number(second.price)

    originalProductTaxRates.set(foodProductId, { original: null })
    originalProductTaxRates.set(drinkProductId, { original: null })
    await prisma.product.update({ where: { id: foodProductId }, data: { taxRate: 8 } })
    await prisma.product.update({ where: { id: drinkProductId }, data: { taxRate: 10 } })

    await topUpStock([foodSkuId, drinkSkuId])
  }, 180_000)

  afterAll(async () => {
    await restoreStock().catch((error) => console.warn(`[e2e cleanup] trả tồn kho: ${error?.message}`))

    for (const [productId] of originalProductTaxRates) {
      await prisma.product
        .update({ where: { id: productId }, data: { taxRate: null } })
        .catch((error) => console.warn(`[e2e cleanup] trả VAT sản phẩm #${productId}: ${error?.message}`))
    }

    await purgeAppendOnly(prisma, async (tx) => {
      // Gom id bút toán TRƯỚC khi xoá dòng: xoá dòng trước thì bút toán không còn khớp điều kiện
      // và ở lại với 0 dòng ("bút toán lệch" rác) trong DB dùng chung.
      const entryIds = (
        await tx.ledgerEntry.findMany({
          where: {
            refType: {
              in: ['ORDER_PAID_CASH', 'ORDER_PAID_VNPAY', 'REFUND', 'REVERSAL', 'ORDER_COGS', 'DEPOSIT_SETTLED'],
            },
            OR: [
              { refId: { in: [...createdPaymentIds, ...createdOrderIds] } },
              { lines: { some: { orderId: { in: createdOrderIds } } } },
            ],
          },
          select: { id: true },
        })
      ).map((entry) => entry.id)

      // ProductSKUSnapshot -> Order -> Payment: hai FK này là NO ACTION nên phải đúng thứ tự.
      await tx.invoice.deleteMany({ where: { orderId: { in: createdOrderIds } } })
      await tx.productSKUSnapshot.deleteMany({ where: { orderId: { in: createdOrderIds } } })
      await tx.order.deleteMany({ where: { id: { in: createdOrderIds } } })
      await tx.payment.deleteMany({ where: { id: { in: createdPaymentIds } } })
      await tx.ledgerLine.deleteMany({ where: { entryId: { in: entryIds } } })
      await tx.ledgerEntry.deleteMany({ where: { id: { in: entryIds } } })
      await tx.auditLog.deleteMany({
        where: {
          OR: [
            { entityType: 'ORDER', entityId: { in: createdOrderIds } },
            { entityType: 'PAYMENT', entityId: { in: createdPaymentIds } },
            { entityType: 'INVOICE', entityId: { in: createdInvoiceIds } },
          ],
        },
      })
      await tx.guest.deleteMany({ where: { id: { in: createdGuestIds } } })
    }).catch((error) => console.warn(`[e2e cleanup] VAT theo món: ${error?.message}`))

    if (branchId) {
      await prisma.invoiceSequence.deleteMany({ where: { branchId } }).catch(() => undefined)
      await prisma.tableNode.deleteMany({ where: { id: tableId } }).catch(() => undefined)
      await prisma.area.deleteMany({ where: { id: areaId } }).catch(() => undefined)
      // Audit log là append-only và trỏ tới chi nhánh nên không xoá được: helper sẽ tắt chi nhánh.
      await removeBranches(prisma, [branchId])
    }

    await app.close()
  })

  it('đơn gọi cả cơm (8%) lẫn bia (10%): lưu mức của từng dòng, thuế = Σ thuế từng nhóm', async () => {
    const { order } = await createOrder([
      { skuId: foodSkuId, quantity: 2 },
      { skuId: drinkSkuId, quantity: 1 },
    ])

    expect(order.status).toBe(201)
    const items = (order.body.items as { skuId: number; taxRate: number | null }[]).sort((a, b) => a.skuId - b.skuId)
    const foodItem = items.find((item) => item.skuId === foodSkuId)
    const drinkItem = items.find((item) => item.skuId === drinkSkuId)
    expect(Number(foodItem?.taxRate)).toBe(8)
    expect(Number(drinkItem?.taxRate)).toBe(10)

    // Tính tay, KHÔNG dùng lại hàm của code: giá đã gồm thuế nên thuế = base/ (100+rate) * rate
    const foodBase = foodPrice * 2
    const drinkBase = drinkPrice
    const serviceCharge = Math.round((foodBase + drinkBase) * 0.05)
    const foodTax = Math.round((foodBase * 8) / 108)
    const drinkTax = Math.round((drinkBase * 10) / 110)
    const serviceTax = Math.round((serviceCharge * 8) / 108)

    expect(Number(order.body.subtotal)).toBe(foodBase + drinkBase)
    expect(Number(order.body.serviceChargeAmount)).toBe(serviceCharge)
    expect(Number(order.body.taxTotal)).toBe(foodTax + drinkTax + serviceTax)
    expect(Number(order.body.grandTotal)).toBe(foodBase + drinkBase + serviceCharge)
  })

  it('thu tiền: TAX_PAYABLE trong sổ đúng bằng tổng thuế của đơn, bút toán vẫn cân', async () => {
    const { guestId, orderId } = await createOrder([
      { skuId: foodSkuId, quantity: 2 },
      { skuId: drinkSkuId, quantity: 1 },
    ])
    await payCash(guestId)

    const order = await prisma.order.findUniqueOrThrow({ where: { id: orderId } })
    const entry = await prisma.ledgerEntry.findFirstOrThrow({
      where: { refType: 'ORDER_PAID_CASH', status: 'POSTED', lines: { some: { orderId } } },
      include: { lines: { include: { account: true } } },
    })

    const taxLines = entry.lines.filter((line) => line.account.code === 'TAX_PAYABLE')
    expect(taxLines).toHaveLength(1)
    expect(taxLines[0].direction).toBe('CREDIT')
    expect(taxLines[0].amount.toString()).toBe(order.taxTotal.toString())

    const debit = entry.lines
      .filter((line) => line.direction === 'DEBIT')
      .reduce((total, line) => total + Number(line.amount), 0)
    const credit = entry.lines
      .filter((line) => line.direction === 'CREDIT')
      .reduce((total, line) => total + Number(line.amount), 0)
    expect(debit).toBe(credit)
    expect(debit).toBe(Number(order.grandTotal))
  })

  it('phiếu tính tiền in được bảng VAT theo mức, Σ các mức = tổng thuế trên phiếu', async () => {
    const { guestId, orderId } = await createOrder([
      { skuId: foodSkuId, quantity: 2 },
      { skuId: drinkSkuId, quantity: 1 },
    ])
    await payCash(guestId)

    const invoice = await api()
      .post('/invoices')
      .set(auth())
      .send({ orderId, customerName: 'Khách E2E', customerPhone: '0901234567' })
      .expect(201)
    createdInvoiceIds.push(invoice.body.id as number)

    const taxLines = invoice.body.taxLines as { rate: number; base: number; tax: number }[]
    expect(taxLines).toHaveLength(2)
    expect(taxLines.map((line) => Number(line.rate))).toEqual([10, 8])
    const taxSum = taxLines.reduce((total, line) => total + Number(line.tax), 0)
    expect(taxSum).toBe(Number(invoice.body.taxTotal))

    // Dòng hàng trên phiếu phải nói mức thuế của CHÍNH món đó (không phải mức chung của đơn)
    const items = invoice.body.itemsSnapshot as { skuValue: string; taxRate: number | null }[]
    expect(items.map((item) => Number(item.taxRate)).sort((a, b) => a - b)).toEqual([8, 10])
  })

  it('huỷ một món: mức thuế của dòng còn lại vẫn đúng, không quay về mức chung', async () => {
    const { orderId } = await createOrder([
      { skuId: foodSkuId, quantity: 2 },
      { skuId: drinkSkuId, quantity: 1 },
    ])

    const items = await prisma.productSKUSnapshot.findMany({ where: { orderId }, orderBy: { id: 'asc' } })
    const drinkItem = items.find((item) => item.skuId === drinkSkuId)
    if (!drinkItem) throw new Error('Không thấy dòng bia trong đơn')

    await api()
      .post(`/orders/${orderId}/items/${drinkItem.id}/void`)
      .set(auth())
      .send({ reason: 'e2e: khách trả bia' })
      .expect(201)

    const after = await prisma.order.findUniqueOrThrow({ where: { id: orderId } })
    const foodBase = foodPrice * 2

    // Chỉ còn cơm 8% ⇒ về đúng công thức MỘT mức cũ: hệt đơn không có VAT theo món
    expect(after.subtotal.toString()).toBe(String(foodBase))

    // Công thức một mức làm tròn MỘT lần trên (món + phí), không cộng hai lần làm tròn của
    // từng phần — cộng lại thì lệch 1 đồng ở một số bộ giá.
    const billBeforeTax = foodBase + Number(after.serviceChargeAmount)
    expect(billBeforeTax).toBe(foodBase + Math.round(foodBase * 0.05))
    expect(Number(after.taxTotal)).toBe(Math.round((billBeforeTax * 8) / 108))

    // Dòng còn lại vẫn giữ mức thuế của CHÍNH nó (không bị ghi đè bằng mức mặc định của đơn)
    const remaining = await prisma.productSKUSnapshot.findMany({ where: { orderId, voidedAt: null } })
    expect(remaining).toHaveLength(1)
    expect(Number(remaining[0].taxRate)).toBe(8)
  })
})
