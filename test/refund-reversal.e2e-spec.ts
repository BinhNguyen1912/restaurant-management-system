import { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import request from 'supertest'
import { AppModule } from '../src/app.module'
import { PrismaService } from '../src/shared/service/prisma.service'
import { LedgerPostingService } from '../src/shared/service/ledger-posting.service'
import { purgeAppendOnly } from './helpers/purge-append-only'

/**
 * Hoàn tiền khi huỷ đơn đã thu (§M2 #1) — mặt pháp lý quan trọng nhất của sổ cái.
 *
 * Luật Kế toán 88/2015 Điều 41: sai thì ghi **bút toán đảo**, không sửa bản gốc. Nên mỗi ca ở đây
 * kiểm hai thứ cùng lúc: bản gốc còn nguyên, và bản đảo bù đúng từng dòng.
 *
 * Vì sao phải có test riêng: huỷ đơn đã thu trước đây **không đảo sổ** khi đơn có cọc — bút toán
 * thu tiền mang `refId` của Payment tất toán, còn code tìm theo `Order.paymentId` (Payment cọc), nên
 * không thấy gì và bỏ qua im lặng. Không có lỗi nào nổi lên: sổ vẫn "cân", chỉ có doanh thu của
 * đơn đã huỷ nằm lại.
 */
describe('Hoàn tiền khi huỷ đơn đã thu (e2e)', () => {
  let app: INestApplication
  let prisma: PrismaService
  let posting: LedgerPostingService
  let token: string
  let adminUserId: number

  const createdOrderIds: number[] = []
  const createdPaymentIds: number[] = []
  const createdGuestIds: number[] = []
  const originalTableStates = new Map<number, { status: string; openedAt: Date | null; openedById: number | null }>()

  const api = () => request(app.getHttpServer())
  const auth = () => ({ Authorization: `Bearer ${token}` })

  const takeTable = async (branchId: number) => {
    const free = await prisma.tableNode.findFirst({
      where: { branchId, status: 'AVAILABLE' },
      orderBy: { id: 'asc' },
    })
    if (!free) throw new Error('Không còn bàn trống để chạy test hoàn tiền')

    if (!originalTableStates.has(free.id)) {
      originalTableStates.set(free.id, {
        status: free.status,
        openedAt: free.openedAt,
        openedById: free.openedById,
      })
    }
    return prisma.tableNode.update({
      where: { id: free.id },
      data: { status: 'OCCUPIED', openedAt: new Date(), openedById: adminUserId },
    })
  }

  const pickSkuWithRecipe = async () => {
    const sku = await prisma.sKU.findFirst({
      where: {
        deletedAt: null,
        product: { deletedAt: null, status: 'ACTIVE' },
        skuRecipeIngredients: { some: { deletedAt: null } },
      },
      orderBy: { id: 'asc' },
    })
    if (!sku) throw new Error('Không có SKU nào có định lượng — dữ liệu nền thiếu recipe')
    return sku
  }

  /** Đơn của khách, CHƯA thu tiền. */
  const createOrder = async () => {
    const branch = await prisma.branch.findFirstOrThrow({ where: { isActive: true }, orderBy: { id: 'asc' } })
    const table = await takeTable(branch.id)

    const guestLogin = await api()
      .post('/guest/login')
      .send({ name: 'e2e hoàn tiền', tableNodeId: table.id, token: table.token })
      .expect(201)
    const guestId = guestLogin.body.guest.id as number
    createdGuestIds.push(guestId)

    const sku = await pickSkuWithRecipe()
    const order = await api()
      .post(`/orders/create-order-for-guest/${guestId}`)
      .set(auth())
      .send([{ skuId: sku.id, quantity: 1 }])
      .expect(201)
    const orderId = order.body.id as number
    createdOrderIds.push(orderId)
    createdPaymentIds.push(order.body.paymentId)

    return {
      branch,
      guestId,
      orderId,
      skuId: sku.id,
      paymentId: order.body.paymentId as number,
      grandTotal: order.body.grandTotal as string,
    }
  }

  /** Đơn đã tạo + đã thu tiền mặt: trả về cả bút toán thu tiền để so với bút toán đảo. */
  const paidCashOrder = async () => {
    const created = await createOrder()
    await api().post(`/orders/pay-guest/${created.guestId}`).send({ method: 'CASH' }).set(auth()).expect(200)

    const paidEntry = await prisma.ledgerEntry.findFirstOrThrow({
      where: { refType: 'ORDER_PAID_CASH', status: 'POSTED', lines: { some: { orderId: created.orderId } } },
      include: { lines: true },
      orderBy: { id: 'asc' },
    })
    return { ...created, paidEntry }
  }

  /**
   * Huỷ đơn. `UpdateOrderDTO` dùng chung với luồng sửa món nên đòi cả `skuId` + `quantity`; gửi
   * lại đúng dòng đang có để không vô tình sửa đơn trong lúc huỷ.
   */
  const cancelOrder = (orderId: number, reason: string, skuId: number) =>
    api().put(`/orders/${orderId}`).set(auth()).send({ status: 'CANCELLED', skuId, quantity: 1, reason })

  const linesOf = async (entryId: number) =>
    prisma.ledgerLine.findMany({ where: { entryId }, select: { accountId: true, direction: true, amount: true } })

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile()
    app = moduleRef.createNestApplication()
    await app.init()
    prisma = app.get(PrismaService)
    posting = app.get(LedgerPostingService)

    const login = await api().post('/auth/login').send({ email: 'admin@order.com', password: '123456' }).expect(201)
    token = login.body.accessToken
    adminUserId = login.body.user.id as number
  })

  afterAll(async () => {
    for (const [id, state] of originalTableStates) {
      await prisma.tableNode
        .update({ where: { id }, data: { status: state.status as never, openedAt: state.openedAt, openedById: state.openedById } })
        .catch((error) => console.warn(`[e2e cleanup] trả trạng thái bàn #${id}: ${error?.message}`))
    }

    // Bút toán + nhật ký là append-only ở tầng DB: chỉ xoá được trong transaction có cờ dọn dẹp.
    await purgeAppendOnly(prisma, async (tx) => {
      /**
       * Xác định bút toán của suite TRƯỚC khi xoá dòng nào: xoá dòng trước rồi mới tìm bút toán thì
       * bút toán không khớp điều kiện bị bỏ lại với 0 dòng — mỗi lượt chạy lại để thêm một đám "bút
       * toán lệch" rác trong DB dùng chung. `refType` bị giới hạn để không xoá nhầm bút toán khác
       * có cùng `refId` (refId chỉ là số, trùng nhau giữa các loại sự kiện là bình thường).
       */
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
          ],
        },
      })
      await tx.guest.deleteMany({ where: { id: { in: createdGuestIds } } })
    }).catch((error) => console.warn(`[e2e cleanup] hoàn tiền: ${error?.message}`))

    await app.close()
  })

  it('huỷ đơn đã thu: ghi bút toán đảo bù từng dòng, doanh thu về 0, payment REFUNDED', async () => {
    const { orderId, skuId, paymentId, paidEntry } = await paidCashOrder()

    const cancelled = await cancelOrder(orderId, 'e2e: khách trả món', skuId)
    expect(cancelled.status).toBe(200)

    // 1) bản gốc còn nguyên (append-only) và có đúng 1 bút toán đảo trỏ về nó
    const originalAfter = await prisma.ledgerEntry.findUniqueOrThrow({ where: { id: paidEntry.id } })
    expect(originalAfter.status).toBe('POSTED')
    expect(originalAfter.postedAt).toBeTruthy()

    const reversal = await prisma.ledgerEntry.findFirst({
      where: { reversalOfId: paidEntry.id },
      include: { lines: true },
    })
    expect(reversal).toBeTruthy()
    expect(reversal!.refType).toBe('REFUND')
    expect(reversal!.status).toBe('POSTED')
    expect(reversal!.memo).toBe('e2e: khách trả món')

    // 2) đảo đúng từng dòng: cùng tài khoản, cùng số tiền, NGƯỢC chiều
    const reverseOf = (direction: string) => (direction === 'DEBIT' ? 'CREDIT' : 'DEBIT')
    const expected = paidEntry.lines
      .map((line) => `${line.accountId}:${reverseOf(line.direction)}:${line.amount.toFixed(2)}`)
      .sort()
    const actual = reversal!.lines
      .map((line) => `${line.accountId}:${line.direction}:${line.amount.toFixed(2)}`)
      .sort()
    expect(actual).toEqual(expected)

    // 3) doanh thu của đơn này = 0 trên mọi tài khoản doanh thu/thuế/phí
    const revenueLines = await prisma.ledgerLine.findMany({
      where: {
        orderId,
        account: { code: { in: ['REVENUE_FOOD', 'SERVICE_CHARGE', 'TAX_PAYABLE', 'TIP_PAYABLE'] } },
      },
      select: { direction: true, amount: true },
    })
    const net = revenueLines.reduce(
      (sum, line) => (line.direction === 'CREDIT' ? sum + Number(line.amount) : sum - Number(line.amount)),
      0,
    )
    expect(net).toBe(0)

    // 4) tiền đã trả lại khách nằm ở tài khoản quỹ: CASH của đơn này về 0
    const cashLines = await prisma.ledgerLine.findMany({
      where: { orderId, account: { code: 'CASH' } },
      select: { direction: true, amount: true },
    })
    const cashNet = cashLines.reduce(
      (sum, line) => (line.direction === 'DEBIT' ? sum + Number(line.amount) : sum - Number(line.amount)),
      0,
    )
    expect(cashNet).toBe(0)

    // 5) payment REFUNDED, hoàn đúng số đã thu, có nhật ký kèm lý do
    const payment = await prisma.payment.findUniqueOrThrow({ where: { id: paymentId } })
    expect(payment.status).toBe('REFUNDED')
    expect(Number(payment.refundedAmount)).toBe(Number(payment.amount))

    const audit = await prisma.auditLog.findFirst({
      where: { action: 'PAYMENT_REFUNDED', entityType: 'PAYMENT', entityId: paymentId },
    })
    expect(audit).toBeTruthy()
    expect(audit!.reason).toBe('e2e: khách trả món')

    // 6) toàn sổ vẫn cân — bút toán đảo không được làm lệch Nợ/Có
    const integrity = await api().get('/ledger/integrity').set(auth()).expect(200)
    expect(integrity.body.unbalancedEntries).toBe(0)
  })

  it('huỷ lần hai không sinh bút toán đảo thứ hai', async () => {
    const { orderId, skuId, paidEntry } = await paidCashOrder()

    expect((await cancelOrder(orderId, 'e2e: huỷ lần 1', skuId)).status).toBe(200)
    expect(await prisma.ledgerEntry.count({ where: { reversalOfId: paidEntry.id } })).toBe(1)

    // CANCELLED -> CANCELLED là no-op (không lỗi), nhưng tuyệt đối không hoàn tiền lần hai
    const second = await cancelOrder(orderId, 'e2e: huỷ lần 2', skuId)
    expect(second.status).toBe(200)
    expect(await prisma.ledgerEntry.count({ where: { reversalOfId: paidEntry.id } })).toBe(1)
    expect(await prisma.ledgerEntry.count({ where: { refType: 'REFUND', refId: paidEntry.refId } })).toBe(1)
  })

  it('đơn có cọc: tiền thu bằng Payment tất toán riêng vẫn được đảo, cọc giữ nguyên SUCCESS', async () => {
    const { branch, orderId, skuId, grandTotal } = await createOrder()

    // Dựng đúng hình dạng của luồng "có cọc rồi thu nốt" (orders.repo khi `settled > 0`):
    // Order.paymentId trỏ về Payment CỌC, còn bút toán thu tiền mang refId của Payment TẤT TOÁN.
    const total = Number(grandTotal)
    const depositAmount = Math.floor(total / 2)
    const outstanding = total - depositAmount

    const deposit = await prisma.payment.create({
      data: {
        amount: depositAmount,
        method: 'CASH',
        status: 'SUCCESS',
        // cọc nhận TRƯỚC bữa: để ngày cũ, nếu không đối soát của "hôm nay" (lọc theo paidAt) của
        // suite khác sẽ thấy một payment SUCCESS không có bút toán và báo lệch
        paidAt: new Date(Date.now() - 3 * 86_400_000),
        currency: 'VND',
        branchId: branch.id,
        orderId,
      },
    })
    createdPaymentIds.push(deposit.id)

    const collected = await prisma.payment.create({
      data: {
        amount: outstanding,
        method: 'CASH',
        status: 'SUCCESS',
        paidAt: new Date(),
        currency: 'VND',
        branchId: branch.id,
        orderId,
      },
    })
    createdPaymentIds.push(collected.id)

    await prisma.order.update({ where: { id: orderId }, data: { paymentId: deposit.id, status: 'PAID' } })

    // bút toán của lần thu tất toán: Nợ CASH (phần còn lại) + Nợ DEPOSIT_LIABILITY (cọc)
    //                                   / Có REVENUE_FOOD (toàn hoá đơn)
    const settleEntry = await posting.postEntry({
      branchId: branch.id,
      refType: 'ORDER_PAID_CASH',
      refId: collected.id,
      idempotencyKey: `e2e-refund:deposit-settle:${collected.id}`,
      memo: `Thu tiền mặt đơn #${orderId} (cọc + còn lại)`,
      lines: [
        { accountCode: 'CASH', direction: 'DEBIT', amount: outstanding, orderId, paymentId: collected.id },
        { accountCode: 'DEPOSIT_LIABILITY', direction: 'DEBIT', amount: depositAmount, orderId, paymentId: collected.id },
        { accountCode: 'REVENUE_FOOD', direction: 'CREDIT', amount: total, orderId, paymentId: collected.id },
      ],
    })
    expect(settleEntry.created).toBe(true)

    // Trước khi sửa, chỗ này không tìm ra bút toán nào (tìm theo payment cọc) nên KHÔNG đảo sổ.
    expect((await cancelOrder(orderId, 'e2e: huỷ đơn có cọc', skuId)).status).toBe(200)

    const reversal = await prisma.ledgerEntry.findFirst({
      where: { reversalOfId: settleEntry.id },
      include: { lines: true },
    })
    expect(reversal).toBeTruthy()
    expect(reversal!.refType).toBe('REFUND')

    const lines = (await linesOf(reversal!.id)).map((line) => ({
      direction: line.direction,
      amount: Number(line.amount),
    }))
    expect(lines).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ direction: 'CREDIT', amount: outstanding }),
        expect.objectContaining({ direction: 'CREDIT', amount: depositAmount }),
        expect.objectContaining({ direction: 'DEBIT', amount: total }),
      ]),
    )

    // Tiền thực sự trả lại khách là phần thu tất toán -> REFUNDED
    const collectedAfter = await prisma.payment.findUniqueOrThrow({ where: { id: collected.id } })
    expect(collectedAfter.status).toBe('REFUNDED')
    expect(Number(collectedAfter.refundedAmount)).toBe(outstanding)

    // Cọc chưa trả về khách bằng tiền mặt: bút toán đảo trả nó thành nợ phải trả, nên Payment cọc
    // KHÔNG được đánh dấu REFUNDED (đánh dấu là nói dối về dòng tiền).
    const depositAfter = await prisma.payment.findUniqueOrThrow({ where: { id: deposit.id } })
    expect(depositAfter.status).toBe('SUCCESS')
    expect(Number(depositAfter.refundedAmount)).toBe(0)

    /**
     * Cọc trên sổ của ĐƠN này: bút toán tất toán ghi Nợ `DEPOSIT_LIABILITY` (cọc chuyển thành
     * doanh thu), bút toán đảo ghi Có đúng số đó ⇒ net 0, tức là cọc trở về trạng thái "còn nợ
     * khách" như trước khi tất toán. Bút toán NHẬN cọc thuộc về reservation (không mang `orderId`)
     * nên không nằm trong phép cộng này — trả cọc ra tiền mặt là thao tác riêng.
     */
    const liability = await prisma.ledgerLine.findMany({
      where: { orderId, account: { code: 'DEPOSIT_LIABILITY' } },
      select: { direction: true, amount: true },
    })
    const liabilityNet = liability.reduce(
      (sum, line) => (line.direction === 'CREDIT' ? sum + Number(line.amount) : sum - Number(line.amount)),
      0,
    )
    expect(liabilityNet).toBe(0)

    // Toàn sổ vẫn cân sau khi đảo một bút toán 3 dòng
    const integrity = await api().get('/ledger/integrity').set(auth()).expect(200)
    expect(integrity.body.unbalancedEntries).toBe(0)
  })
})
