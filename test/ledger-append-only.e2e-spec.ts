import { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { AppModule } from '../src/app.module'
import { PrismaService } from '../src/shared/service/prisma.service'
import { LedgerPostingService } from '../src/shared/service/ledger-posting.service'
import { purgeAppendOnly } from './helpers/purge-append-only'

/**
 * §M2 #5 — bất biến sổ cái ở TẦNG DB (e2e, chạm DB thật).
 *
 * "Append-only" trong code là quy ước; ai có `DATABASE_URL` vẫn `UPDATE "LedgerLine" SET amount = 0`
 * được. Luật Kế toán 88/2015 (Điều 41) cấm tẩy xoá, sửa chữa sổ, nên rào chắn phải nằm ở DB.
 *
 * Điều phải chứng minh:
 *  - bút toán đã POSTED: không sửa được dòng sổ, không xoá được (cả bút toán lẫn dòng);
 *  - bút toán DRAFT: không đổi được nội dung, chỉ đúng một bước DRAFT -> POSTED;
 *  - luồng thu tiền thật (posting service) vẫn chạy được qua rào đó;
 *  - `AuditLog` không sửa được;
 *  - cờ dọn dẹp chỉ mở được trong một transaction tự nguyện, và đó là đường test/script dùng — nếu
 *    cờ này đổi tên, các suite khác sẽ âm thầm không dọn được nữa (đã xảy ra: 11 chỗ dọn dẹp in
 *    cảnh báo rồi bỏ qua, DB e2e tích bút toán sau mỗi lần chạy).
 */
describe('Sổ cái append-only ở tầng DB (e2e)', () => {
  let app: INestApplication
  let prisma: PrismaService
  let posting: LedgerPostingService
  let branchId: number

  const createdEntryIds: number[] = []
  const createdAuditIds: number[] = []

  const post = async (label: string, amount = 1000) => {
    const result = await posting.postEntry({
      branchId,
      refType: 'CASH_MOVEMENT',
      refId: 1,
      idempotencyKey: `e2e:append-only:${label}:${Date.now()}:${Math.random()}`.slice(0, 150),
      memo: 'e2e §M2 #5 — bút toán để thử rào append-only',
      lines: [
        { accountCode: 'CASH', direction: 'DEBIT', amount },
        { accountCode: 'OTHER_INCOME', direction: 'CREDIT', amount },
      ],
    })
    createdEntryIds.push(result.id)
    return result
  }

  const draftEntry = async (label: string) => {
    const entry = await prisma.ledgerEntry.create({
      data: {
        branchId,
        refType: 'CASH_MOVEMENT',
        refId: 1,
        idempotencyKey: `e2e:append-only:draft:${label}:${Date.now()}:${Math.random()}`.slice(0, 150),
        requestHash: 'b'.repeat(64),
        memo: 'e2e §M2 #5 — bản nháp',
      },
    })
    createdEntryIds.push(entry.id)
    return entry
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile()
    app = moduleRef.createNestApplication()
    await app.init()
    prisma = app.get(PrismaService)
    posting = app.get(LedgerPostingService)

    const branch = await prisma.branch.findFirst({ where: { isActive: true }, orderBy: { id: 'asc' } })
    branchId = branch!.id
  }, 60000)

  afterAll(async () => {
    await purgeAppendOnly(prisma, async (tx) => {
      if (createdEntryIds.length) {
        await tx.ledgerLine.deleteMany({ where: { entryId: { in: createdEntryIds } } })
        await tx.ledgerEntry.deleteMany({ where: { id: { in: createdEntryIds } } })
      }
      if (createdAuditIds.length) {
        await tx.auditLog.deleteMany({ where: { id: { in: createdAuditIds } } })
      }
    }).catch((error) => console.warn(`[e2e cleanup] append-only: ${error?.message}`))

    await app.close()
  })

  it('thu tiền thật vẫn chạy: DRAFT -> POSTED qua rào trigger', async () => {
    const posted = await post('happy-path')

    const entry = await prisma.ledgerEntry.findUnique({ where: { id: posted.id } })
    expect(entry!.status).toBe('POSTED')
    expect(entry!.postedAt).toBeTruthy()
    expect(await prisma.ledgerLine.count({ where: { entryId: posted.id } })).toBe(2)
  })

  it('bút toán đã POSTED: không sửa được dòng sổ (đổi số tiền là tẩy sổ)', async () => {
    const posted = await post('no-update-line', 5000)
    const line = await prisma.ledgerLine.findFirst({ where: { entryId: posted.id } })

    await expect(prisma.ledgerLine.update({ where: { id: line!.id }, data: { amount: 0 } })).rejects.toThrow(
      /append-only/,
    )
  })

  it('bút toán đã POSTED: không xoá được dòng, cũng không xoá được cả bút toán', async () => {
    const posted = await post('no-delete', 7000)
    const line = await prisma.ledgerLine.findFirst({ where: { entryId: posted.id } })

    await expect(prisma.ledgerLine.delete({ where: { id: line!.id } })).rejects.toThrow(/append-only/)
    await expect(prisma.ledgerEntry.delete({ where: { id: posted.id } })).rejects.toThrow(/append-only/)

    // vẫn còn nguyên trong sổ
    expect(await prisma.ledgerEntry.count({ where: { id: posted.id } })).toBe(1)
    expect(await prisma.ledgerLine.count({ where: { entryId: posted.id } })).toBe(2)
  })

  it('bản nháp: không đổi được nội dung rồi mới POSTED (bút toán phải trỏ đúng sự kiện)', async () => {
    const draft = await draftEntry('content-lock')

    await expect(
      prisma.ledgerEntry.update({
        where: { id: draft.id },
        data: { refId: 999, status: 'POSTED', postedAt: new Date() },
      }),
    ).rejects.toThrow(/không đổi nội dung/)

    // và cũng không được "POSTED rồi trả về DRAFT"
    await expect(prisma.ledgerEntry.update({ where: { id: draft.id }, data: { status: 'DRAFT' } })).rejects.toThrow(
      /DRAFT -> POSTED/,
    )
  })

  it('nhật ký AuditLog không sửa được nội dung', async () => {
    const row = await prisma.auditLog.create({
      data: {
        actorId: null,
        action: 'ORDER_CANCELLED',
        entityType: 'ORDER',
        entityId: 1,
        reason: 'e2e §M2 #5',
      },
    })
    createdAuditIds.push(row.id)

    await expect(prisma.auditLog.update({ where: { id: row.id }, data: { reason: 'đã sửa' } })).rejects.toThrow(
      /append-only/,
    )
  })

  it('cờ dọn dẹp chỉ mở trong một transaction tự nguyện — đó là đường test/script dùng', async () => {
    const posted = await post('purge-hatch', 9000)

    // ngoài cờ: bị chặn
    await expect(prisma.ledgerEntry.delete({ where: { id: posted.id } })).rejects.toThrow(/append-only/)

    // trong cờ: xoá được, và transaction thật sự xoá sạch
    await purgeAppendOnly(prisma, async (tx) => {
      await tx.ledgerLine.deleteMany({ where: { entryId: posted.id } })
      await tx.ledgerEntry.deleteMany({ where: { id: posted.id } })
    })
    expect(await prisma.ledgerEntry.count({ where: { id: posted.id } })).toBe(0)
    expect(await prisma.ledgerLine.count({ where: { entryId: posted.id } })).toBe(0)
  })
})
