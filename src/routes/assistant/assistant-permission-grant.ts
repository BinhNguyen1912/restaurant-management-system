import type { Prisma } from '@prisma/client'

const TARGET_ROLES = ['ADMIN', 'STAFF', 'KE_TOAN']
const path = '/assistant/messages'
type Reader = Pick<Prisma.TransactionClient, 'role' | 'permission'>

/** Targeted preview. Does not reset role policies or touch financial permissions. */
export async function inspectAssistantPermission(client: Reader) {
  const permissions = await client.permission.findMany({
    where: { path, method: 'POST', deletedAt: null },
    select: { id: true },
  })
  if (permissions.length > 1) throw new Error('Error.AssistantDuplicatePermission')
  const roles = await client.role.findMany({
    where: { name: { in: TARGET_ROLES }, deletedAt: null, isActive: true },
    select: {
      id: true,
      name: true,
      permissions: {
        where: { path, method: 'POST', deletedAt: null },
        select: { id: true },
      },
    },
  })
  if (!roles.some((role) => role.name === 'ADMIN')) throw new Error('Error.AssistantAdminRoleMissing')
  return {
    permissionId: permissions[0]?.id ?? null,
    roles: roles.map((role) => ({
      id: role.id,
      name: role.name,
      alreadyGranted: role.permissions.length > 0,
    })),
  }
}

/** Caller owns the transaction. Lock serializes this script; never uses permissions.set. */
export async function grantAssistantPermission(tx: Prisma.TransactionClient) {
  // pg_advisory_xact_lock returns void; $executeRaw avoids deserializing that pseudo-type.
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(196801, 223)`
  const preview = await inspectAssistantPermission(tx)
  const permissionId =
    preview.permissionId ??
    (
      await tx.permission.create({
        data: {
          path,
          method: 'POST',
          name: 'POST/assistant/messages',
          module: 'ASSISTANT',
          description: 'Trợ lý nội bộ; từng công cụ vẫn kiểm quyền nghiệp vụ riêng',
        },
        select: { id: true },
      })
    ).id
  const changedRoles: number[] = []
  for (const role of preview.roles) {
    if (role.alreadyGranted) continue
    await tx.role.update({ where: { id: role.id }, data: { permissions: { connect: { id: permissionId } } } })
    changedRoles.push(role.id)
  }
  return { permissionId, roles: preview.roles, changedRoles }
}
