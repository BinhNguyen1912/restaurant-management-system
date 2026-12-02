import { Logger } from '@nestjs/common'
import { KitchenRepo } from '@/routes/kitchen/kitchen.repo'
import { KitchenService } from '@/routes/kitchen/kitchen.service'
import { WS_EVENTS } from '@/shared/constants/others.constant'

function setup(failure?: 'read' | 'guest-emit' | 'branch-emit' | 'transaction') {
  let status = 'PENDING'
  const row = () => ({
    id: 51, orderId: 41, productName: 'Phở', skuValue: 'Lớn', quantity: 1,
    kitchenStatus: status, sentToKitchenAt: new Date('2026-01-01'), voidedAt: null,
    order: { id: 41, status: 'PENDING', branchId: 2, guestId: 7, tableNode: { name: 'Bàn 3' }, guest: { name: 'Khách' } },
  })
  const messages: { room: string; event: string; payload: unknown }[] = []
  const prisma = {
    $transaction: async (work: (tx: any) => Promise<unknown>) => {
      if (failure === 'transaction') throw new Error('database unavailable')
      return work({
        $queryRaw: async () => [{ id: 51 }],
        productSKUSnapshot: {
          findUnique: async () => row(),
          update: async ({ data }: any) => { status = data.kitchenStatus; return row() },
        },
      })
    },
    socket: { findMany: async () => {
      if (failure === 'read') throw new Error('socket lookup unavailable')
      return [{ socketId: 'guest-phone' }, { socketId: 'guest-tablet' }]
    } },
  }
  const gateway = { server: { to: (room: string) => ({ emit: (event: string, payload: unknown) => {
    if ((failure === 'guest-emit' && room === 'guest-phone') ||
        (failure === 'branch-emit' && room === 'branch:2')) throw new Error('socket transport unavailable')
    messages.push({ room, event, payload })
  } }) } }
  const repo = new KitchenRepo(prisma as any, { record: async () => undefined } as any)
  const service = new KitchenService(repo, prisma as any, gateway as any)
  const update = () => service.updateStatus({
    itemId: 51, body: { status: 'COOKING' }, user: { userId: 1, roleName: 'ADMIN', roleId: 1, iat: 1, exp: 9999999999 },
  })
  return { update, status: () => status, messages }
}

describe('kitchen update → guest notification', () => {
  let log: jest.SpyInstance
  beforeEach(() => { log = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined) })
  afterEach(() => log.mockRestore())

  it.each(['read', 'guest-emit', 'branch-emit'] as const)('returns persisted status when notification %s fails and logs failure', async (failure) => {
    const state = setup(failure)
    await expect(state.update()).resolves.toMatchObject({ data: { id: 51, kitchenStatus: 'COOKING' } })
    expect(state.status()).toBe('COOKING')
    expect(log).toHaveBeenCalled()
  })

  it('notifies both guest devices on a real change, but not on an idempotent retry', async () => {
    const state = setup()
    await state.update()
    await state.update()
    expect(state.messages.filter((message) => message.event === WS_EVENTS.ORDER_STATUS_UPDATED)).toEqual([
      expect.objectContaining({ room: 'guest-phone', payload: expect.objectContaining({ orderId: 41, kitchenStatus: 'COOKING' }) }),
      expect.objectContaining({ room: 'guest-tablet', payload: expect.objectContaining({ orderId: 41, kitchenStatus: 'COOKING' }) }),
    ])
    expect(log).not.toHaveBeenCalled()
  })

  it('returns the persisted send-to-kitchen ticket when its notification fails', async () => {
    let persisted = false
    const repo = {
      sendToKitchen: async () => {
        persisted = true
        return {
          branchId: 2,
          order: { id: 41, tableName: 'Bàn 3', guestName: 'Khách', branchName: 'Chi nhánh 2' },
          items: [{ id: 51, productName: 'Phở', skuValue: 'Lớn', quantity: 1 }],
          sentAt: new Date('2026-01-01'),
          sentByName: 'Admin',
        }
      },
    } as unknown as KitchenRepo
    const gateway = {
      server: { to: () => ({ emit: () => { throw new Error('transport unavailable') } }) },
    } as unknown as ConstructorParameters<typeof KitchenService>[2]
    const service = new KitchenService(repo, {} as ConstructorParameters<typeof KitchenService>[1], gateway)

    await expect(service.sendToKitchen({
      orderId: 41, body: {},
      user: { userId: 1, roleName: 'ADMIN', roleId: 1, iat: 1, exp: 9999999999 },
    })).resolves.toMatchObject({
      message: 'Đã gửi bếp', data: { ticket: { orderId: 41, items: [{ id: 51 }] } },
    })
    expect(persisted).toBe(true)
    expect(log).toHaveBeenCalled()
  })

  it('still rejects a failed persisted mutation without sending notifications', async () => {
    const state = setup('transaction')
    await expect(state.update()).rejects.toThrow('database unavailable')
    expect(state.status()).toBe('PENDING')
    expect(state.messages).toEqual([])
  })
})
