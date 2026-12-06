// End-to-end read-only check for POST /assistant/messages.
//
// Run from the backend root after PostgreSQL + Redis + the API are running:
//   node scripts/check-assistant-e2e.cjs
//
// Requires in .env: ASSISTANT_E2E_EMAIL, ASSISTANT_E2E_PASSWORD and (optional)
// ASSISTANT_E2E_BRANCH_ID. Use a test account whose role has GET report access.
//
// It logs in as that account, sends ONE synthetic question, then:
//  - calls the same report endpoint directly and compares the numbers,
//  - optionally checks a second account that must be denied.
// It never prints tokens, passwords, API keys, connection strings or message content
// beyond the assistant's own answer, and it never writes business data.
require('dotenv').config({ quiet: true })

const API = (process.env.ASSISTANT_E2E_API_URL || `http://127.0.0.1:${process.env.PORT || 4000}`).replace(/\/+$/, '')
const email = process.env.ASSISTANT_E2E_EMAIL
const password = process.env.ASSISTANT_E2E_PASSWORD
const branchId = process.env.ASSISTANT_E2E_BRANCH_ID ? Number(process.env.ASSISTANT_E2E_BRANCH_ID) : undefined
const deniedEmail = process.env.ASSISTANT_E2E_DENIED_EMAIL
const deniedPassword = process.env.ASSISTANT_E2E_DENIED_PASSWORD

const result = (name, ok, detail) => console.log(JSON.stringify({ check: name, ok, ...detail }))
let failures = 0
const expect = (name, ok, detail = {}) => {
  if (!ok) failures++
  result(name, ok, detail)
}

async function call(path, { method = 'GET', token, body } = {}) {
  const response = await fetch(`${API}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(30000),
  })
  const text = await response.text()
  let payload = null
  try {
    payload = text ? JSON.parse(text) : null
  } catch {
    payload = null
  }
  return { status: response.status, payload }
}

async function login(mail, pass) {
  const response = await fetch(`${API}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: mail, password: pass }),
    signal: AbortSignal.timeout(15000),
  })
  const payload = await response.json().catch(() => null)
  return { status: response.status, accessToken: payload?.accessToken, payload }
}

async function main() {
  if (!email || !password) {
    console.error('Missing ASSISTANT_E2E_EMAIL / ASSISTANT_E2E_PASSWORD in .env. Credentials hidden.')
    process.exitCode = 1
    return
  }
  const session = await login(email, password)
  if (!session.accessToken) {
    const hint = session.payload?.message
    console.error(
      JSON.stringify({
        check: 'login',
        ok: false,
        status: session.status,
        message: typeof hint === 'string' && /^Error\./.test(hint) ? hint : 'login failed; details suppressed',
        note: 'If this account enforces 2FA, complete enrolment or use a dedicated test account.',
      }),
    )
    process.exitCode = 1
    return
  }
  expect('login', true, { status: session.status })

  const talk = await call('/assistant/messages', {
    method: 'POST',
    token: session.accessToken,
    body: { message: 'Doanh thu thuần hôm nay so với hôm qua?', ...(branchId ? { branchId } : {}) },
  })
  if (talk.status !== 201 || !talk.payload?.answer) {
    expect('assistant_messages', false, {
      status: talk.status,
      message: typeof talk.payload?.message === 'string' ? talk.payload.message : 'no assistant answer',
      note: '403 = missing POST /assistant/messages permission or report permission; 503 = assistant disabled/budget unapproved.',
    })
    process.exitCode = 1
    return
  }
  expect('assistant_messages', true, {
    status: talk.status,
    tool: talk.payload.tool,
    provider: talk.payload.provider,
    model: talk.payload.model,
    budgetSource: talk.payload.budgetSource,
    scope: talk.payload.scope,
    tokens: talk.payload.usage,
    businessDataSentToModel: talk.payload.privacy?.businessDataSentToModel,
  })
  expect('tool_is_revenue_summary', talk.payload.tool === 'get_revenue_summary', { tool: talk.payload.tool })

  // Cross-check against the report endpoint the tool is supposed to wrap.
  const { fromDate, toDate } = talk.payload.data ?? {}
  const branchQuery = branchId ? `&branchId=${branchId}` : ''
  const direct = await call(`/reports/revenue?fromDate=${fromDate}&toDate=${toDate}${branchQuery}`, {
    token: session.accessToken,
  })
  const expectedNet = direct.payload?.rows?.length
    ? direct.payload.rows.reduce((sum, row) => sum + Number(row.net ?? 0), 0)
    : null
  const assistantNet = Number(talk.payload.data?.net ?? NaN)
  expect('matches_revenue_report', expectedNet !== null && Math.abs(expectedNet - assistantNet) < 0.5, {
    reportRows: direct.payload?.rows?.length ?? 0,
    reportNet: expectedNet,
    assistantNet,
  })
  expect(
    'no_report_data_in_answer_leak_check',
    !/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i.test(talk.payload.answer),
    {},
  )

  if (deniedEmail && deniedPassword) {
    const denied = await login(deniedEmail, deniedPassword)
    const deniedCall = denied.accessToken
      ? await call('/assistant/messages', {
          method: 'POST',
          token: denied.accessToken,
          body: { message: 'Doanh thu thuần hôm nay?' },
        })
      : { status: null }
    expect('denied_account_blocked', [401, 403, 503].includes(deniedCall.status), {
      status: deniedCall.status,
      note: '403 = expected without chat/report permission; 503 = assistant disabled for this environment.',
    })
  }

  console.log(JSON.stringify({ summary: { failures }, writes: 0 }))
  if (failures > 0) process.exitCode = 1
}

main().catch((error) => {
  console.error(
    JSON.stringify({
      check: 'unexpected',
      ok: false,
      kind: error?.name === 'TimeoutError' ? 'timeout' : 'failure',
      details: 'suppressed',
    }),
  )
  process.exitCode = 1
})
