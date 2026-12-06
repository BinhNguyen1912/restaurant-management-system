import { HttpException, Injectable, ServiceUnavailableException } from '@nestjs/common'
import { randomUUID } from 'crypto'
import { RedisService } from '@/shared/service/redis.service'

// One atomic operation across replicas: reject before consuming counters, then lock + count.
const CLAIM = `
local d = cjson.decode(ARGV[1])
if redis.call('EXISTS', d.lock) == 1 then return cjson.encode({status='busy'}) end
for _, item in ipairs(d.counters) do
  if tonumber(redis.call('GET', item.key) or '0') >= item.limit then
    return cjson.encode({status='quota'})
  end
end
redis.call('SET', d.lock, d.token, 'EX', 60)
for _, item in ipairs(d.counters) do
  local n = redis.call('INCR', item.key)
  if n == 1 then redis.call('EXPIRE', item.key, item.ttl) end
end
return cjson.encode({status='ok'})
`
const RELEASE = `
local d = cjson.decode(ARGV[1])
if redis.call('GET', d.lock) == d.token then redis.call('DEL', d.lock) end
return cjson.encode({status='ok'})
`

@Injectable()
export class AssistantBudgetService {
  constructor(private readonly redis: RedisService) {}

  async claim(userId: number): Promise<() => Promise<void>> {
    const now = Date.now()
    const day = new Date(now).toISOString().slice(0, 10) // quota UTC day, not business reporting day
    const lock = `assistant:lock:user:${userId}`
    const token = randomUUID()
    let result: { status: string }
    try {
      result = await this.redis.runLuaScript(CLAIM, {
        lock,
        token,
        counters: [
          { key: `assistant:minute:${userId}:${Math.floor(now / 60000)}`, limit: 5, ttl: 120 },
          { key: `assistant:day:user:${userId}:${day}`, limit: 50, ttl: 172800 },
          { key: `assistant:day:global:${day}`, limit: 500, ttl: 172800 },
        ],
      })
    } catch {
      throw new ServiceUnavailableException('Error.AssistantBudgetUnavailable')
    }
    if (result.status !== 'ok')
      throw new HttpException(
        result.status === 'busy' ? 'Error.AssistantRequestInProgress' : 'Error.AssistantQuotaExceeded',
        429,
      )
    return async () => {
      try {
        await this.redis.runLuaScript(RELEASE, { lock, token })
      } catch {
        /* lock expires; never leak Redis details */
      }
    }
  }
}
