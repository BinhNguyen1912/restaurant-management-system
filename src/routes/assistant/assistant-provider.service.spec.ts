import { AssistantProviderService } from './assistant-provider.service'
import { AssistantPlanInput } from './assistant-provider'

const input: AssistantPlanInput = {
  apiKey: 'test-secret',
  model: 'test-model',
  message: 'hello',
  systemInstruction: 'choose tool',
  timeoutMs: 1000,
  tools: [{ name: 'clarify', description: 'clarify', parameters: { type: 'OBJECT' } }],
}
describe('Assistant provider dispatch: explicit selection, never automatic fallback', () => {
  it.each(['mistral', 'gemini'] as const)('only calls %s', async (provider) => {
    const result = { call: { name: 'clarify', args: {} }, usage: { inputTokens: 0, outputTokens: 0 } }
    const gemini = { plan: jest.fn().mockResolvedValue(result) }
    const mistral = { plan: jest.fn().mockResolvedValue(result) }
    const router = new AssistantProviderService(gemini as any, mistral as any)
    expect(await router.plan({ ...input, provider })).toEqual(result)
    expect((provider === 'mistral' ? mistral : gemini).plan).toHaveBeenCalledTimes(1)
    expect((provider === 'mistral' ? gemini : mistral).plan).not.toHaveBeenCalled()
  })
  it('does not switch provider after exhausted Mistral budget', async () => {
    const gemini = { plan: jest.fn() }
    const mistral = { plan: jest.fn().mockRejectedValue(new Error('Error.AssistantBudgetExhausted')) }
    const router = new AssistantProviderService(gemini as any, mistral as any)
    await expect(router.plan({ ...input, provider: 'mistral' })).rejects.toThrow('Error.AssistantBudgetExhausted')
    expect(gemini.plan).not.toHaveBeenCalled()
    expect(mistral.plan).toHaveBeenCalledTimes(1)
  })
  it('rejects unknown provider without invoking either vendor', () => {
    const gemini = { plan: jest.fn() }
    const mistral = { plan: jest.fn() }
    const router = new AssistantProviderService(gemini as any, mistral as any)
    expect(() => router.plan({ ...input, provider: 'unknown' as any })).toThrow('Error.AssistantModelConfiguration')
    expect(gemini.plan).not.toHaveBeenCalled()
    expect(mistral.plan).not.toHaveBeenCalled()
  })
})
