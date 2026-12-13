import { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import request from 'supertest'

import { AppModule } from '../src/app.module'
import { LedgerPostingService } from '../src/shared/service/ledger-posting.service'
import { PrismaService } from '../src/shared/service/prisma.service'
import { removeBranches } from './helpers/remove-branches'

/**
 * Kiểm kê kho & hao hụt (ticket #06, F3). Điều phải chứng minh:
 *
 *  - chênh lệch đo tại **lúc chốt**, không phải lúc mở phiên: quán vẫn bán trong lúc kiểm kê, nên
 *    mốc mở phiên sẽ biến món đã bán thành "mất trộm" (và cho chốt mà không cần lý do);
 *  - mỗi dòng lệch **bắt buộc có lý do**, thiếu thì không chốt được phiên;
 *  - chốt xong `Ingredient.stock` bằng đúng số đếm, bút toán điều chỉnh cân;
 *  - **COGS của kỳ không nhảy** vì lần điều chỉnh (điều chỉnh đi qua INVENTORY_SHRINKAGE, không COGS);
 *  - hao hụt ngoài phiên trừ kho ngay và lên báo cáo tỉ lệ hao hụt.
 */
describe('Kiểm kê & hao hụt (e2e)', () => {
  let app: INestApplication
  let prisma: PrismaService
  let ledgerPosting: LedgerPostingService
  let token: string
  let branchId: number
  let unitId: string

  const createdIngredientIds: number[] = []
  const api = () => request(app.getHttpServer())
  const auth = () => ({ Authorization: `Bearer ${token}` })
  const errorKey = (body: unknown) => JSON.stringify(body)

  const makeIngredient = async (name: string, stock: number, unitCost: string) => {
    const ingredient = await prisma.ingredient.create({
      data: { name, stock, unitId, unitCost, minStock: 0, isActive: true },
    })
    createdIngredientIds.push(ingredient.id)
    return ingredient
  }

  /** tổng Nợ - Có của tài khoản COGS trong chi nhánh test: dùng để chứng minh kiểm kê không đụng COGS */
  const cogsTotal = async () => {
    const lines = await prisma.ledgerLine.findMany({
      where: { account: { code: 'COGS' }, entry: { branchId, status: 'POSTED' } },
      select: { direction: true, amount: true },
    })
    return lines
      .reduce((total, line) => total + (line.direction === 'DEBIT' ? Number(line.amount) : -Number(line.amount)), 0)
      .toFixed(2)
  }

  const lineOf = (session: any, ingredientId: number) => {
    const lines = session.lines as { ingredientId: number; [key: string]: any }[]
    const line = lines.find((item) => item.ingredientId === ingredientId)
    if (!line) throw new Error(`Phiên kiểm kê không có dòng cho nguyên liệu #${ingredientId}`)
    return line
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile()
    app = moduleRef.createNestApplication()
    app.enableCors({ origin: true, credentials: true })
    await app.init()
    prisma = app.get(PrismaService)
    ledgerPosting = app.get(LedgerPostingService)

    const login = await api().post('/auth/login').send({ email: 'admin@order.com', password: '123456' }).expect(201)
    token = login.body.accessToken

    const branch = await prisma.branch.create({
      data: {
        code: `E2EKK${Date.now().toString().slice(-7)}`,
        name: `Nhà hàng kiểm kê ${Date.now()}`,
        address: '1 Lê Lợi, Q.1, TP.HCM',
        logo: '',
        phone: '02838220000',
        taxRate: 0,
        serviceChargeRate: 0,
        pricesIncludeTax: true,
        isActive: true,
      },
    })
    branchId = branch.id

    const unit = await prisma.unit.findFirst({ select: { name: true } })
    if (!unit) throw new Error('DB chưa có đơn vị nào — chạy `npm run unit-seed` trước khi test')
    unitId = unit.name

    // hai tài khoản mà bút toán điều chỉnh cần; INVENTORY đã có trong seed, SHRINKAGE mới thêm ở vé này
    await prisma.ledgerAccount.upsert({
      where: { code: 'INVENTORY' },
      update: {},
      create: { code: 'INVENTORY', name: 'Hàng tồn kho', type: 'ASSET', isSystem: true },
    })
    await prisma.ledgerAccount.upsert({
      where: { code: 'INVENTORY_SHRINKAGE' },
      update: {},
      create: { code: 'INVENTORY_SHRINKAGE', name: 'Hao hụt hàng tồn kho', type: 'EXPENSE', isSystem: true },
    })
    await prisma.ledgerAccount.upsert({
      where: { code: 'COGS' },
      update: {},
      create: { code: 'COGS', name: 'Giá vốn hàng bán', type: 'EXPENSE', isSystem: true },
    })

    // một bút toán COGS có sẵn trong kỳ, để "COGS trước/sau" là phép so có nghĩa chứ không phải 0 = 0
    await ledgerPosting.postEntry({
      branchId,
      refType: 'ORDER_COGS',
      refId: 990_001,
      idempotencyKey: `e2e-stocktake-cogs-${branchId}`,
      occurredAt: new Date(),
      memo: 'COGS nền cho test kiểm kê',
      lines: [
        { accountCode: 'COGS', direction: 'DEBIT', amount: '100000.00' },
        { accountCode: 'INVENTORY', direction: 'CREDIT', amount: '100000.00' },
      ],
    })
  }, 180_000)

  afterAll(async () => {
    if (createdIngredientIds.length) {
      await prisma.stockWaste.deleteMany({ where: { ingredientId: { in: createdIngredientIds } } })
      await prisma.stocktakeLine.deleteMany({ where: { sessionId: { in: await sessionIds() } } })
      await prisma.stocktakeSession.deleteMany({ where: { branchId } })
      await prisma.ingredient.deleteMany({ where: { id: { in: createdIngredientIds } } })
    }
    await removeBranches(prisma, [branchId].filter(Boolean) as number[])
    await app.close()
  })

  const sessionIds = async () => {
    const sessions = await prisma.stocktakeSession.findMany({ where: { branchId }, select: { id: true } })
    return sessions.map((session) => session.id)
  }

  it('thiếu lý do thì không chốt được; chốt xong tồn bằng số đếm và COGS của kỳ không nhảy', async () => {
    const flour = await makeIngredient(`Bột e2e ${Date.now()}`, 10, '12000')
    const sugar = await makeIngredient(`Đường e2e ${Date.now()}`, 5, '15000')
    const cogsBefore = await cogsTotal()

    const opened = await api()
      .post('/stocktakes')
      .set(auth())
      .send({ branchId, ingredientIds: [flour.id, sugar.id] })
      .expect(201)
    const sessionId = opened.body.id

    expect(opened.body.status).toBe('OPEN')
    expect(lineOf(opened.body, flour.id).bookQtyAtOpen).toBe(10)

    // còn dòng chưa đếm thì chưa chốt được
    await api()
      .patch(`/stocktakes/${sessionId}/counts`)
      .set(auth())
      .send({ lines: [{ ingredientId: flour.id, countedQty: 8 }] })
      .expect(200)
    const uncounted = await api().post(`/stocktakes/${sessionId}/close`).set(auth()).send({}).expect(422)
    expect(errorKey(uncounted.body)).toContain('Error.StocktakeLineNotCounted')

    // đếm đủ, nhưng bột lệch 2kg mà chưa khai lý do -> vẫn không chốt được
    await api()
      .patch(`/stocktakes/${sessionId}/counts`)
      .set(auth())
      .send({ lines: [{ ingredientId: sugar.id, countedQty: 5 }] })
      .expect(200)
    const noReason = await api().post(`/stocktakes/${sessionId}/close`).set(auth()).send({}).expect(422)
    expect(errorKey(noReason.body)).toContain('Error.StocktakeVarianceReasonRequired')

    await api()
      .patch(`/stocktakes/${sessionId}/counts`)
      .set(auth())
      .send({ lines: [{ ingredientId: flour.id, countedQty: 8, reason: 'DAMAGED' }] })
      .expect(200)

    const closed = await api().post(`/stocktakes/${sessionId}/close`).set(auth()).send({}).expect(200)
    expect(closed.body.status).toBe('CLOSED')

    const flourLine = lineOf(closed.body, flour.id)
    expect(flourLine.bookQtyAtClose).toBe(10)
    expect(flourLine.variance).toBe(-2)
    expect(flourLine.reason).toBe('DAMAGED')

    const flourAfter = await prisma.ingredient.findUnique({ where: { id: flour.id }, select: { stock: true, unitCost: true } })
    expect(flourAfter!.stock).toBe(8)
    // điều chỉnh KHÔNG được sửa giá vốn, nếu không COGS kỳ sau nhảy
    expect(Number(flourAfter!.unitCost)).toBe(12_000)

    // sổ: Nợ hao hụt 24.000 / Có tồn kho 24.000
    const entry = await prisma.ledgerEntry.findUnique({
      where: { id: closed.body.ledgerEntryId },
      include: { lines: { include: { account: { select: { code: true } } } } },
    })
    const debit = entry!.lines
      .filter((line) => line.direction === 'DEBIT')
      .reduce((total, line) => total + Number(line.amount), 0)
    const credit = entry!.lines
      .filter((line) => line.direction === 'CREDIT')
      .reduce((total, line) => total + Number(line.amount), 0)
    expect(debit).toBe(24_000)
    expect(credit).toBe(24_000)
    expect(entry!.lines.find((line) => line.account.code === 'INVENTORY_SHRINKAGE')?.direction).toBe('DEBIT')
    expect(entry!.lines.find((line) => line.account.code === 'INVENTORY')?.direction).toBe('CREDIT')

    expect(await cogsTotal()).toBe(cogsBefore)
  })

  it('hao hụt ngoài phiên: trừ kho ngay, có bút toán, lên báo cáo với tỉ lệ đúng', async () => {
    const fish = await makeIngredient(`Cá e2e ${Date.now()}`, 20, '50000')
    /*
     * Ngày theo GIỜ VIỆT NAM, không phải UTC: máy chủ cắt kỳ báo cáo theo ngày địa phương, nên
     * từ 00:00 đến 07:00 giờ VN thì `toISOString()` vẫn trả ngày HÔM QUA — test xin kỳ hôm qua
     * trong khi phiếu hao hụt vừa tạo thuộc hôm nay, và báo cáo rỗng một cách vô lý.
     */
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date())

    const waste = await api()
      .post('/stocktakes/wastes')
      .set(auth())
      .send({ branchId, ingredientId: fish.id, quantity: 2, reason: 'BROKEN', occurredAt: new Date().toISOString() })
      .expect(201)

    expect(waste.body.stockAfter).toBe(18)
    expect(Number(waste.body.value)).toBe(100_000)

    const after = await prisma.ingredient.findUnique({ where: { id: fish.id }, select: { stock: true } })
    expect(after!.stock).toBe(18)

    const entry = await prisma.ledgerEntry.findUnique({
      where: { id: waste.body.ledgerEntryId },
      include: { lines: { include: { account: { select: { code: true } } } } },
    })
    expect(Number(entry!.lines.find((line) => line.account.code === 'INVENTORY_SHRINKAGE')!.amount)).toBe(100_000)
    expect(entry!.lines.find((line) => line.account.code === 'INVENTORY')!.direction).toBe('CREDIT')

    const report = await api()
      .get('/stocktakes/reports/waste')
      .query({ branchId, fromDate: today, toDate: today })
      .set(auth())
      .expect(200)
    const row = (report.body.data as { ingredientId: number; wasteQty: number; wasteValue: number; wasteRate: number }[]).find(
      (item) => item.ingredientId === fish.id,
    )
    expect(row).toBeDefined()
    expect(row!.wasteQty).toBe(2)
    expect(row!.wasteValue).toBe(100_000)
    // mẫu số = nhập trong kỳ + hao hụt = 0 + 2
    expect(row!.wasteRate).toBe(1)
    expect(report.body.denominator).toContain('received')
  })

  /*
   * Giá vốn THẬT của nguyên liệu là `Decimal(14,2)` (bình quân gia quyền), nên hoá đơn hao hụt gần như
   * luôn có phần lẻ hào. Sổ cái lại chỉ nhận đồng nguyên (`CHECK (amount = round(amount))`), nên đây
   * là ca dễ hỏng nhất: trước khi sửa, POST wastes với giá lẻ trả 500 vì ràng buộc DB, và cả phiên
   * kiểm kê không chốt được.
   *
   * Test này chạy qua HTTP + DB thật để chứng minh: giá trị báo cáo giữ đủ hào, còn dòng bút toán đã
   * quy về đồng và vẫn cân.
   */
  it('giá vốn lẻ (12.000,25) vẫn ghi sổ được: bút toán về đồng nguyên, giá trị báo cáo giữ hào', async () => {
    const shrimp = await makeIngredient(`Tôm e2e ${Date.now()}`, 10, '12000.25')
    /*
     * Ngày theo GIỜ VIỆT NAM, không phải UTC: máy chủ cắt kỳ báo cáo theo ngày địa phương, nên
     * từ 00:00 đến 07:00 giờ VN thì `toISOString()` vẫn trả ngày HÔM QUA — test xin kỳ hôm qua
     * trong khi phiếu hao hụt vừa tạo thuộc hôm nay, và báo cáo rỗng một cách vô lý.
     */
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date())

    const waste = await api()
      .post('/stocktakes/wastes')
      .set(auth())
      .send({ branchId, ingredientId: shrimp.id, quantity: 1.5, reason: 'BROKEN', occurredAt: new Date().toISOString() })
      .expect(201)

    // 1,5 × 12.000,25 = 18.000,375 -> giá trị lưu giữ 2 chữ số
    expect(Number(waste.body.value)).toBeCloseTo(18_000.38, 2)

    const entry = await prisma.ledgerEntry.findUnique({
      where: { id: waste.body.ledgerEntryId },
      include: { lines: { include: { account: { select: { code: true } } } } },
    })
    expect(entry).not.toBeNull()
    const debit = entry!.lines.filter((line) => line.direction === 'DEBIT').reduce((total, line) => total + Number(line.amount), 0)
    const credit = entry!.lines.filter((line) => line.direction === 'CREDIT').reduce((total, line) => total + Number(line.amount), 0)
    // Dòng sổ đã quy về đồng nguyên và hai vế vẫn cân.
    expect(debit).toBe(18_000)
    expect(credit).toBe(18_000)
    for (const line of entry!.lines) {
      expect(Number(line.amount)).toBe(Math.round(Number(line.amount)))
    }

    // Báo cáo hao hụt vẫn thấy đúng số tiền (không bị tròn theo bút toán).
    const report = await api()
      .get('/stocktakes/reports/waste')
      .query({ branchId, fromDate: today, toDate: today })
      .set(auth())
      .expect(200)
    const row = (report.body.data as { ingredientId: number; wasteValue: number }[]).find(
      (item) => item.ingredientId === shrimp.id,
    )
    expect(row).toBeDefined()
    expect(row!.wasteValue).toBeCloseTo(18_000.38, 2)
  })

  it('đang bán hàng thì kiểm kê: chênh lệch đo tại lúc chốt, không phải mốc mở phiên', async () => {
    const rice = await makeIngredient(`Gạo e2e ${Date.now()}`, 50, '20000')

    const opened = await api()
      .post('/stocktakes')
      .set(auth())
      .send({ branchId, ingredientIds: [rice.id] })
      .expect(201)
    const sessionId = opened.body.id

    // nhân viên đếm đúng bằng tồn sổ tại thời điểm đếm
    await api()
      .patch(`/stocktakes/${sessionId}/counts`)
      .set(auth())
      .send({ lines: [{ ingredientId: rice.id, countedQty: 50 }] })
      .expect(200)

    // trong lúc kiểm kê quán vẫn bán: đúng cái `inventory.processor` làm khi chốt đơn (trừ tồn)
    await prisma.ingredient.update({ where: { id: rice.id }, data: { stock: { decrement: 20 } } })

    // Nếu chênh lệch đo theo mốc MỞ phiên thì lệch = 0 và chốt được luôn. Đo theo lúc chốt thì lệch
    // +20 và BẮT BUỘC phải khai lý do — đây là bất biến của vé.
    const noReason = await api().post(`/stocktakes/${sessionId}/close`).set(auth()).send({}).expect(422)
    expect(errorKey(noReason.body)).toContain('Error.StocktakeVarianceReasonRequired')

    await api()
      .patch(`/stocktakes/${sessionId}/counts`)
      .set(auth())
      .send({ lines: [{ ingredientId: rice.id, countedQty: 50, reason: 'WRONG_ENTRY', note: 'bán trong lúc kiểm kê' }] })
      .expect(200)

    const closed = await api().post(`/stocktakes/${sessionId}/close`).set(auth()).send({}).expect(200)
    const line = lineOf(closed.body, rice.id)
    expect(line.bookQtyAtOpen).toBe(50)
    expect(line.bookQtyAtClose).toBe(30)
    expect(line.variance).toBe(20)

    const riceAfter = await prisma.ingredient.findUnique({ where: { id: rice.id }, select: { stock: true } })
    expect(riceAfter!.stock).toBe(50)

    // thừa hàng: Nợ tồn kho / Có hao hụt (giảm chi phí hao hụt), vẫn cân
    const entry = await prisma.ledgerEntry.findUnique({
      where: { id: closed.body.ledgerEntryId },
      include: { lines: { include: { account: { select: { code: true } } } } },
    })
    expect(entry!.lines.find((line) => line.account.code === 'INVENTORY')!.direction).toBe('DEBIT')
    expect(entry!.lines.find((line) => line.account.code === 'INVENTORY_SHRINKAGE')!.direction).toBe('CREDIT')
    expect(Number(entry!.lines.find((line) => line.account.code === 'INVENTORY')!.amount)).toBe(400_000)
  })

  it('một chi nhánh chỉ một phiên mở; huỷ phiên không sinh bút toán và mở lại được', async () => {
    const salt = await makeIngredient(`Muối e2e ${Date.now()}`, 3, '8000')

    const first = await api().post('/stocktakes').set(auth()).send({ branchId, ingredientIds: [salt.id] }).expect(201)

    const second = await api().post('/stocktakes').set(auth()).send({ branchId, ingredientIds: [salt.id] }).expect(409)
    expect(errorKey(second.body)).toContain('Error.StocktakeAlreadyOpen')

    const cancelled = await api().post(`/stocktakes/${first.body.id}/cancel`).set(auth()).expect(200)
    expect(cancelled.body.status).toBe('CANCELLED')
    expect(cancelled.body.ledgerEntryId).toBeNull()

    const reopened = await api().post('/stocktakes').set(auth()).send({ branchId, ingredientIds: [salt.id] }).expect(201)
    expect(reopened.body.status).toBe('OPEN')
    await api().post(`/stocktakes/${reopened.body.id}/cancel`).set(auth()).expect(200)
  })
})
