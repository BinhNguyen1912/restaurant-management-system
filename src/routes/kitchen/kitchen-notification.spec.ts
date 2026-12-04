import { Logger } from '@nestjs/common'
import { KitchenRepo } from '@/routes/kitchen/kitchen.repo'
import { KitchenService } from '@/routes/kitchen/kitchen.service'
import { WS_EVENTS } from '@/shared/constants/others.constant'

function setup(failure?: 'read' | 'guest-emit' | 'branch-emit' | 'transaction') {
  let status = 'PENDING'
  /** trạng thái ĐƠN, tách khỏi trạng thái món — đơn giờ đi theo món (xem `settleOrderStatus`) */
  let orderStatus = 'PENDING'
  const row = () => ({
    id: 51, orderId: 41, productName: 'Phở', skuValue: 'Lớn', quantity: 1,
    kitchenStatus: status, sentToKitchenAt: new Date('2026-01-01'), voidedAt: null,
    order: { id: 41, status: orderStatus, branchId: 2, guestId: 7, tableNode: { name: 'Bàn 3' }, guest: { name: 'Khách' } },
  })
  const messages: { room: string; event: string; payload: unknown }[] = []
  /** mọi lần ghi trạng thái đơn, để khẳng định đơn có đi theo món hay không */
  const orderUpdates: string[] = []
  const prisma = {
    $transaction: async (work: (tx: any) => Promise<unknown>) => {
      if (failure === 'transaction') throw new Error('database unavailable')
      return work({
        $queryRaw: async () => [{ id: 51 }],
        productSKUSnapshot: {
          findUnique: async () => row(),
          // `settleOrderStatus` đọc MỌI dòng còn sống của đơn để suy ra trạng thái đơn.
          findMany: async () => [{ kitchenStatus: status }],
          update: async ({ data }: any) => { status = data.kitchenStatus; return row() },
        },
        order: {
          update: async ({ data }: any) => { orderStatus = data.status; orderUpdates.push(data.status); return row().order },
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
  return {
    update,
    status: () => status,
    orderStatus: () => orderStatus,
    orderUpdates,
    messages,
    /** service dùng cho các bước tiếp theo (COOKING → READY) trong cùng một setup */
    service: () => service,
  }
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
    /*
     * Lọc theo room của KHÁCH: từ khi đơn đi theo món, cùng tên `order-status-updated` còn được phát
     * cho room chi nhánh (`branch:2`) để panel Orders tự cập nhật. Điều test này bảo vệ là "mỗi thay
     * đổi thật chỉ báo MỘT lần cho TỪNG thiết bị của khách" — không phải "chỉ có sự kiện của khách".
     */
    expect(
      state.messages.filter(
        (message) => message.event === WS_EVENTS.ORDER_STATUS_UPDATED && message.room.startsWith('guest'),
      ),
    ).toEqual([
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

/**
 * Đơn đi theo MÓN (yêu cầu: "bếp xong món thì đơn sẵn sàng lên món, lên món thì hoàn tất").
 *
 * Trước đây `updateStatus` cố ý không đụng `Order.status`, nên panel Orders đứng ở `PENDING` dù bếp
 * đã xong — và người dùng phải tự chọn trạng thái tay (chọn thẳng READY/COMPLETED ⇒
 * `Error.InvalidStatusTransition`). Ba test dưới đây khoá đúng chuỗi đó ở seam HTTP service.
 */
describe('kitchen item status → order status', () => {
  it('món bắt đầu làm thì đơn sang PREPARING', async () => {
    const state = setup()
    await state.update()
    expect(state.orderStatus()).toBe('PREPARING')
  })

  it('món xong hết thì đơn sang READY (sẵn sàng lên món)', async () => {
    const state = setup()
    await state.update()
    await state.service().updateStatus({
      itemId: 51, body: { status: 'READY' }, user: { userId: 1, roleName: 'ADMIN', roleId: 1, iat: 1, exp: 9999999999 },
    })
    expect(state.orderStatus()).toBe('READY')
  })

  it('đơn đổi trạng thái thì phát một sự kiện cho panel Orders, không phải chỉ cho bếp', async () => {
    const state = setup()
    await state.update()
    expect(
      state.messages.filter((message) => message.event === WS_EVENTS.ORDER_STATUS_UPDATED && message.room === 'branch:2'),
    ).toEqual([
      expect.objectContaining({ payload: expect.objectContaining({ orderId: 41, status: 'PREPARING' }) }),
    ])
  })
})
