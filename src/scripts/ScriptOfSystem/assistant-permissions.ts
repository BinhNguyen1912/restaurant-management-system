import { PrismaClient } from '@prisma/client'
import Redis from 'ioredis'
import envConfig from '@/shared/config'
import { CACHE_KEYS } from '@/cache/cache.constant'
import { grantAssistantPermission, inspectAssistantPermission } from '@/routes/assistant/assistant-permission-grant'

/** Preview by default. --apply only CONNECTs the one chat permission to existing internal roles. */
async function main() {
  const args = process.argv.slice(2)
  if (args.some((arg) => arg !== '--apply')) {
    console.error('Usage: npm run assistant:permissions [-- --apply]')
    process.exitCode = 1
    return
  }
  const url = new URL(envConfig.DATABASE_URL)
  url.searchParams.set('connect_timeout', '5')
  url.searchParams.set('pool_timeout', '5')
  const prisma = new PrismaClient({ datasources: { db: { url: url.toString() } } })
  let redis: Redis | undefined
  try {
    if (!args.includes('--apply')) {
      const preview = await inspectAssistantPermission(prisma)
      console.log(JSON.stringify({ mode: 'preview', ...preview, reportPermissionsGranted: 0 }))
      return
    }
    const result = await prisma.$transaction(grantAssistantPermission, { maxWait: 5000, timeout: 15000 })
    // Same raw role keys as the current cache service. Restart in-memory caches as well.
    // Clear every selected role on rerun, even when the permission was already connected.
    let redisCacheCleared = false
    try {
      redis = new Redis(envConfig.REDIS_URL, {
        lazyConnect: true,
        maxRetriesPerRequest: 1,
        connectTimeout: 3000,
        commandTimeout: 3000,
        retryStrategy: () => null,
        enableOfflineQueue: false,
      })
      redis.on('error', () => {})
      await redis.connect()
      const keys = result.roles.map((role) => CACHE_KEYS.ROLE(role.id))
      if (keys.length) await redis.del(...keys)
      redisCacheCleared = true
    } catch {
      /* DB grant remains committed; report partial cache cleanup explicitly */
    }
    console.log(JSON.stringify({ mode: 'applied', ...result, reportPermissionsGranted: 0, redisCacheCleared }))
    console.log('Restart all backend instances to discard in-process role caches. No other role policy was reset.')
    if (!redisCacheCleared) {
      console.error(
        'Permission committed, cache cleanup incomplete. Clear role caches via approved admin procedure or rerun after Redis recovers; stale entries can deny access for up to 1 hour.',
      )
      process.exitCode = 2
    }
  } catch (error) {
    const code =
      error instanceof Error && /^Error\.Assistant[A-Za-z]+$/.test(error.message)
        ? error.message
        : 'Error.AssistantPermissionSetupFailed'
    console.error(code) // Never print connection strings, credentials or raw Prisma errors.
    process.exitCode = 1
  } finally {
    redis?.disconnect()
    await prisma.$disconnect()
  }
}

if (require.main === module) void main()
