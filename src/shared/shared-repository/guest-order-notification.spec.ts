import { SharedOrdersRepo } from '@/shared/shared-repository/shared-orders.repo'
import { deduct_stock, revert_stock } from '@/shared/constants/lua.constant'
import { WS_EVENTS } from '@/shared/constants/others.constant'

/** DB, Redis, queue and socket transport are boundaries; run the real guest-order workflow. */
function setup(failure?: 'read' | 'emit' | 'transaction') {
  let stock = 10
  let committed: { id: number; items: { sentToKitchenAt: Date | null }[] } | null = null
  const events: { room: string; event: string; payload: any }[] = []
  const order = { id: 41, status: 'PENDING', items: [{ sentToKitchenAt: null as Date | null }] }
  const prisma = {
    $transaction: async (work: (tx: any) => Promise<unknown>) => {
      const result = await work({
        guest: { findUnique: async () => ({ id: 7, tableNodeId: 3 }) },
        tableNode: { findUniqueOrThrow: async () => ({
          id: 3, branchId: 2, status: 'OCCUPIED',
          branch: { taxRate: 0, serviceChargeRate: 0, pricesIncludeTax: true },
        }) },
        reservation: { findFirst: async () => null },
        sKU: { findUniqueOrThrow: async () => ({
          id: 1, price: 20000, value: 'Lớn', productId: 1,
          product: { name: 'Phở', taxRate: 0, images: [], productTranslations: [] },
        }) },
        payment: { create: async () => ({ id: 9 }) },
        order: { create: async () => order },
        productSKUSnapshot: { updateMany: async ({ data }: any) => {
          order.items[0].sentToKitchenAt = data.sentToKitchenAt
          return { count: 1 }
        } },
      })
      if (failure === 'transaction') throw new Error('commit failed')
      committed = order
      return result
    },
    socket: { findFirst: async () => null },
    productSKUSnapshot: { findMany: async () => {
      if (failure === 'read') throw new Error('KDS read unavailable')
      return [{ id: 51, orderId: 41, productName: 'Phở', skuValue: 'Lớn', quantity: 1,
        kitchenStatus: 'PENDING', sentToKitchenAt: order.items[0].sentToKitchenAt,
        order: { id: 41, status: 'PENDING', branchId: 2, tableNode: { name: 'Bàn 3' }, guest: { name: 'Khách' } } }]
    } },
  }
  const redis = {
    luaScripts: new Map([[deduct_stock.split('.')[0], 'deduct'], [revert_stock.split('.')[0], 'revert']]),
    runLuaScript: async (script: string) => {
      if (script === 'revert') { stock += 2; return { success: true } }
      stock -= 2
      return { errors: [], updated: [], lowStock: [], deducted: [{ ingredientId: 1, quantity: 2 }] }
    },
  }
  const gateway = { server: { to: (room: string) => ({ emit: (event: string, payload: unknown) => {
    if (event === WS_EVENTS.KITCHEN_ITEMS_SENT && failure === 'emit') throw new Error('transport unavailable')
    events.push({ room, event, payload })
  } }) } }
  const repo = new SharedOrdersRepo(prisma as any, redis as any, { add: async () => undefined } as any,
    gateway as any, {} as any, {} as any, {} as any)
  return { repo, events, stock: () => stock, committed: () => committed }
}

describe('guest create-order → KDS postcommit notification', () => {
  it.each(['read', 'emit'] as const)('returns committed order without restoring stock when notification %s fails', async (failure) => {
    const state = setup(failure)
    await expect(state.repo.CreateOrdersForGuest({ guestId: 7, orderItems: [{ skuId: 1, quantity: 1 }] }))
      .resolves.toMatchObject({ id: 41, status: 'PENDING' })
    expect(state.committed()?.items[0].sentToKitchenAt).toBeInstanceOf(Date)
    expect(state.stock()).toBe(8)
  })

  it('still compensates Redis and rejects when the transaction cannot commit', async () => {
    const state = setup('transaction')
    await expect(state.repo.CreateOrdersForGuest({ guestId: 7, orderItems: [{ skuId: 1, quantity: 1 }] }))
      .rejects.toThrow('commit failed')
    expect(state.committed()).toBeNull()
    expect(state.stock()).toBe(10)
    expect(state.events.filter((event) => event.event === WS_EVENTS.KITCHEN_ITEMS_SENT)).toEqual([])
  })

  it('publishes committed kitchen items to the branch when transport is available', async () => {
    const state = setup()
    await state.repo.CreateOrdersForGuest({ guestId: 7, orderItems: [{ skuId: 1, quantity: 1 }] })
    expect(state.events.find((event) => event.event === WS_EVENTS.KITCHEN_ITEMS_SENT)).toMatchObject({
      room: 'branch:2', payload: { orderId: 41, items: [{ id: 51, kitchenStatus: 'PENDING' }] },
    })
  })
})
