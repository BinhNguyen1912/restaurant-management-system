import { Prisma } from '@prisma/client'
import { PrismaService } from '../../src/shared/service/prisma.service'

/**
 * Dọn `LedgerEntry`/`LedgerLine`/`AuditLog` trong test.
 *
 * Ba bảng này append-only ở TẦNG DB (trigger, migration `20261127000000_ledger_append_only`): mọi
 * UPDATE/DELETE bị ném lỗi trừ khi transaction đang chạy tự đặt cờ `app.allow_ledger_delete = 'on'`.
 * Test phải xoá dữ liệu của chính nó — DB dùng chung giữa các suite, và các báo cáo đếm trên toàn
 * bộ sổ — nên việc dọn dùng đúng cờ đó, trong ĐÚNG transaction này.
 *
 * Vì sao cần một hàm thay vì gọi `deleteMany` trực tiếp: `SET LOCAL` chỉ có tác dụng trên connection
 * đang mở, mà Prisma dùng pool — câu `SET` và câu `DELETE` phải nằm cùng một transaction thì mới chắc
 * chắn cùng connection. Đã có lần dọn dẹp "thành công" trong khi trigger chặn thật: `attempt()` chỉ
 * `console.warn`, nên DB e2e tích bút toán sau mỗi lần chạy mà không ai thấy.
 *
 * Đường này KHÔNG được dùng để "sửa" một bút toán sai trong test: dữ liệu bị xoá là coi như chưa
 * từng ghi. Muốn kiểm bút toán đảo thì gọi đúng luồng nghiệp vụ.
 */
export async function purgeAppendOnly(
  prisma: PrismaService,
  run: (tx: Prisma.TransactionClient) => Promise<unknown>,
): Promise<void> {
  await prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe(`SET LOCAL app.allow_ledger_delete = 'on'`)
    await run(tx)
  })
}
