jest.mock('@/shared/config', () => ({ __esModule: true, default: {} }))
import { AssistantPolicyService } from './assistant-policy.service'

const actor = { userId: 7, roleId: 2, roleName: 'STAFF', iat: 0, exp: 9999999999 }
const chatPermission = { method: 'POST', path: '/assistant/messages' }
function setup(permissions = [chatPermission], options: Record<string, unknown> = {}) {
  const user = {
    id: 7,
    roleId: 2,
    branchId: 1,
    status: 'ACTIVE',
    deletedAt: null,
    role: { name: 'STAFF', isActive: true, deletedAt: null, permissions },
    ...options,
  }
  const prisma = {
    user: { findUnique: jest.fn().mockResolvedValue(user) },
    branch: { findFirst: jest.fn().mockResolvedValue({ name: 'Branch A' }) },
  }
  return { service: new AssistantPolicyService(prisma as any), prisma, user }
}

describe('Assistant policy: HTTP chat permission does not grant data tools', () => {
  it('never queries User for guest/customer namespaces', async () => {
    const { service, prisma } = setup()
    for (const roleName of ['GUEST', 'USER']) {
      await expect(service.authorize({ ...actor, roleName })).rejects.toThrow('Error.PermissionDenied')
    }
    expect(prisma.user.findUnique).not.toHaveBeenCalled()
  })
  it('denies chat without its explicit permission', async () => {
    await expect(setup([]).service.authorize(actor)).rejects.toThrow('Error.PermissionDenied')
  })
  it('only offers help/clarify to staff without report permissions', async () => {
    const { service } = setup()
    expect((await service.authorize(actor)).allowed).toEqual(['search_help_docs', 'clarify'])
    await expect(service.assertTool(actor, undefined, 'get_revenue_summary')).rejects.toThrow('Error.PermissionDenied')
  })
  it('checks exact method and path', async () => {
    const { service } = setup([chatPermission, { method: 'POST', path: '/reports/revenue' }])
    expect((await service.authorize(actor)).allowed).not.toContain('get_revenue_summary')
  })
  it('grants only the explicitly authorized report', async () => {
    const { service } = setup([chatPermission, { method: 'GET', path: '/reports/revenue' }])
    const context = await service.authorize(actor)
    expect(context.allowed).toContain('get_revenue_summary')
    expect(context.allowed).not.toContain('get_revenue_by_item')
    expect(context.branchId).toBe(1)
  })
  it('denies branch override for non-admin and missing assignment', async () => {
    await expect(setup().service.authorize(actor, 2)).rejects.toThrow('Error.PermissionDenied')
    await expect(setup([chatPermission], { branchId: null }).service.authorize(actor)).rejects.toThrow(
      'Error.BranchNotAssigned',
    )
  })
  it.each([
    { status: 'BLOCKED' },
    { deletedAt: new Date() },
    { roleId: 99 },
    { role: { name: 'ADMIN', isActive: true, deletedAt: null, permissions: [chatPermission] } },
    { role: { name: 'STAFF', isActive: false, deletedAt: null, permissions: [chatPermission] } },
  ])('rejects disabled accounts/roles and stale identity %#', async (options) => {
    await expect(setup([chatPermission], options).service.authorize(actor)).rejects.toThrow('Error.PermissionDenied')
  })
  it('allows ADMIN global scope only with explicit chat permission', async () => {
    const { service, prisma } = setup([chatPermission], {
      role: { name: 'ADMIN', isActive: true, deletedAt: null, permissions: [chatPermission] },
    })
    expect((await service.authorize({ ...actor, roleName: 'ADMIN' })).branchId).toBeUndefined()
    expect(prisma.branch.findFirst).not.toHaveBeenCalled()
    expect((await service.authorize({ ...actor, roleName: 'ADMIN' }, 3)).branchId).toBe(3)
    prisma.branch.findFirst.mockResolvedValue(null)
    await expect(service.authorize({ ...actor, roleName: 'ADMIN' }, 404)).rejects.toThrow('Error.BranchNotConfigured')
  })
  it('rechecks permissions at execution time', async () => {
    const { service, user } = setup([chatPermission, { method: 'GET', path: '/reports/revenue' }])
    await service.authorize(actor)
    user.role.permissions = [chatPermission]
    await expect(service.assertTool(actor, undefined, 'get_revenue_summary')).rejects.toThrow('Error.PermissionDenied')
  })
})
