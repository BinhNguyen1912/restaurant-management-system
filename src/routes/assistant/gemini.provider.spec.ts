import { GeminiProvider, GeminiPlanInput } from './gemini.provider'

const input: GeminiPlanInput = {
  apiKey: 'test-secret-never-log',
  model: 'gemini-2.5-flash',
  message: 'Doanh thu hôm nay?',
  systemInstruction: 'Choose one tool',
  timeoutMs: 1000,
  tools: [{ name: 'get_revenue_summary', description: 'Read', parameters: { type: 'OBJECT', properties: {} } }],
}
const reply = (overrides: Record<string, unknown> = {}) => ({
  candidates: [
    {
      finishReason: 'STOP',
      content: {
        role: 'model',
        parts: [
          {
            functionCall: { name: 'get_revenue_summary', args: { fromDate: '2026-12-06', toDate: '2026-12-06' } },
            thoughtSignature: 'opaque',
          },
        ],
      },
    },
  ],
  usageMetadata: { promptTokenCount: 12, candidatesTokenCount: 5, thoughtsTokenCount: 2 },
  ...overrides,
})

describe('GeminiProvider (mocked HTTP; no credentials loaded)', () => {
  const originalFetch = global.fetch
  let fetchMock: jest.Mock
  beforeEach(() => {
    fetchMock = jest.fn()
    global.fetch = fetchMock
  })
  afterEach(() => {
    global.fetch = originalFetch
    jest.useRealTimers()
  })

  it('forces one allowlisted function and uses key in header only', async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify(reply())))
    const result = await new GeminiProvider().plan(input)
    expect(result.kind).toBe('call')
    expect((result as Extract<typeof result, { kind: 'call' }>).call.name).toBe('get_revenue_summary')
    expect(result.usage).toEqual({ inputTokens: 12, outputTokens: 7 })
    const [url, options] = fetchMock.mock.calls[0]
    expect(url).not.toContain(input.apiKey)
    expect(options.headers['x-goog-api-key']).toBe(input.apiKey)
    expect(options.redirect).toBe('error')
    const body = JSON.parse(options.body)
    expect(body.toolConfig.functionCallingConfig.mode).toBe('ANY')
    expect(body.contents).toEqual([{ role: 'user', parts: [{ text: input.message }] }])
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it.each([401, 403, 500, 429])('sanitizes upstream %s without retry', async (status) => {
    fetchMock.mockResolvedValue(new Response(`secret=${input.apiKey}`, { status }))
    try {
      await new GeminiProvider().plan(input)
      throw new Error('expected rejection')
    } catch (error: any) {
      expect(error.getStatus()).toBe(status === 429 ? 429 : 502)
      expect(JSON.stringify(error.getResponse())).not.toContain(input.apiKey)
    }
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('sanitizes raw network errors', async () => {
    fetchMock.mockRejectedValue(new Error(`headers: ${input.apiKey}`))
    await expect(new GeminiProvider().plan(input)).rejects.toThrow('Error.AssistantProviderUnavailable')
  })

  it('aborts a timed out request', async () => {
    jest.useFakeTimers()
    fetchMock.mockImplementation(
      (_url, options) =>
        new Promise((_resolve, reject) => {
          options.signal.addEventListener('abort', () => reject(new Error('aborted')))
        }),
    )
    const promise = new GeminiProvider().plan(input)
    const assertion = expect(promise).rejects.toThrow('Error.AssistantTimeout')
    await jest.advanceTimersByTimeAsync(1001)
    await assertion
  })

  it.each([
    {},
    { candidates: [{ finishReason: 'SAFETY' }] },
    { candidates: [{ finishReason: 'STOP', content: { role: 'user', parts: [] } }] },
    { candidates: [{ finishReason: 'STOP', content: { role: 'model', parts: [{ text: 'invented revenue' }] } }] },
    {
      candidates: [
        { finishReason: 'STOP', content: { role: 'model', parts: [{ functionCall: { name: 'shell', args: {} } }] } },
      ],
    },
    {
      candidates: [
        {
          finishReason: 'STOP',
          content: { role: 'model', parts: [{ functionCall: { name: 'get_revenue_summary', args: [] } }] },
        },
      ],
    },
  ])('rejects unsafe/malformed output %#', async (payload) => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify(payload)))
    await expect(new GeminiProvider().plan(input)).rejects.toThrow('Error.AssistantInvalidProviderResponse')
  })

  it('rejects multiple tool calls', async () => {
    const payload = reply() as any
    payload.candidates[0].content.parts.push(payload.candidates[0].content.parts[0])
    fetchMock.mockResolvedValue(new Response(JSON.stringify(payload)))
    await expect(new GeminiProvider().plan(input)).rejects.toThrow('Error.AssistantInvalidProviderResponse')
  })

  it('bounds response bytes', async () => {
    fetchMock.mockResolvedValue(new Response('x'.repeat(65537)))
    await expect(new GeminiProvider().plan(input)).rejects.toThrow('Error.AssistantInvalidProviderResponse')
  })

  it('rejects model path injection before network', async () => {
    await expect(new GeminiProvider().plan({ ...input, model: '../other?key=secret' })).rejects.toThrow(
      'Error.AssistantModelConfiguration',
    )
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
