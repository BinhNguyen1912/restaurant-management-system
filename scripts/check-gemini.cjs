// Run from the backend root: node scripts/check-gemini.cjs
// One tiny generation request with synthetic text only. Never prints a key or raw provider body.
// NOTE: the Gemini project used in this repo is "Restricted / Free tier unavailable"; expect 403
// until the project is verified or moved to a paid tier. See docs/assistant-gemini.md.
require('dotenv').config({ quiet: true })

async function main() {
  const key = process.env.GEMINI_API_KEY
  const model = process.env.GEMINI_MODEL || 'gemini-2.5-flash'
  if (!key || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,100}$/.test(model)) {
    console.log('Missing GEMINI_API_KEY or invalid GEMINI_MODEL. Values are hidden.')
    process.exitCode = 1
    return
  }
  try {
    const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: 'POST',
      redirect: 'error',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      signal: AbortSignal.timeout(15000),
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: 'Reply OK.' }] }],
        generationConfig: { maxOutputTokens: 64 },
      }),
    })
    // Do not read response text for errors: upstream messages may contain project identifiers.
    await response.body?.cancel()
    const guidance = {
      200: 'Generation endpoint accessible. This does not guarantee quota for every model or function calling.',
      400: 'Check model, project eligibility, region and API configuration in AI Studio.',
      401: 'Credential rejected. Rotate/configure the key locally; never paste it into chat.',
      403: 'Project/key has no generation access. Check AI Studio project Status, Free tier eligibility, verification, API restrictions and billing notices. Do not enable paid billing unintentionally.',
      404: 'Model unavailable. Check the model ID available to your project.',
      429: 'Rate limit/quota exhausted. Check AI Studio usage; no retries were made.',
    }
    console.log(
      JSON.stringify(
        {
          model,
          httpStatus: response.status,
          guidance: guidance[response.status] || 'Provider unavailable. Check AI Studio; raw details suppressed.',
          businessDataSent: false,
        },
        null,
        2,
      ),
    )
    if (!response.ok) process.exitCode = 1
  } catch {
    console.log('Network/timeout failure. Credential and provider details suppressed.')
    process.exitCode = 1
  }
}
main()
