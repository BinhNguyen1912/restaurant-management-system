import { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import request from 'supertest'
import { AppModule } from '../src/app.module'
import { PrismaService } from '../src/shared/service/prisma.service'
import { purgeAppendOnly } from './helpers/purge-append-only'

/**
 * §M2 #6 — danh mục tài khoản kế toán (e2e).
 *
 * Điều phải chứng minh, qua đúng đường HTTP mà quản trị dùng:
 *  - tài khoản ĐÃ CÓ bút toán thì chỉ đổi được TÊN: đổi `type` bị 400 (đổi được là viết lại lịch
 *    sử của mọi dòng đã ghi);
 *  - tài khoản chưa có bút toán thì đổi `type` được, và mọi thay đổi để lại `AuditLog` có before/after;
 *  - `/audit-logs` đọc được các action MỚI (đây là lỗi đã xảy ra một lần: ghi được vào DB nhưng enum
 *    trả về thiếu, nên cả trang nhật ký chết).
 */
describe('Danh mục tài khoản kế toán (e2e)', () => {
  let app: INestApplication
  let prisma: PrismaService
  let token: string
  let branchId: number

  const createdAccountIds: number[] = []
  const createdEntryIds: number[] = []

  const api = () => request(app.getHttpServer())
  const auth = () => ({ Authorization: `Bearer ${token}` })

  const makeAccount = async (label: string, type = 'EXPENSE') => {
    const code = `E2ELA${label}${Date.now().toString().slice(-6)}`
    const res = await api()
      .post('/ledger-accounts')
      .send({ code, name: `Tài khoản e2e ${label}`, type })
      .set(auth())
      .expect(201)
    createdAccountIds.push(res.body.data.id)
    return res.body.data as { id: number; code: string; name: string; type: string }
  }

  /** Gắn 1 dòng bút toán DRAFT vào tài khoản — đủ để tài khoản thành "đã có bút toán". */
  const giveItALine = async (accountId: number) => {
    const entry = await prisma.ledgerEntry.create({
      data: {
        branchId,
        refType: 'CASH_MOVEMENT',
        refId: 1,
        idempotencyKey: `e2e:ledger-account:${accountId}:${Date.now()}`,
        requestHash: 'a'.repeat(64),
        memo: 'e2e §M2 #6 — dòng bút toán để khoá type',
      },
    })
    createdEntryIds.push(entry.id)
    await prisma.ledgerLine.create({
      data: { entryId: entry.id, accountId, direction: 'DEBIT', amount: 1000 },
    })
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile()
    app = moduleRef.createNestApplication()
    await app.init()
    prisma = app.get(PrismaService)

    const login = await api().post('/auth/login').send({ email: 'admin@order.com', password: '123456' }).expect(201)
    token = login.body.accessToken

    const branch = await prisma.branch.findFirst({ where: { isActive: true }, orderBy: { id: 'asc' } })
    branchId = branch!.id
  }, 60000)

  afterAll(async () => {
    // LedgerEntry/LedgerLine/AuditLog append-only ở tầng DB: xoá phải qua cờ của helper, nếu không
    // trigger ném lỗi và dữ liệu test ở lại DB dùng chung.
    await purgeAppendOnly(prisma, async (tx) => {
      if (createdEntryIds.length) {
        await tx.ledgerLine.deleteMany({ where: { entryId: { in: createdEntryIds } } })
        await tx.ledgerEntry.deleteMany({ where: { id: { in: createdEntryIds } } })
      }
      if (createdAccountIds.length) {
        await tx.auditLog.deleteMany({ where: { entityType: 'LEDGER_ACCOUNT', entityId: { in: createdAccountIds } } })
        await tx.ledgerAccount.deleteMany({ where: { id: { in: createdAccountIds } } })
      }
    }).catch((error) => console.warn(`[e2e cleanup] ledger-account: ${error?.message}`))

    await app.close()
  })

  it('tài khoản chưa có bút toán: đổi type được, và có nhật ký before/after', async () => {
    const account = await makeAccount('FREE')

    const updated = await api().put(`/ledger-accounts/${account.id}`).send({ type: 'REVENUE' }).set(auth()).expect(200)
    expect(updated.body.data.type).toBe('REVENUE')

    const logs = await prisma.auditLog.findMany({
      where: { entityType: 'LEDGER_ACCOUNT', entityId: account.id, action: 'LEDGER_ACCOUNT_UPDATED' },
    })
    expect(logs).toHaveLength(1)
    expect(logs[0].before).toEqual({ type: 'EXPENSE' })
    expect(logs[0].after).toEqual({ type: 'REVENUE' })
  })

  it('tài khoản ĐÃ CÓ bút toán: đổi type bị 400, đổi tên vẫn được', async () => {
    const account = await makeAccount('LOCKED')
    await giveItALine(account.id)

    const blocked = await api().put(`/ledger-accounts/${account.id}`).send({ type: 'REVENUE' }).set(auth()).expect(400)
    expect(blocked.body.message).toMatch(/không đổi được loại/)

    // loại vẫn nguyên trong DB, và không có nhật ký nào cho lần bị chặn
    const afterBlocked = await prisma.ledgerAccount.findUnique({ where: { id: account.id } })
    expect(afterBlocked!.type).toBe('EXPENSE')
    expect(await prisma.auditLog.count({ where: { entityId: account.id, action: 'LEDGER_ACCOUNT_UPDATED' } })).toBe(0)

    // tên thì vẫn sửa được — đó là đường duy nhất còn lại cho tài khoản đã có bút toán
    const renamed = await api()
      .put(`/ledger-accounts/${account.id}`)
      .send({ name: 'Tên đã sửa' })
      .set(auth())
      .expect(200)
    expect(renamed.body.data.name).toBe('Tên đã sửa')

    const logs = await prisma.auditLog.findMany({
      where: { entityType: 'LEDGER_ACCOUNT', entityId: account.id, action: 'LEDGER_ACCOUNT_UPDATED' },
    })
    expect(logs).toHaveLength(1)
    expect(logs[0].before).toEqual({ name: account.name })
    expect(logs[0].after).toEqual({ name: 'Tên đã sửa' })
    // chỉ trường đã đổi được ghi, không đổ cả object vào nhật ký
    expect(logs[0].after).not.toHaveProperty('type')
  })

  it('xoá: bị chặn khi đã có bút toán, được khi chưa có — và để lại nhật ký', async () => {
    const used = await makeAccount('USED')
    await giveItALine(used.id)

    const blocked = await api().delete(`/ledger-accounts/${used.id}`).set(auth()).expect(400)
    expect(blocked.body.message).toMatch(/dòng bút toán/)
    expect(await prisma.ledgerAccount.count({ where: { id: used.id } })).toBe(1)

    const unused = await makeAccount('UNUSED')
    await api().delete(`/ledger-accounts/${unused.id}`).set(auth()).expect(200)

    const logs = await prisma.auditLog.findMany({
      where: { entityType: 'LEDGER_ACCOUNT', entityId: unused.id, action: 'LEDGER_ACCOUNT_DELETED' },
    })
    expect(logs).toHaveLength(1)
    expect(logs[0].before).toEqual({ code: unused.code, name: unused.name, type: 'EXPENSE' })
  })

  it('tạo tài khoản có nhật ký, và /audit-logs đọc được action mới', async () => {
    const account = await makeAccount('AUDITED')

    const res = await api()
      .get('/audit-logs')
      .query({ action: 'LEDGER_ACCOUNT_CREATED', entityType: 'LEDGER_ACCOUNT', entityId: account.id })
      .set(auth())
      .expect(200)

    expect(res.body.data).toHaveLength(1)
    expect(res.body.data[0].after).toEqual({ code: account.code, name: account.name, type: 'EXPENSE' })
    expect(res.body.data[0].actorRole).toBeTruthy()
  })

  it('PUT không đổi gì thì không sinh nhật ký rỗng', async () => {
    const account = await makeAccount('NOOP')

    await api().put(`/ledger-accounts/${account.id}`).send({ name: account.name }).set(auth()).expect(200)

    expect(await prisma.auditLog.count({ where: { entityId: account.id, action: 'LEDGER_ACCOUNT_UPDATED' } })).toBe(0)
  })
})
