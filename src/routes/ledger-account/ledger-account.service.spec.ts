import { BadRequestException, NotFoundException } from '@nestjs/common'
import { LedgerAccountService } from '@/routes/ledger-account/ledger-account.service'

/**
 * §M2 #6 — bất biến danh mục tài khoản.
 *
 * Loại tài khoản (`type`) quyết định chiều số dư tự nhiên và cách lên báo cáo của MỌI dòng đã ghi.
 * Đổi loại một tài khoản đã có bút toán là viết lại sổ bằng một câu UPDATE — đúng thứ Luật Kế toán
 * 88/2015 Điều 41 cấm — trong khi UPDATE đó không để lại dấu vết nào.
 *
 * Test bằng repo giả: kiểm LUẬT, không cần DB.
 */

const account = {
  id: 5,
  code: 'EXPENSE_OTHER',
  name: 'Chi phí khác',
  type: 'EXPENSE' as const,
  isCash: false,
  isSystem: false,
  isActive: true,
  currency: 'VND',
  createdAt: new Date('2026-11-01T00:00:00Z'),
  updatedAt: new Date('2026-11-01T00:00:00Z'),
}

const makeService = (options: { lines?: number; system?: boolean } = {}) => {
  const existing = { ...account, isSystem: options.system ?? false }
  const repo = {
    findById: jest.fn(async () => existing),
    findByCode: jest.fn(async () => null),
    create: jest.fn(async (data: { code: string; name: string; type: string }) => ({ ...existing, ...data })),
    update: jest.fn(async (_id: number, data: Record<string, unknown>) => ({
      ...existing,
      ...Object.fromEntries(Object.entries(data).filter(([, value]) => value !== undefined)),
    })),
    delete: jest.fn(async () => existing),
    countLines: jest.fn(async () => options.lines ?? 0),
  }
  const auditLog = { recordSafe: jest.fn(async () => null) }
  return { service: new LedgerAccountService(repo as any, auditLog as any), repo, auditLog }
}

const actor = { userId: 7, roleName: 'ADMIN' }

describe('LedgerAccountService — bất biến danh mục (§M2 #6)', () => {
  it('đổi type của tài khoản ĐÃ CÓ bút toán -> 400, không ghi gì', async () => {
    const { service, repo, auditLog } = makeService({ lines: 3 })

    await expect(service.update(5, { type: 'REVENUE' }, actor)).rejects.toBeInstanceOf(BadRequestException)

    expect(repo.update).not.toHaveBeenCalled()
    expect(auditLog.recordSafe).not.toHaveBeenCalled()
  })

  it('đổi type khi CHƯA có bút toán -> được, nhật ký ghi đúng trường đổi', async () => {
    const { service, auditLog } = makeService({ lines: 0 })

    await service.update(5, { type: 'REVENUE' }, actor)

    expect(auditLog.recordSafe).toHaveBeenCalledWith(
      expect.objectContaining({
        actorId: 7,
        action: 'LEDGER_ACCOUNT_UPDATED',
        entityType: 'LEDGER_ACCOUNT',
        entityId: 5,
        before: { type: 'EXPENSE' },
        after: { type: 'REVENUE' },
      }),
    )
  })

  it('đổi tên tài khoản đã có bút toán -> được, không cần đếm lại', async () => {
    const { service, repo, auditLog } = makeService({ lines: 99 })

    await service.update(5, { name: 'Chi phí khác (sửa tên)' }, actor)

    expect(repo.countLines).not.toHaveBeenCalled()
    expect(auditLog.recordSafe).toHaveBeenCalledWith(
      expect.objectContaining({ before: { name: 'Chi phí khác' }, after: { name: 'Chi phí khác (sửa tên)' } }),
    )
  })

  it('PUT không đổi gì -> không ghi nhật ký rỗng', async () => {
    const { service, auditLog } = makeService({ lines: 0 })

    await service.update(5, {}, actor)

    expect(auditLog.recordSafe).not.toHaveBeenCalled()
  })

  it('tài khoản hệ thống: vẫn chặn đổi type và tắt', async () => {
    const { service } = makeService({ system: true })

    await expect(service.update(5, { type: 'REVENUE' }, actor)).rejects.toThrow(/tài khoản hệ thống/)
    await expect(service.update(5, { isActive: false }, actor)).rejects.toThrow(/không tắt được/)
  })

  it('tạo tài khoản -> nhật ký LEDGER_ACCOUNT_CREATED có code/name/type', async () => {
    const { service, auditLog } = makeService()

    await service.create({ code: 'EXPENSE_NEW', name: 'Chi phí mới', type: 'EXPENSE' }, actor)

    expect(auditLog.recordSafe).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'LEDGER_ACCOUNT_CREATED',
        after: { code: 'EXPENSE_NEW', name: 'Chi phí mới', type: 'EXPENSE' },
      }),
    )
  })

  it('xoá tài khoản chưa có bút toán -> nhật ký giữ lại giá trị TRƯỚC khi xoá', async () => {
    const { service, repo, auditLog } = makeService({ lines: 0 })

    await service.delete(5, actor)

    expect(repo.delete).toHaveBeenCalledWith(5)
    expect(auditLog.recordSafe).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'LEDGER_ACCOUNT_DELETED',
        entityId: 5,
        before: { code: 'EXPENSE_OTHER', name: 'Chi phí khác', type: 'EXPENSE' },
      }),
    )
  })

  it('xoá tài khoản đã có bút toán -> 400, không xoá', async () => {
    const { service, repo } = makeService({ lines: 12 })

    await expect(service.delete(5, actor)).rejects.toThrow(/12 dòng bút toán/)
    expect(repo.delete).not.toHaveBeenCalled()
  })

  it('không tìm thấy tài khoản -> 404', async () => {
    const { service, repo } = makeService()
    ;(repo.findById as jest.Mock).mockResolvedValueOnce(null)

    await expect(service.update(999, { name: 'x' }, actor)).rejects.toBeInstanceOf(NotFoundException)
  })
})
