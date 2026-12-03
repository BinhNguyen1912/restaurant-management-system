import { CustomerRepo } from '@/routes/customer/customer.repo'
import { CustomerService } from '@/routes/customer/customer.service'

/**
 * Danh sách khách phải cắt theo chi nhánh của TÀI KHOẢN đang đăng nhập.
 *
 * Trước đây `CustomerRepo.buildWhere` không nhận `branchId`, nên `GET /customers` trả hồ sơ của mọi
 * chi nhánh; chỉ phần *số liệu* (chi tiêu, số lượt đặt) mới bị cắt. Hệ quả: nhân viên chi nhánh A
 * thấy tên và số điện thoại khách của chi nhánh B — rò dữ liệu cá nhân, không phải chỉ sai số.
 */
describe('danh sách khách cắt theo chi nhánh', () => {
  /** Chạy `repo.list` thật và giữ lại `where` mà Prisma sẽ nhận. */
  async function whereFor(branchId: number | undefined, search?: string) {
    let where: Record<string, unknown> | undefined
    const prisma: any = {
      customer: {
        findMany: async (args: any) => {
          where = args.where
          return []
        },
        count: async () => 0,
      },
    }
    const repo = new CustomerRepo(prisma)
    await repo.list({ page: 1, limit: 20, sort: 'newest', search } as any, branchId)
    return where as any
  }

  it('có branchId thì lọc theo đơn hoặc đặt bàn thuộc chi nhánh đó', async () => {
    const where = await whereFor(2)
    const serialized = JSON.stringify(where)
    expect(serialized).toContain('"branchId":2')
    // Khách chưa từng đơn/đặt bàn vẫn phải hiện: điều kiện nằm ở `some`, không phải `every`.
    expect(serialized).toContain('"some"')
  })

  it('không có branchId (ADMIN xem tất cả) thì không lọc theo chi nhánh', async () => {
    const where = await whereFor(undefined)
    expect(JSON.stringify(where)).not.toContain('branchId')
  })

  it('ô tìm kiếm và điều kiện chi nhánh cùng tồn tại, không đè nhau', async () => {
    const where = await whereFor(2, '0901')
    expect(where.OR).toBeDefined()
    expect(JSON.stringify(where.AND)).toContain('"branchId":2')
  })

  it('nhân viên bị ép về chi nhánh của mình, bỏ qua branchId client gửi', async () => {
    let seen: number | undefined
    const repo = {
      list: async (_query: unknown, branchId?: number) => {
        seen = branchId
        return [[], 0]
      },
      stats: async () => ({ orders: [], reservationCounts: new Map() }),
      earnedPoints: async () => [],
      spentPoints: async () => [],
    } as any
    const prisma: any = { user: { findUnique: async () => ({ branchId: 2 }) } }
    const service = new CustomerService(repo, prisma, {} as any)
    await service.list(
      { page: 1, limit: 20, sort: 'newest', branchId: 9 } as any,
      { userId: 11, roleName: 'STAFF', roleId: 1, iat: 1, exp: 9_999_999_999 } as any,
    )
    expect(seen).toBe(2)
  })

  it('ADMIN không chọn chi nhánh thì repo nhận undefined (toàn hệ thống)', async () => {
    let seen: number | undefined = 0
    const repo = {
      list: async (_query: unknown, branchId?: number) => {
        seen = branchId
        return [[], 0]
      },
      stats: async () => ({ orders: [], reservationCounts: new Map() }),
      earnedPoints: async () => [],
      spentPoints: async () => [],
    } as any
    const service = new CustomerService(repo, {} as any, {} as any)
    await service.list(
      { page: 1, limit: 20, sort: 'newest' } as any,
      { userId: 1, roleName: 'ADMIN', roleId: 1, iat: 1, exp: 9_999_999_999 } as any,
    )
    expect(seen).toBeUndefined()
  })
})
