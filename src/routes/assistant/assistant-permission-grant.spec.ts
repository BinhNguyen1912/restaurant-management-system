import { grantAssistantPermission, inspectAssistantPermission } from './assistant-permission-grant'

function fakeDb(options: { permissions?: { id: number }[]; roles?: any[]; admin?: boolean } = {}) {
  const permissions = [...(options.permissions ?? [])]
  const roles = options.roles ?? [
    { id: 1, name: 'ADMIN', permissions: [] },
    { id: 2, name: 'STAFF', permissions: [] },
    { id: 3, name: 'KE_TOAN', permissions: [{ id: 55 }] },
  ]
  const lock = jest.fn().mockResolvedValue([])
  const db: any = {
    $executeRaw: lock,
    permission: {
      findMany: jest.fn(async () => permissions),
      create: jest.fn(async () => {
        const row = { id: 55 }
        permissions.push(row)
        return row
      }),
    },
    role: {
      findMany: jest.fn(async ({ where }) =>
        where.name?.in?.[0] === 'ADMIN' && options.admin === false
          ? []
          : roles.filter((role) => where.name.in.includes(role.name)),
      ),
      update: jest.fn(async ({ where, data }) => {
        const role = roles.find((item) => item.id === where.id)
        if (data.permissions.connect) role.permissions = [{ id: data.permissions.connect.id }]
        return role
      }),
    },
  }
  return { db, roles, lock }
}

describe('Targeted assistant permission grant: no role policy reset', () => {
  it('previews without writes (missing DB permission yields null)', async () => {
    const { db } = fakeDb()
    const result = await inspectAssistantPermission(db)
    expect(result.permissionId).toBeNull()
    expect(result.roles.map((role) => role.alreadyGranted)).toEqual([false, false, true])
    expect(db.permission.create).not.toHaveBeenCalled()
    expect(db.role.update).not.toHaveBeenCalled()
  })
  it('creates/reuses one chat permission and only connects missing roles', async () => {
    const { db, roles, lock } = fakeDb()
    const result = await grantAssistantPermission(db)
    expect(lock).toHaveBeenCalled()
    expect(db.permission.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ path: '/assistant/messages', method: 'POST', module: 'ASSISTANT' }),
      select: { id: true },
    })
    expect(db.role.update.mock.calls.map(([args]: any[]) => args.where.id)).toEqual([1, 2])
    expect(db.role.update.mock.calls[0][0].data).toEqual({ permissions: { connect: { id: 55 } } })
    expect(result.changedRoles).toEqual([1, 2])
    expect(roles[2].permissions).toEqual([{ id: 55 }])
    expect(JSON.stringify(db.role.update.mock.calls)).not.toContain('"set"')
  })
  it('reuses an existing permission without creating another', async () => {
    const { db } = fakeDb({ permissions: [{ id: 55 }] })
    const result = await grantAssistantPermission(db)
    expect(db.permission.create).not.toHaveBeenCalled()
    expect(result.permissionId).toBe(55)
  })
  it('refuses duplicate permission rows or missing ADMIN instead of guessing', async () => {
    await expect(inspectAssistantPermission(fakeDb({ permissions: [{ id: 1 }, { id: 2 }] }).db)).rejects.toThrow(
      'Error.AssistantDuplicatePermission',
    )
    await expect(inspectAssistantPermission(fakeDb({ admin: false }).db)).rejects.toThrow(
      'Error.AssistantAdminRoleMissing',
    )
  })
  it('is idempotent on a second run and never grants report permission', async () => {
    const { db } = fakeDb()
    await grantAssistantPermission(db)
    const updates = db.role.update.mock.calls.length
    const second = await grantAssistantPermission(db)
    expect(db.role.update).toHaveBeenCalledTimes(updates)
    expect(second.changedRoles).toEqual([])
    const serialized = JSON.stringify(db.role.update.mock.calls)
    expect(serialized).not.toContain('/reports/revenue')
    expect(serialized).not.toContain('/reports/revenue/by-item')
  })
})
