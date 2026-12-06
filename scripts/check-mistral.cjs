// Run from backend root: node scripts/check-mistral.cjs
// One synthetic function-calling request; never prints a key, raw error body, or business data.
require('dotenv').config({ quiet: true })

async function main() {
  const key = process.env.MISTRAL_API_KEY
  const model = process.env.MISTRAL_MODEL || 'mistral-small-latest'
  if (!key?.trim() || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,100}$/.test(model)) {
    console.log('Missing MISTRAL_API_KEY or invalid MISTRAL_MODEL. Values hidden.')
    process.exitCode = 1
    return
  }
  try {
    const response = await fetch('https://api.mistral.ai/v1/chat/completions', {
      method: 'POST',
      redirect: 'error',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(15000),
      body: JSON.stringify({
        model,
        max_tokens: 128,
        stream: false,
        tool_choice: 'any',
        parallel_tool_calls: false,
        messages: [
          { role: 'system', content: 'Call search_help_docs exactly once with topic capabilities.' },
          { role: 'user', content: 'Trợ lý này làm được gì?' },
        ],
        tools: [
          {
            type: 'function',
            function: {
              name: 'search_help_docs',
              description: 'Get supported assistant capabilities.',
              parameters: {
                type: 'object',
                properties: { topic: { type: 'string', enum: ['capabilities'] } },
                required: ['topic'],
              },
            },
          },
        ],
      }),
    })
    if (!response.ok) {
      await response.body?.cancel()
      const guidance = {
        401: 'Credential rejected. Rotate/configure key locally; do not paste it into chat.',
        402: 'API budget exhausted. Check Free mode allowance. Do not enable paid billing unintentionally.',
        403: 'API key/project/model has no access. Check Console permissions and model availability.',
        429: 'Rate limit or quota exceeded; no retries were made.',
      }
      console.log(
        JSON.stringify({
          httpStatus: response.status,
          guidance: guidance[response.status] || 'Provider unavailable; details suppressed.',
          businessDataSent: false,
        }),
      )
      process.exitCode = 1
      return
    }
    const payload = await response.json()
    const candidate = payload?.choices?.[0]
    const calls = candidate?.message?.tool_calls
    let args
    try {
      const raw = calls?.[0]?.function?.arguments
      args = typeof raw === 'string' ? JSON.parse(raw) : raw
    } catch {
      /* invalid response fails the check below */
    }
    const ok =
      candidate?.finish_reason === 'tool_calls' &&
      candidate?.message?.role === 'assistant' &&
      calls?.length === 1 &&
      calls[0]?.type === 'function' &&
      calls[0]?.function?.name === 'search_help_docs' &&
      args?.topic === 'capabilities'
    console.log(
      JSON.stringify(
        {
          httpStatus: response.status,
          functionCalling: ok ? 'passed' : 'failed',
          businessDataSent: false,
          billingTier: 'NOT VERIFIED: API success does not establish Free mode; check Mistral Console billing/usage.',
        },
        null,
        2,
      ),
    )
    if (!ok) process.exitCode = 1
  } catch {
    console.log('Network/timeout/invalid response. Credential and provider details suppressed.')
    process.exitCode = 1
  }
}
main()
