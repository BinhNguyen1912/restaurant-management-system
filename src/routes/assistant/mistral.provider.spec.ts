import { MistralProvider } from './mistral.provider'
import { AssistantPlanInput } from './assistant-provider'

const input: AssistantPlanInput = {
  apiKey: 'test-mistral-secret',
  model: 'mistral-small-latest',
  message: 'Doanh thu hôm nay?',
  systemInstruction: 'Choose one authorized tool',
  timeoutMs: 1000,
  tools: [
    {
      name: 'get_revenue_summary',
      description: 'Read',
      parameters: {
        type: 'OBJECT',
        properties: { fromDate: { type: 'STRING' }, values: { type: 'ARRAY', items: { type: 'INTEGER' } } },
        required: ['fromDate'],
      },
    },
  ],
}
function reply(rawArgs: unknown = JSON.stringify({ fromDate: '2026-12-06', toDate: '2026-12-06' })) {
  return {
    choices: [
      {
        finish_reason: 'tool_calls',
        message: {
          role: 'assistant',
          tool_calls: [{ type: 'function', function: { name: 'get_revenue_summary', arguments: rawArgs } }],
        },
      },
    ],
    usage: { prompt_tokens: 12, completion_tokens: 5 },
  }
}

describe('MistralProvider (mocked HTTP; never loads a real key)', () => {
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

  it('uses fixed HTTPS endpoint, Bearer header, JSON Schema, one non-parallel tool call', async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify(reply())))
    const result = await new MistralProvider().plan(input)
    expect((result as any).call).toEqual({
      name: 'get_revenue_summary',
      args: { fromDate: '2026-12-06', toDate: '2026-12-06' },
    })
    expect(result.usage).toEqual({ inputTokens: 12, outputTokens: 5 })
    const [url, options] = fetchMock.mock.calls[0]
    expect(url).toBe('https://api.mistral.ai/v1/chat/completions')
    expect(url).not.toContain(input.apiKey)
    expect(options.headers.Authorization).toBe(`Bearer ${input.apiKey}`)
    expect(options.redirect).toBe('error')
    const body = JSON.parse(options.body)
    expect(body.tool_choice).toBe('any')
    expect(body.parallel_tool_calls).toBe(false)
    expect(body.stream).toBe(false)
    expect(body.max_tokens).toBe(1024)
    expect(body.tools[0].function.parameters).toEqual({
      type: 'object',
      properties: {
        fromDate: { type: 'string' },
        values: { type: 'array', items: { type: 'integer' } },
      },
      required: ['fromDate'],
    })
    expect(input.tools[0].parameters.type).toBe('OBJECT') // mapping must not mutate shared Gemini definitions
    expect(body.messages).toEqual([
      { role: 'system', content: input.systemInstruction },
      { role: 'user', content: input.message },
    ])
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('accepts an object argument map, as documented by Mistral', async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify(reply({ fromDate: '2026-12-06' }))))
    expect(((await new MistralProvider().plan(input)) as any).call.args).toEqual({ fromDate: '2026-12-06' })
  })

  it.each([401, 403, 402, 429, 500])('sanitizes upstream %s; no retry or fallback', async (status) => {
    fetchMock.mockResolvedValue(new Response(`secret=${input.apiKey}`, { status }))
    try {
      await new MistralProvider().plan(input)
      throw new Error('expected rejection')
    } catch (error: any) {
      expect(error.getStatus()).toBe(status === 429 ? 429 : status === 402 ? 503 : 502)
      expect(JSON.stringify(error.getResponse())).not.toContain(input.apiKey)
      if (status === 402) expect(error.message).toBe('Error.AssistantBudgetExhausted')
    }
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('does not expose raw network errors', async () => {
    fetchMock.mockRejectedValue(new Error(`Authorization: Bearer ${input.apiKey}`))
    await expect(new MistralProvider().plan(input)).rejects.toThrow('Error.AssistantProviderUnavailable')
  })

  it('aborts a timed-out request without retry', async () => {
    jest.useFakeTimers()
    fetchMock.mockImplementation(
      (_url, options) =>
        new Promise((_resolve, reject) => {
          options.signal.addEventListener('abort', () => reject(new Error('aborted')))
        }),
    )
    const assertion = expect(new MistralProvider().plan(input)).rejects.toThrow('Error.AssistantTimeout')
    await jest.advanceTimersByTimeAsync(1001)
    await assertion
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it.each(['{bad json', 'null', '[]', '42', '"string"', null, ['item']])(
    'rejects malformed/non-object arguments %#',
    async (args) => {
      fetchMock.mockResolvedValue(new Response(JSON.stringify(reply(args))))
      await expect(new MistralProvider().plan(input)).rejects.toThrow('Error.AssistantInvalidProviderResponse')
    },
  )

  it.each([
    {},
    { choices: [] },
    { choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: 'invented data' } }] },
    { choices: [{ finish_reason: 'length' }] },
  ])('rejects absent/refused/truncated/non-tool output %#', async (payload) => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify(payload)))
    await expect(new MistralProvider().plan(input)).rejects.toThrow('Error.AssistantInvalidProviderResponse')
  })

  it.each(['shell', '__proto__', 'constructor'])('rejects unoffered function %s', async (name) => {
    const payload = reply()
    payload.choices[0].message.tool_calls[0].function.name = name
    fetchMock.mockResolvedValue(new Response(JSON.stringify(payload)))
    await expect(new MistralProvider().plan(input)).rejects.toThrow('Error.AssistantInvalidProviderResponse')
  })

  it('rejects multiple calls even if parallel calls were requested by hostile output', async () => {
    const payload = reply()
    payload.choices[0].message.tool_calls.push(payload.choices[0].message.tool_calls[0])
    fetchMock.mockResolvedValue(new Response(JSON.stringify(payload)))
    await expect(new MistralProvider().plan(input)).rejects.toThrow('Error.AssistantInvalidProviderResponse')
  })

  it('bounds response bytes and rejects invalid JSON', async () => {
    fetchMock.mockResolvedValueOnce(new Response('x'.repeat(65537))).mockResolvedValueOnce(new Response('{invalid'))
    await expect(new MistralProvider().plan(input)).rejects.toThrow('Error.AssistantInvalidProviderResponse')
    await expect(new MistralProvider().plan(input)).rejects.toThrow('Error.AssistantInvalidProviderResponse')
  })

  it('validates model ID before sending any key', async () => {
    await expect(new MistralProvider().plan({ ...input, model: 'https://attacker.test' })).rejects.toThrow(
      'Error.AssistantModelConfiguration',
    )
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('Chế độ chat tự do: câu trả lời dài bị cắt vẫn phải trả về', () => {
  const freeInput = { ...input, tools: [] as any[], message: 'công thức nấu bún bò' }

  it('chấp nhận finish_reason=length (bị cắt vì dài) thay vì báo lỗi', async () => {
    // Lỗi người dùng gặp: "công thức nấu bún bò" trả Error.AssistantInvalidProviderResponse.
    const payload = {
      choices: [
        {
          finish_reason: 'length',
          message: { role: 'assistant', content: 'Dưới đây là công thức nấu bún bò Huế…' },
        },
      ],
      usage: { prompt_tokens: 20, completion_tokens: 700 },
    }
    const fetchMock = jest.fn().mockResolvedValue(new Response(JSON.stringify(payload)))
    const original = global.fetch
    global.fetch = fetchMock as any
    try {
      const turn = await new MistralProvider().plan(freeInput as any)
      expect(turn.kind).toBe('text')
      expect((turn as any).text).toContain('bún bò')
    } finally {
      global.fetch = original
    }
    // Không gửi tools/tool_choice ở chế độ này.
    const body = JSON.parse(fetchMock.mock.calls[0][1].body)
    expect(body.tools).toBeUndefined()
    expect(body.tool_choice).toBeUndefined()
    expect(body.max_tokens).toBeGreaterThanOrEqual(1000)
  })

  it('vẫn từ chối finish_reason lạ hoặc nội dung rỗng', async () => {
    const original = global.fetch
    for (const payload of [
      { choices: [{ finish_reason: 'content_filter', message: { role: 'assistant', content: 'x' } }] },
      { choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: '   ' } }] },
    ]) {
      global.fetch = jest.fn().mockResolvedValue(new Response(JSON.stringify(payload))) as any
      await expect(new MistralProvider().plan(freeInput as any)).rejects.toThrow(
        'Error.AssistantInvalidProviderResponse',
      )
    }
    global.fetch = original
  })
})
