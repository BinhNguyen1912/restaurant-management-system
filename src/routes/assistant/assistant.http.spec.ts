jest.mock('@/shared/config', () => ({
  __esModule: true,
  default: {
    GEMINI_API_KEY: 'test-secret',
    GEMINI_MODEL: 'gemini-2.5-flash',
    ASSISTANT_ENABLED: 'on',
    ASSISTANT_PROVIDER: 'mistral',
    MISTRAL_API_KEY: 'test-mistral-secret',
    MISTRAL_MODEL: 'mistral-small-latest',
    MISTRAL_BUDGET_SOURCE: 'vibe',
  },
}))
import { Test } from '@nestjs/testing'
import { INestApplication } from '@nestjs/common'
import { ZodValidationPipe } from 'nestjs-zod'
import request from 'supertest'
import { AssistantController } from './assistant.controller'
import { AssistantService } from './assistant.service'
import { AssistantPolicyService } from './assistant-policy.service'
import { AssistantProviderService } from './assistant-provider.service'
import { AssistantCashRepo } from './assistant-cash.repo'
import { AssistantBudgetService } from './assistant-budget.service'
import { ReportsService } from '@/routes/reports/reports.service'
import { PrismaService } from '@/shared/service/prisma.service'
import { AuthenticationGuard } from '@/shared/guard/authentication.guard'
import { AccessTokenGuard } from '@/shared/guard/access-token.guard'
import { TwoFactorEnrolmentGuard } from '@/shared/guard/two-factor-enrolment.guard'
import { PaymentApiKeyGuard } from '@/shared/guard/payment-api-key.guard'
import { TokenService } from '@/shared/service/token.service'
import { CacheService } from '@/cache/services/cache.service'

// Real HTTP controller + validation + default Bearer guard + enrolment guard + policy.
// DB, Gemini, Redis and cryptographic token verification are isolated fakes.
describe('Assistant HTTP authorization integration (no external services)', () => {
  let app: INestApplication
  let provider: { plan: jest.Mock }
  let reports: { overview: jest.Mock; revenueByItem: jest.Mock }
  let userLookup: jest.Mock
  let roles: Record<number, any>
  const tokens: Record<string, any> = {
    staff: { userId: 7, roleId: 2, roleName: 'STAFF' },
    guest: { userId: 7, roleId: 3, roleName: 'GUEST' },
    accountant: { userId: 8, roleId: 4, roleName: 'KE_TOAN' },
    enrolment: { userId: 8, roleId: 4, roleName: 'KE_TOAN', enrolmentRequired: true },
  }
  beforeAll(async () => {
    provider = { plan: jest.fn() }
    reports = { overview: jest.fn(), revenueByItem: jest.fn() }
    userLookup = jest.fn()
    const prisma = {
      role: { findFirstOrThrow: jest.fn(async ({ where }) => roles[where.id]) },
      user: {
        findFirst: jest.fn(async ({ where }) => ({ id: where.id })),
        findUnique: userLookup,
      },
      branch: { findFirst: jest.fn(async () => ({ name: 'Branch A' })) },
    }
    const module = await Test.createTestingModule({
      controllers: [AssistantController],
      providers: [
        AssistantService,
        AssistantPolicyService,
        AuthenticationGuard,
        AccessTokenGuard,
        TwoFactorEnrolmentGuard,
        { provide: PrismaService, useValue: prisma },
        { provide: AssistantProviderService, useValue: provider },
        { provide: ReportsService, useValue: reports },
        {
          provide: AssistantCashRepo,
          useValue: {
            cashMovements: jest.fn(async () => ({
              totals: { cashIn: 0, cashOut: 0, net: 0, count: 0 },
              byReason: [],
              byStaff: [],
              movements: [],
            })),
            ledgerExpenses: jest.fn(async () => ({ total: 0, lines: 0, byAccount: [] })),
            activeBranchName: jest.fn(async () => 'Branch A'),
          },
        },
        { provide: AssistantBudgetService, useValue: { claim: jest.fn(async () => async () => {}) } },
        { provide: TokenService, useValue: { VerifyAccessToken: jest.fn(async (token) => tokens[token] ?? null) } },
        { provide: PaymentApiKeyGuard, useValue: { canActivate: jest.fn(() => false) } },
        { provide: CacheService, useValue: { get: jest.fn(async () => null), set: jest.fn(async () => {}) } },
      ],
    }).compile()
    app = module.createNestApplication()
    app.useGlobalPipes(new ZodValidationPipe())
    app.useGlobalGuards(module.get(AuthenticationGuard), module.get(TwoFactorEnrolmentGuard))
    await app.init()
  })
  afterAll(async () => {
    await app?.close()
  })
  beforeEach(() => {
    jest.clearAllMocks()
    const chat = { method: 'POST', path: '/assistant/messages' }
    roles = {
      2: { id: 2, name: 'STAFF', isActive: true, deletedAt: null, permissions: [chat] },
      // Even a misconfigured guest chat permission must not cross the namespace boundary.
      3: { id: 3, name: 'GUEST', isActive: true, deletedAt: null, permissions: [chat] },
      4: {
        id: 4,
        name: 'KE_TOAN',
        isActive: true,
        deletedAt: null,
        permissions: [chat, { method: 'GET', path: '/reports/revenue' }],
      },
    }
    userLookup.mockImplementation(async ({ where }) => {
      const role = where.id === 8 ? roles[4] : roles[2]
      return { id: where.id, roleId: role.id, branchId: 1, status: 'ACTIVE', deletedAt: null, role }
    })
    provider.plan.mockResolvedValue({
      call: { name: 'get_revenue_summary', args: { fromDate: '2026-12-06', toDate: '2026-12-06' } },
      usage: { inputTokens: 1, outputTokens: 1 },
    })
    reports.overview.mockResolvedValue({
      data: {
        fromDate: '2026-12-06',
        toDate: '2026-12-06',
        branchId: 1,
        net: 10,
        grandTotal: 11,
        previous: { fromDate: '2026-12-05', toDate: '2026-12-05', net: 0 },
        changeVsPrevious: null,
      },
    })
  })
  const post = (token?: string, body: Record<string, unknown> = { message: 'Doanh thu hôm nay?' }) => {
    const req = request(app.getHttpServer()).post('/assistant/messages')
    if (token) req.set('Authorization', `Bearer ${token}`)
    return req.send(body)
  }

  it('requires Bearer token before any model invocation', async () => {
    await post().expect(401)
    await post('invalid').expect(401)
    expect(provider.plan).not.toHaveBeenCalled()
  })
  it('rejects guest with colliding User ID, even if chat permission was misassigned', async () => {
    await post('guest').expect(403)
    expect(userLookup).not.toHaveBeenCalled()
    expect(provider.plan).not.toHaveBeenCalled()
    expect(reports.overview).not.toHaveBeenCalled()
  })
  it('preserves 2FA enrolment gating', async () => {
    await post('enrolment').expect(403)
    expect(provider.plan).not.toHaveBeenCalled()
  })
  it('validates DTO and rejects client identity injection', async () => {
    await post('accountant', { message: 'hello', userId: 1 }).expect(400)
    await post('accountant', { message: 'x'.repeat(2001) }).expect(400)
    expect(provider.plan).not.toHaveBeenCalled()
  })
  it('chat-only STAFF gets a deterministic no-permission answer and never reaches the report', async () => {
    const response = await post('staff').expect(201)
    expect(response.body.tool).toBe('clarify')
    expect(response.body.answer).toContain('không có quyền')
    expect(response.body.usage).toEqual({ inputTokens: 0, outputTokens: 0 })
    // Denied before any upstream planning call, so the report tool was never even offered.
    expect(provider.plan).not.toHaveBeenCalled()
    expect(reports.overview).not.toHaveBeenCalled()
  })

  it('chat-only STAFF still gets approved help without spending a model call', async () => {
    // Từ Phase 1, câu hỏi "cách làm" đã có chủ đề thì trả lời trực tiếp từ nội dung đã duyệt.
    const response = await post('staff', { message: 'Làm sao chuyển bàn?' }).expect(201)
    expect(response.body.tool).toBe('search_help_docs')
    expect(response.body.answer).toContain('chuyển bàn')
    expect(response.body.usage).toEqual({ inputTokens: 0, outputTokens: 0 })
    expect(provider.plan).not.toHaveBeenCalled()
    expect(reports.overview).not.toHaveBeenCalled()
  })

  it('chat-only STAFF is never offered the report tool when the model IS consulted', async () => {
    provider.plan.mockResolvedValue({
      call: { name: 'search_help_docs', args: { topic: 'capabilities' } },
      usage: { inputTokens: 1, outputTokens: 1 },
    })
    // Câu này không khớp nhánh tất định nào nên đi tới model; kiểm tool list được cấp.
    /*
     * Câu không khớp nhánh tất định nào → đi tới model. Model (giả) trả `search_help_docs` là tool
     * HỢP LỆ với STAFF, nên 201 là đúng. Điều cần khẳng định ở đây chỉ là: danh sách tool được cấp
     * KHÔNG chứa tool báo cáo.
     */
    const response = await post('staff', { message: 'Zyx qwerty plugh' }).expect(201)
    expect(response.body.tool).toBe('search_help_docs')
    const tools = provider.plan.mock.calls[0][0].tools.map((tool: any) => tool.name)
    expect(tools).not.toContain('get_revenue_summary')
    expect(tools).not.toContain('get_revenue_by_item')
    expect(reports.overview).not.toHaveBeenCalled()
  })
  it('fails closed before model on cross-branch request', async () => {
    await post('accountant', { message: 'Doanh thu?', branchId: 2 }).expect(403)
    expect(provider.plan).not.toHaveBeenCalled()
  })
  it('requires the HTTP chat permission even for accounting', async () => {
    roles[4].permissions = [{ method: 'GET', path: '/reports/revenue' }]
    await post('accountant').expect(403)
    expect(provider.plan).not.toHaveBeenCalled()
  })
  it('returns a real service report under the accounting actor and server-owned branch', async () => {
    const response = await post('accountant').expect(201)
    expect(response.body.data.net).toBe(10)
    expect(response.body.provider).toBe('mistral')
    expect(response.body.budgetSource).toBe('vibe')
    expect(provider.plan.mock.calls[0][0].provider).toBe('mistral')
    expect(response.body.scope.branchId).toBe(1)
    expect(response.body).not.toHaveProperty('apiKey')
    // Ngày do service tính từ "hôm nay"; test chỉ khẳng định chi nhánh do server gán và
    // kỳ là một ngày hợp lệ, không khoá vào ngày chạy test.
    const calledWith = reports.overview.mock.calls[0][0] as { fromDate: string; toDate: string; branchId: number }
    expect(calledWith.branchId).toBe(1)
    expect(calledWith.fromDate).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(reports.overview).toHaveBeenCalledWith(calledWith, tokens.accountant)
  })
})
