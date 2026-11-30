import { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import request from 'supertest'

import { AppModule } from '../src/app.module'
import { PrismaService } from '../src/shared/service/prisma.service'
import { SupplierRepo } from '../src/routes/supplier/supplier.repo'
import { backfillSupplierReceipts } from '../src/routes/supplier/supplier.backfill'

/**
 * Danh mục nhà cung cấp (ticket #07, F2.1). Điều phải chứng minh:
 *
 *  - phiếu nhập trỏ được vào nhà cung cấp trong danh mục, và **đọc thì ưu tiên danh mục**: đổi tên
 *    nhà cung cấp thì phiếu cũ hiện tên mới, không hiện chuỗi cũ;
 *  - ghi mới vẫn **dual-write** tên vào cột chuỗi cũ, để đường đọc/báo cáo chưa biết FK không trống;
 *  - không tạo được hai nhà cung cấp cùng tên (khác hoa thường/khoảng trắng) — đây đúng là lỗi mà
 *    danh mục này sinh ra để dẹp;
 *  - đã có phiếu nhập thì **không xoá được**, phải tắt `isActive`; nhà cung cấp đã tắt thì không
 *    nhập hàng từ họ được nữa;
 *  - backfill gom biến thể tên về một nhà cung cấp và chạy lại không tạo bản trùng, không mất phiếu.
 */
describe('Danh mục nhà cung cấp (e2e)', () => {
  let app: INestApplication
  let prisma: PrismaService
  let supplierRepo: SupplierRepo
  let token: string
  let unitId: string

  const createdSupplierIds: number[] = []
  const createdIngredientIds: number[] = []
  const unique = () => Date.now().toString().slice(-7)

  const api = () => request(app.getHttpServer())
  const auth = () => ({ Authorization: `Bearer ${token}` })

  const makeSupplier = async (name: string, body: Record<string, unknown> = {}) => {
    const res = await api()
      .post('/suppliers')
      .set(auth())
      .send({ name, ...body })
      .expect(201)
    createdSupplierIds.push(res.body.data.id)
    return res.body.data
  }

  const makeIngredient = async (name: string) => {
    const ingredient = await prisma.ingredient.create({
      data: { name, stock: 0, unitId, unitCost: 10000, minStock: 0, isActive: true },
    })
    createdIngredientIds.push(ingredient.id)
    return ingredient
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile()
    app = moduleRef.createNestApplication()
    app.enableCors({ origin: true, credentials: true })
    await app.init()
    prisma = app.get(PrismaService)
    supplierRepo = app.get(SupplierRepo)

    const login = await api().post('/auth/login').send({ email: 'admin@order.com', password: '123456' }).expect(201)
    token = login.body.accessToken

    const unit = await prisma.unit.findFirst({ select: { name: true } })
    if (!unit) throw new Error('DB chưa có đơn vị nào — chạy `npm run unit-seed` trước khi test')
    unitId = unit.name
  }, 180_000)

  afterAll(async () => {
    if (createdIngredientIds.length) {
      await prisma.stockReceipt.deleteMany({ where: { ingredientId: { in: createdIngredientIds } } })
      await prisma.ingredient.deleteMany({ where: { id: { in: createdIngredientIds } } })
    }
    await prisma.supplier.deleteMany({ where: { id: { in: createdSupplierIds } } })
    await app.close()
  })

  it('nhập hàng theo nhà cung cấp trong danh mục: phiếu trỏ đúng FK, cột chuỗi được ghi kèm, đổi tên thì phiếu hiện tên mới', async () => {
    const suffix = unique()
    const supplier = await makeSupplier(`Công ty Thực phẩm E2E ${suffix}`, {
      phone: '0901234567',
      taxCode: `0312${suffix}`,
      openingBalance: 1_500_000,
    })

    expect(supplier.code).toMatch(/^NCC\d{3,}$/)
    expect(supplier.openingBalance).toBe(1_500_000)
    expect(supplier.receiptCount).toBe(0)

    const ingredient = await makeIngredient(`Nguyên liệu NCC e2e ${suffix}`)
    const received = await api()
      .post(`/ingredients/${ingredient.id}/receipts`)
      .set(auth())
      .send({ quantity: 5, unitCost: 20000, supplierId: supplier.id })
      .expect(201)

    // dual-write: FK + tên vào cột chuỗi cũ
    expect(received.body.data.receipt.supplierId).toBe(supplier.id)
    expect(received.body.data.receipt.supplier).toBe(supplier.name)

    const list = await api().get(`/ingredients/${ingredient.id}/receipts`).set(auth()).expect(200)
    const receipt = list.body.data.find((row: any) => row.id === received.body.data.receipt.id)
    expect(receipt.supplierId).toBe(supplier.id)
    expect(receipt.supplierCode).toBe(supplier.code)
    expect(receipt.supplier).toBe(supplier.name)
    /** cột chuỗi gốc vẫn còn giá trị — không bị xoá khi đã có FK */
    expect(receipt.supplier).toBeTruthy()

    // đổi tên nhà cung cấp -> phiếu cũ đọc theo FK nên hiện tên mới, không phải chuỗi cũ
    const renamed = `Công ty Thực phẩm E2E ${suffix} (đổi tên)`
    await api().put(`/suppliers/${supplier.id}`).set(auth()).send({ name: renamed }).expect(200)
    const afterRename = await api().get(`/ingredients/${ingredient.id}/receipts`).set(auth()).expect(200)
    const renamedReceipt = afterRename.body.data.find((row: any) => row.id === received.body.data.receipt.id)
    expect(renamedReceipt.supplier).toBe(renamed)

    const catalog = await api().get(`/suppliers?search=${encodeURIComponent(renamed)}`).set(auth()).expect(200)
    const row = catalog.body.data.find((item: any) => item.id === supplier.id)
    expect(row.receiptCount).toBe(1)
    expect(row.lastReceivedAt).toBeTruthy()
  })

  it('không tạo được nhà cung cấp trùng tên (khác hoa thường và khoảng trắng)', async () => {
    const suffix = unique()
    await makeSupplier(`Đại lý Hải Nam ${suffix}`)

    const duplicate = await api()
      .post('/suppliers')
      .set(auth())
      .send({ name: `  đại lý  HẢI NAM ${suffix}  ` })
      .expect(400)

    expect(String(duplicate.body.message)).toContain('cùng tên')
  })

  it('đã có phiếu nhập thì không xoá được; tắt hoạt động thay thế, và nhà cung cấp đã tắt thì không nhập hàng được', async () => {
    const suffix = unique()
    const supplier = await makeSupplier(`Nhà cung cấp sẽ tắt ${suffix}`)
    const ingredient = await makeIngredient(`Nguyên liệu NCC tắt ${suffix}`)

    await api()
      .post(`/ingredients/${ingredient.id}/receipts`)
      .set(auth())
      .send({ quantity: 2, unitCost: 15000, supplierId: supplier.id })
      .expect(201)

    const blocked = await api().delete(`/suppliers/${supplier.id}`).set(auth()).expect(400)
    expect(String(blocked.body.message)).toContain('không xoá được')
    expect(String(blocked.body.message)).toContain('isActive')

    const deactivated = await api()
      .put(`/suppliers/${supplier.id}`)
      .set(auth())
      .send({ isActive: false })
      .expect(200)
    expect(deactivated.body.data.isActive).toBe(false)

    const rejected = await api()
      .post(`/ingredients/${ingredient.id}/receipts`)
      .set(auth())
      .send({ quantity: 1, unitCost: 15000, supplierId: supplier.id })
      .expect(400)
    expect(String(rejected.body.message)).toContain('tắt hoạt động')

    // nhà cung cấp chưa có phiếu nào thì xoá được (không phải ai cũng phải tắt)
    const unused = await makeSupplier(`Nhà cung cấp chưa dùng ${suffix}`)
    await api().delete(`/suppliers/${unused.id}`).set(auth()).expect(200)
    createdSupplierIds.splice(createdSupplierIds.indexOf(unused.id), 1)
  })

  it('lọc theo isActive=true trả 200 và bỏ nhà cung cấp đã tắt (pipe ép "true" thành boolean)', async () => {
    const suffix = unique()
    const active = await makeSupplier(`NCC đang dùng ${suffix}`)
    const inactive = await makeSupplier(`NCC đã tắt ${suffix}`)
    await api().put(`/suppliers/${inactive.id}`).set(auth()).send({ isActive: false }).expect(200)

    /**
     * Ca này ghim một lỗi thật: `z.enum(['true','false'])` một mình trả 422 cho chính URL mà FE gửi
     * (`?isActive=true`), nên hộp nhập hàng không có nhà cung cấp nào để chọn. Lượt bấm thật bắt
     * được, e2e lúc đó không có ca này.
     */
    const list = await api().get('/suppliers?isActive=true').set(auth()).expect(200)
    const ids = list.body.data.map((row: any) => row.id)
    expect(ids).toContain(active.id)
    expect(ids).not.toContain(inactive.id)
  })

  it('backfill gom biến thể tên về một nhà cung cấp và chạy lại không tạo bản trùng, không mất phiếu', async () => {
    const suffix = unique()
    const ingredient = await makeIngredient(`Nguyên liệu backfill ${suffix}`)

    /** hai phiếu chỉ có chuỗi tự do, như hai người gõ khác nhau cho cùng một nhà cung cấp */
    const variants = [`Nhà cung cấp Backfill ${suffix}`, `  nhà  cung cấp  BACKFILL ${suffix}  `]
    for (const supplier of variants) {
      await api()
        .post(`/ingredients/${ingredient.id}/receipts`)
        .set(auth())
        .send({ quantity: 1, unitCost: 9000, supplier })
        .expect(201)
    }

    const suppliersBefore = await prisma.supplier.count()
    const first = await backfillSupplierReceipts(supplierRepo)
    const suppliersAfterFirst = await prisma.supplier.count()

    // Cả DB có thể còn phiếu chuỗi khác chưa gắn (dữ liệu dev), nên đếm phần của mình thay vì đếm tổng
    const mine = await prisma.stockReceipt.findMany({
      where: { ingredientId: ingredient.id },
      select: { supplierId: true },
    })
    expect(mine).toHaveLength(2)
    expect(mine.every((row) => row.supplierId !== null)).toBe(true)
    expect(new Set(mine.map((row) => row.supplierId)).size).toBe(1)

    /** hai biến thể tên -> đúng MỘT nhà cung cấp */
    expect(suppliersAfterFirst).toBeGreaterThanOrEqual(suppliersBefore + 1)
    const linkedSupplierId = mine[0].supplierId as number
    createdSupplierIds.push(linkedSupplierId)

    const stillUnlinked = await prisma.stockReceipt.count({
      where: { supplierId: null, supplier: { not: null }, ingredientId: ingredient.id },
    })
    expect(stillUnlinked).toBe(0)

    // chạy lại: không tạo thêm, không gắn thêm
    const second = await backfillSupplierReceipts(supplierRepo)
    expect(second.suppliersCreated).toBe(0)
    expect(second.linked).toBe(0)
    expect(await prisma.supplier.count()).toBe(suppliersAfterFirst)
    expect(first.linked).toBeGreaterThan(0)
  }, 120_000)
})
