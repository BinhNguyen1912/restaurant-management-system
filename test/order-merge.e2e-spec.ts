import { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import request from 'supertest'
import { AppModule } from '../src/app.module'
import { PrismaService } from '../src/shared/service/prisma.service'
import { HashingService } from '../src/shared/service/hashing.service'
import { removeBranches } from './helpers/remove-branches'

/**
 * Gộp đơn (hai bàn trả một lần) — nghiệp vụ quầy thu ngân VN.
 *
 * Điều phải chứng minh:
 *  - món dồn sang đơn đích, đơn nguồn bị huỷ, và TIỀN của đơn đích được tính lại từ món
 *    (cả `Payment.amount` nếu khách chưa trả) — không phải cộng tay hai con số có sẵn;
 *  - dòng đã huỷ món ở lại đơn nguồn và KHÔNG được tính tiền ở đơn đích;
 *  - đơn nguồn bị huỷ nguyên tử: hai thu ngân cùng gộp một đơn vào hai đơn khác thì đúng một
 *    người thắng, người kia 409;
 *  - tiền đã chốt thì không gộp (đã thu, đã thu một phần, đã cấp phiếu); giảm giá/voucher/điểm
 *    treo trên đơn nguồn thì không gộp;
 *  - đơn đích phải còn MỞ (dồn món vào đơn bếp đã đóng thì món không ai làm);
 *  - bàn của đơn nguồn chỉ trả về trống khi không còn ai — cùng quy tắc với chuyển bàn;
 *  - nhật ký audit ghi đơn nguồn → đơn đích, `/audit-logs` vẫn đọc được action mới.
 */
describe('Gộp đơn (e2e)', () => {
  let app: INestApplication
  let prisma: PrismaService
  let token: string
  let branchId: number
  let otherBranchId: number
  let areaId: number
  let otherAreaId: number
  let skuId: number

  const createdOrderIds: number[] = []
  const createdPaymentIds: number[] = []
  const createdTableIds: number[] = []
  const createdGuestIds: number[] = []
  const createdAreaIds: number[] = []
  const createdInvoiceOrderIds: number[] = []
  const createdUserIds: number[] = []

  const api = () => request(app.getHttpServer())
  const auth = () => ({ Authorization: `Bearer ${token}` })

  const makeBranch = (label: string) =>
    prisma.branch.create({
      data: {
        code: `E2EMG${label}${Date.now().toString().slice(-6)}`,
        name: `Nhà hàng gộp đơn ${label}`,
        address: '1 Lê Lợi, Q.1, TP.HCM',
        logo: '',
        phone: '02838220000',
        taxRate: 0,
        serviceChargeRate: 0,
        pricesIncludeTax: true,
        isActive: true,
      },
    })

  const makeArea = async (branch: number, label: string) => {
    const area = await prisma.area.create({ data: { name: `Khu gộp ${label} ${Date.now()}`, branchId: branch } })
    createdAreaIds.push(area.id)
    return area
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile()
    app = moduleRef.createNestApplication()
    await app.init()
    prisma = app.get(PrismaService)

    const login = await api().post('/auth/login').send({ email: 'admin@order.com', password: '123456' }).expect(201)
    token = login.body.accessToken

    branchId = (await makeBranch('A')).id
    otherBranchId = (await makeBranch('B')).id
    areaId = (await makeArea(branchId, 'A')).id
    otherAreaId = (await makeArea(otherBranchId, 'B')).id

    const sku = await prisma.sKU.findFirst({ where: { deletedAt: null }, select: { id: true } })
    skuId = sku!.id
  }, 120_000)

  afterAll(async () => {
    if (createdInvoiceOrderIds.length) {
      await prisma.invoice.deleteMany({ where: { orderId: { in: createdInvoiceOrderIds } } })
    }
    if (createdOrderIds.length) {
      await prisma.productSKUSnapshot.deleteMany({ where: { orderId: { in: createdOrderIds } } })
      await prisma.order.deleteMany({ where: { id: { in: createdOrderIds } } })
    }
    if (createdPaymentIds.length) {
      await prisma.payment.deleteMany({ where: { id: { in: createdPaymentIds } } })
    }
    if (createdGuestIds.length) {
      await prisma.guest.deleteMany({ where: { id: { in: createdGuestIds } } })
    }
    if (createdTableIds.length) {
      await prisma.tableNode.deleteMany({ where: { id: { in: createdTableIds } } })
    }
    if (createdUserIds.length) {
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } })
    }
    if (createdAreaIds.length) {
      await prisma.area.deleteMany({ where: { id: { in: createdAreaIds } } })
    }
    // Chi nhánh ở lại: AuditLog là append-only và các dòng audit trỏ tới nó (khoá ngoại) — helper
    // xoá được thì xoá, vướng khoá ngoại thì tắt hoạt động.
    await removeBranches(prisma, [branchId, otherBranchId].filter(Boolean) as number[])
    await app.close()
  })

  const makeTable = async ({
    status = 'AVAILABLE',
    branch = branchId,
    area = areaId,
  }: { status?: 'AVAILABLE' | 'OCCUPIED'; branch?: number; area?: number } = {}) => {
    const table = await prisma.tableNode.create({
      data: {
        name: `bàn ${Date.now()}-${Math.round(Math.random() * 10_000)}`,
        seats: 4,
        type: 'TABLE',
        status,
        positionX: 0,
        positionY: 0,
        width: 60,
        height: 60,
        imageUrl: '',
        areaId: area,
        branchId: branch,
        token: `e2emg${Date.now()}${Math.round(Math.random() * 10_000)}`,
      },
    })
    createdTableIds.push(table.id)
    return table
  }

  const openTable = (tableId: number) => api().post(`/table-node/${tableId}/open`).set(auth()).expect(201)

  const makeGuest = async (tableId: number, name = 'Khách E2E') => {
    const guest = await prisma.guest.create({ data: { name, tableNodeId: tableId } })
    createdGuestIds.push(guest.id)
    return guest
  }

  /** một đơn với `lines` dòng món; mặc định 2 × 20.000 = 40.000 */
  const makeOrder = async ({
    tableNodeId,
    status = 'PENDING',
    paymentStatus = 'PENDING',
    guestId = null,
    branch = branchId,
    lines = [{ quantity: 2, price: 20_000 }],
    discountTotal = 0,
    voidedLines = 0,
  }: {
    tableNodeId: number | null
    status?: 'PENDING' | 'CONFIRMED' | 'PREPARING' | 'READY' | 'COMPLETED' | 'PAID' | 'CANCELLED'
    paymentStatus?: 'PENDING' | 'SUCCESS'
    guestId?: number | null
    branch?: number
    lines?: { quantity: number; price: number }[]
    discountTotal?: number
    voidedLines?: number
  }) => {
    const subtotal = lines.reduce((sum, line) => sum + line.quantity * line.price, 0)
    const payment = await prisma.payment.create({
      data: { amount: subtotal - discountTotal, method: 'CASH', status: paymentStatus, branchId: branch },
    })
    createdPaymentIds.push(payment.id)

    const order = await prisma.order.create({
      data: {
        paymentId: payment.id,
        branchId: branch,
        status,
        type: 'AT_TABLE',
        subtotal,
        discountTotal,
        grandTotal: subtotal - discountTotal,
        currency: 'VND',
        tableNodeId,
        guestId,
        items: {
          create: [
            ...lines.map((line) => ({
              skuId,
              productName: 'Phở bò',
              skuValue: 'Lớn',
              quantity: line.quantity,
              skuPrice: line.price,
              image: '',
              productTranslations: [],
            })),
            ...Array.from({ length: voidedLines }, () => ({
              skuId,
              productName: 'Trà đá',
              skuValue: 'Ly',
              quantity: 1,
              skuPrice: 5_000,
              image: '',
              productTranslations: [],
              voidedAt: new Date(),
              voidReason: 'khách đổi ý',
            })),
          ],
        },
      },
    })
    createdOrderIds.push(order.id)
    return order
  }

  const issueInvoice = async (orderId: number, amount: number) => {
    const invoice = await prisma.invoice.create({
      data: {
        branchId,
        orderId,
        code: `E2EMG-${Date.now()}-${Math.round(Math.random() * 100_000)}`,
        customerName: 'Khách E2E',
        subtotal: amount,
        grandTotal: amount,
        branchSnapshot: {},
        itemsSnapshot: [],
      },
    })
    createdInvoiceOrderIds.push(orderId)
    return invoice
  }

  const merge = (sourceOrderId: number, targetOrderId: number, reason?: string) =>
    api().post(`/orders/${sourceOrderId}/merge-into`).set(auth()).send({ targetOrderId, reason })

  it('gộp: món dồn sang đơn đích, tiền tính lại từ MÓN, đơn nguồn bị huỷ, bàn nguồn trả về trống', async () => {
    const sourceTable = await makeTable()
    const targetTable = await makeTable()
    await openTable(sourceTable.id)
    await openTable(targetTable.id)
    const source = await makeOrder({ tableNodeId: sourceTable.id, lines: [{ quantity: 1, price: 30_000 }] })
    const target = await makeOrder({ tableNodeId: targetTable.id, lines: [{ quantity: 2, price: 20_000 }] })

    const res = await merge(source.id, target.id, 'hai bàn nhập chung').expect(201)

    expect(res.body.sourceOrderId).toBe(source.id)
    expect(res.body.targetOrderId).toBe(target.id)
    expect(res.body.movedLines).toBe(1)
    expect(res.body.grandTotal).toBe('70000')
    // đơn nguồn không còn khách, bàn không còn đơn sống -> trả bàn
    expect(res.body.sourceTableReleased).toBe(true)

    const sourceAfter = await prisma.order.findUnique({ where: { id: source.id }, include: { items: true } })
    expect(sourceAfter!.status).toBe('CANCELLED')
    expect(sourceAfter!.items.filter((item) => !item.voidedAt)).toHaveLength(0)

    const targetAfter = await prisma.order.findUnique({
      where: { id: target.id },
      include: { items: true, payment: true },
    })
    expect(targetAfter!.items.filter((item) => !item.voidedAt)).toHaveLength(2)
    // 1 × 30.000 (đơn nguồn) + 2 × 20.000 (đơn đích): tính lại từ MÓN, không cộng hai grandTotal
    expect(Number(targetAfter!.subtotal)).toBe(70_000)
    expect(Number(targetAfter!.grandTotal)).toBe(70_000)
    // khách chưa trả: số tiền phải thu phải khớp tổng mới, không giữ con số cũ trên phiếu
    expect(Number(targetAfter!.payment.amount)).toBe(70_000)

    const tableAfter = await prisma.tableNode.findUnique({ where: { id: sourceTable.id } })
    expect(tableAfter!.status).toBe('AVAILABLE')
    expect(tableAfter!.openedAt).toBeNull()

    const audit = await prisma.auditLog.findFirst({
      where: { action: 'ORDER_MERGED', entityId: source.id },
      orderBy: { id: 'desc' },
    })
    expect(audit?.reason).toBe('hai bàn nhập chung')
    expect((audit?.before as { targetOrderId: number }).targetOrderId).toBe(target.id)
    expect((audit?.after as { movedLines: number }).movedLines).toBe(1)
    expect((audit?.after as { targetGrandTotal: string }).targetGrandTotal).toBe('70000')
  })

  it('dòng đã huỷ món ở lại đơn nguồn và KHÔNG được tính tiền ở đơn đích', async () => {
    const sourceTable = await makeTable()
    const targetTable = await makeTable()
    const source = await makeOrder({ tableNodeId: sourceTable.id, voidedLines: 1 })
    const target = await makeOrder({ tableNodeId: targetTable.id })

    await merge(source.id, target.id).expect(201)

    const sourceAfter = await prisma.order.findUnique({ where: { id: source.id }, include: { items: true } })
    expect(sourceAfter!.items).toHaveLength(1)
    expect(sourceAfter!.items[0].voidedAt).toBeTruthy()

    const targetAfter = await prisma.order.findUnique({ where: { id: target.id }, include: { items: true } })
    // chỉ dồn dòng sống: 2 × 20.000 của nguồn + 2 × 20.000 của đích (món 5.000 đã huỷ không đi theo)
    expect(targetAfter!.items).toHaveLength(2)
    expect(Number(targetAfter!.grandTotal)).toBe(80_000)
  })

  it('bàn nguồn còn đơn khác đang mở ⇒ KHÔNG đóng', async () => {
    const sourceTable = await makeTable()
    const targetTable = await makeTable()
    await openTable(sourceTable.id)
    const source = await makeOrder({ tableNodeId: sourceTable.id })
    await makeOrder({ tableNodeId: sourceTable.id })
    const target = await makeOrder({ tableNodeId: targetTable.id })

    const res = await merge(source.id, target.id).expect(201)
    expect(res.body.sourceTableReleased).toBe(false)

    const tableAfter = await prisma.tableNode.findUnique({ where: { id: sourceTable.id } })
    expect(tableAfter!.status).toBe('OCCUPIED')
    expect(tableAfter!.openedAt).toBeTruthy()
  })

  it('bàn nguồn còn KHÁCH khác ⇒ KHÔNG đóng (khách mất quyền gọi món nếu đóng)', async () => {
    const sourceTable = await makeTable()
    const targetTable = await makeTable()
    await openTable(sourceTable.id)
    const guest = await makeGuest(sourceTable.id, 'Khách bàn nguồn')
    const source = await makeOrder({ tableNodeId: sourceTable.id, guestId: guest.id })
    const target = await makeOrder({ tableNodeId: targetTable.id })

    const res = await merge(source.id, target.id).expect(201)
    expect(res.body.sourceTableReleased).toBe(false)

    const guestAfter = await prisma.guest.findUnique({ where: { id: guest.id } })
    expect(guestAfter!.tableNodeId).toBe(sourceTable.id)
  })

  it('hai thu ngân cùng gộp MỘT đơn nguồn vào hai đơn khác ⇒ đúng một người thắng, món không nhân đôi', async () => {
    const source = await makeOrder({ tableNodeId: (await makeTable()).id })
    const targetA = await makeOrder({ tableNodeId: (await makeTable()).id })
    const targetB = await makeOrder({ tableNodeId: (await makeTable()).id })

    const [first, second] = await Promise.all([merge(source.id, targetA.id), merge(source.id, targetB.id)])
    const statuses = [first.status, second.status].sort()
    expect(statuses[0]).toBe(201)
    // người thua: 409 nếu đọc được trạng thái cũ, 400 nếu đã thấy đơn bị huỷ — cả hai đều đúng
    expect([400, 409]).toContain(statuses[1])

    // món của đơn nguồn chỉ nằm ở MỘT đơn đích (1 dòng đích A + 1 dòng đích B + 1 dòng dồn sang)
    const liveLines = await prisma.productSKUSnapshot.count({
      where: { orderId: { in: [targetA.id, targetB.id] }, voidedAt: null },
    })
    expect(liveLines).toBe(3)
  })

  it('gộp đơn vào chính nó ⇒ 400 Error.SameOrderCannotMerge', async () => {
    const order = await makeOrder({ tableNodeId: (await makeTable()).id })
    const res = await merge(order.id, order.id).expect(400)
    expect(res.body.message).toBe('Error.SameOrderCannotMerge')
  })

  it('đơn nguồn đã thu tiền ⇒ 400 Error.OrderAlreadyPaidCannotMerge (và món ở nguyên chỗ cũ)', async () => {
    const source = await makeOrder({
      tableNodeId: (await makeTable()).id,
      status: 'PAID',
      paymentStatus: 'SUCCESS',
    })
    const target = await makeOrder({ tableNodeId: (await makeTable()).id })

    const res = await merge(source.id, target.id).expect(400)
    expect(res.body.message).toBe('Error.OrderAlreadyPaidCannotMerge')

    const sourceAfter = await prisma.order.findUnique({ where: { id: source.id }, include: { items: true } })
    expect(sourceAfter!.status).toBe('PAID')
    expect(sourceAfter!.items).toHaveLength(1)
  })

  it('đơn ĐÍCH đã thu tiền ⇒ 400 (cộng món vào đơn đã trả là đổi số tiền phải thu)', async () => {
    const source = await makeOrder({ tableNodeId: (await makeTable()).id })
    const target = await makeOrder({
      tableNodeId: (await makeTable()).id,
      status: 'PAID',
      paymentStatus: 'SUCCESS',
    })

    const res = await merge(source.id, target.id).expect(400)
    expect(res.body.message).toBe('Error.OrderAlreadyPaidCannotMerge')
  })

  it('đơn đã huỷ ⇒ 400 Error.OrderCancelledCannotMerge', async () => {
    const source = await makeOrder({ tableNodeId: (await makeTable()).id, status: 'CANCELLED' })
    const target = await makeOrder({ tableNodeId: (await makeTable()).id })

    const res = await merge(source.id, target.id).expect(400)
    expect(res.body.message).toBe('Error.OrderCancelledCannotMerge')
  })

  it('đơn nguồn đã cấp phiếu ⇒ 400 Error.OrderHasInvoiceCannotMerge (phiếu đã in mang số cũ)', async () => {
    const source = await makeOrder({ tableNodeId: (await makeTable()).id })
    await issueInvoice(source.id, 40_000)
    const target = await makeOrder({ tableNodeId: (await makeTable()).id })

    const res = await merge(source.id, target.id).expect(400)
    expect(res.body.message).toBe('Error.OrderHasInvoiceCannotMerge')
  })

  it('đơn ĐÍCH đã cấp phiếu ⇒ 400 (cấp phiếu rồi mà cộng thêm món là số trên phiếu thành sai)', async () => {
    const source = await makeOrder({ tableNodeId: (await makeTable()).id })
    const target = await makeOrder({ tableNodeId: (await makeTable()).id })
    await issueInvoice(target.id, 40_000)

    const res = await merge(source.id, target.id).expect(400)
    expect(res.body.message).toBe('Error.OrderHasInvoiceCannotMerge')
  })

  it('đơn nguồn đang có giảm giá ⇒ 400 Error.OrderDiscountCannotMerge (giảm giá cấp cho đơn đó)', async () => {
    const source = await makeOrder({ tableNodeId: (await makeTable()).id, discountTotal: 5_000 })
    const target = await makeOrder({ tableNodeId: (await makeTable()).id })

    const res = await merge(source.id, target.id).expect(400)
    expect(res.body.message).toBe('Error.OrderDiscountCannotMerge')
  })

  it('đơn đích đã COMPLETED ⇒ 400 Error.TargetOrderNotOpen (dồn món vào đơn bếp đã đóng)', async () => {
    const source = await makeOrder({ tableNodeId: (await makeTable()).id })
    const target = await makeOrder({ tableNodeId: (await makeTable()).id, status: 'COMPLETED' })

    const res = await merge(source.id, target.id).expect(400)
    expect(res.body.message).toBe('Error.TargetOrderNotOpen')
  })

  it('thu ngân chi nhánh khác không gộp được đơn của chi nhánh này', async () => {
    const hashing = app.get(HashingService)
    const staffRole = await prisma.role.findFirst({ where: { name: 'STAFF' } })
    expect(staffRole).toBeTruthy()

    const outsider = await prisma.user.create({
      data: {
        email: `e2e.merge.outsider.${Date.now()}@order.com`,
        password: await hashing.hashPassword('123456'),
        name: 'Thu ngân chi nhánh khác',
        status: 'ACTIVE',
        branchId: otherBranchId,
        roleId: staffRole!.id,
      },
    })
    createdUserIds.push(outsider.id)
    const login = await api().post('/auth/login').send({ email: outsider.email, password: '123456' }).expect(201)
    const outsiderAuth = { Authorization: `Bearer ${login.body.accessToken}` }

    const source = await makeOrder({ tableNodeId: (await makeTable()).id })
    const target = await makeOrder({ tableNodeId: (await makeTable()).id })

    const res = await api()
      .post(`/orders/${source.id}/merge-into`)
      .set(outsiderAuth)
      .send({ targetOrderId: target.id })
      .expect(400)
    expect(res.body.message).toContain('Không tìm thấy đơn')

    const sourceAfter = await prisma.order.findUnique({ where: { id: source.id }, include: { items: true } })
    expect(sourceAfter!.status).toBe('PENDING')
    expect(sourceAfter!.items).toHaveLength(1)
  })

  it('`/audit-logs` vẫn đọc được sau khi thêm action ORDER_MERGED', async () => {
    const logs = await api().get('/audit-logs').query({ limit: 100, entityType: 'ORDER' }).set(auth()).expect(200)
    expect((logs.body.data as { action: string }[]).map((row) => row.action)).toContain('ORDER_MERGED')
  })
})
