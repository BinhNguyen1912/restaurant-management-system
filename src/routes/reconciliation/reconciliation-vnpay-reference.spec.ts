import { ReconciliationService } from './reconciliation.service'
import { PrismaService } from '@/shared/service/prisma.service'
import { VnPayService } from '@/shared/service/vnpay.service'

/**
 * Đối soát VNPay phải tìm lại được giao dịch của một payment kể cả khi không còn đơn nào trỏ tới nó
 * (ticket #03): khi hoá đơn của lượt có cọc được thu nốt bằng tiền mặt, `Order.paymentId` được trỏ
 * sang Payment của lần thu đó, còn Payment cọc — vốn không mang `orderId` — chỉ còn giữ mã giao dịch.
 * Tra qua `Order.paymentId` thì payment cọc bị bỏ qua trong im lặng, tức là mất một chốt đối soát.
 */
describe('đối soát VNPay: tìm giao dịch của một payment', () => {
  const makeService = (stubs: {
    intents?: Record<string, { reference: string; createdAt: Date }>
    ordersByPaymentId?: Record<number, number[]>
    intentByOrders?: { reference: string; createdAt: Date } | null
  }) => {
    const prisma = {
      paymentIntent: {
        findUnique: jest.fn(
          async (args: { where: { reference: string } }) => stubs.intents?.[args.where.reference] ?? null,
        ),
        findFirst: jest.fn(async () => stubs.intentByOrders ?? null),
      },
      order: {
        findMany: jest.fn(async (args: { where: { paymentId: number } }) =>
          (stubs.ordersByPaymentId?.[args.where.paymentId] ?? []).map((id) => ({ id })),
        ),
      },
    }
    const service = new ReconciliationService(prisma as unknown as PrismaService, {} as VnPayService)
    return { prisma, service }
  }

  const resolve = (
    service: ReconciliationService,
    paymentId: number,
    transactionId?: string | null,
  ): Promise<{ reference: string; createdAt: Date } | null> =>
    (
      service as unknown as {
        resolveVnpayReference: (id: number, txn?: string | null) => Promise<{ reference: string; createdAt: Date } | null>
      }
    ).resolveVnpayReference(paymentId, transactionId)

  it('tra thẳng theo mã giao dịch, không cần đơn nào trỏ tới payment', async () => {
    const createdAt = new Date('2026-11-01T00:00:00.000Z')
    const { prisma, service } = makeService({ intents: { 'TXN-1': { reference: 'TXN-1', createdAt } } })

    await expect(resolve(service, 42, 'TXN-1')).resolves.toEqual({ reference: 'TXN-1', createdAt })
    expect(prisma.order.findMany).not.toHaveBeenCalled()
  })

  it('payment cọc đã bị trỏ khỏi đơn vẫn tra được', async () => {
    const createdAt = new Date('2026-11-02T00:00:00.000Z')
    const { service } = makeService({ intents: { 'TXN-2': { reference: 'TXN-2', createdAt } }, ordersByPaymentId: {} })

    await expect(resolve(service, 99, 'TXN-2')).resolves.toEqual({ reference: 'TXN-2', createdAt })
  })

  it('payment cũ không ghi mã giao dịch: lùi về đường qua đơn', async () => {
    const createdAt = new Date('2026-11-03T00:00:00.000Z')
    const { service } = makeService({
      ordersByPaymentId: { 7: [70] },
      intentByOrders: { reference: 'TXN-3', createdAt },
    })

    await expect(resolve(service, 7, null)).resolves.toEqual({ reference: 'TXN-3', createdAt })
  })

  it('không có mã giao dịch và không đơn nào trỏ tới: không có gì để so', async () => {
    const { service } = makeService({ ordersByPaymentId: {} })

    await expect(resolve(service, 5, null)).resolves.toBeNull()
  })
})
