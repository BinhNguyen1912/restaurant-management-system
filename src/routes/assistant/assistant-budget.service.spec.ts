jest.mock('@/shared/config', () => ({ __esModule: true, default: {} }))
import { AssistantBudgetService } from './assistant-budget.service'

describe('Assistant distributed budget', () => {
  it('claims bounded minute/daily/global quota and releases only its own token', async () => {
    const redis = { runLuaScript: jest.fn().mockResolvedValue({ status: 'ok' }) }
    const release = await new AssistantBudgetService(redis as any).claim(7)
    const [script, claim] = redis.runLuaScript.mock.calls[0]
    expect(script).toContain("redis.call('INCR'")
    expect(claim.counters.map((item: any) => item.limit)).toEqual([5, 50, 500])
    expect(claim.lock).toBe('assistant:lock:user:7')
    await release()
    const [releaseScript, released] = redis.runLuaScript.mock.calls[1]
    expect(releaseScript).toContain('== d.token')
    expect(released).toEqual({ lock: claim.lock, token: claim.token })
  })
  it.each(['busy', 'quota'])('rejects %s before upstream', async (status) => {
    const redis = { runLuaScript: jest.fn().mockResolvedValue({ status }) }
    await expect(new AssistantBudgetService(redis as any).claim(7)).rejects.toMatchObject({ status: 429 })
  })
  it('fails closed on Redis outage without exposing raw error', async () => {
    const redis = { runLuaScript: jest.fn().mockRejectedValue(new Error('redis-password')) }
    await expect(new AssistantBudgetService(redis as any).claim(7)).rejects.toThrow('Error.AssistantBudgetUnavailable')
  })
  it('does not leak release failure (lock has bounded expiry)', async () => {
    const redis = {
      runLuaScript: jest.fn().mockResolvedValueOnce({ status: 'ok' }).mockRejectedValueOnce(new Error('secret')),
    }
    const release = await new AssistantBudgetService(redis as any).claim(7)
    await expect(release()).resolves.toBeUndefined()
  })
})
