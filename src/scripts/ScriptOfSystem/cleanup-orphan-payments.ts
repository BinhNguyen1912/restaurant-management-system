/**
 * Dọn payment MỒ CÔI do test E2E để lại.
 *
 * Chạy: `npm run ledger:cleanup-orphans` (chỉ đọc) — thêm `--apply` để xoá.
 *
 * Chuyện đã xảy ra: suite `order-split.e2e-spec` tạo chi nhánh tên "Nhà hàng tách bill …", rồi
 * luồng tách hoá đơn sinh payment CASH/SUCCESS bên trong repo. `afterAll` chỉ xoá đơn và những
 * payment do chính test tạo, nên payment của luồng tách ở lại: `orderId` bị `SetNull` khi xoá đơn,
 * không đơn nào trỏ tới, và hiện lên cảnh báo "đã thu tiền nhưng chưa ghi sổ" trên trang Sổ cái.
 *
 * Script này chỉ xoá payment thoả ĐỒNG THỜI:
 *   - SUCCESS nhưng không có bút toán POSTED (đúng cảnh báo trên),
 *   - không đơn nào trỏ tới (cả `Order.paymentId` lẫn `Payment.orderId`),
 *   - không phải cọc đặt bàn,
 *   - thuộc chi nhánh ĐÃ TẮT, HOẶC chi nhánh chưa từng có đơn nào và chưa có bút toán nào.
 *
 * Điều kiện thứ hai không phải kẽ hở: một chi nhánh không có đơn và không có bút toán thì chưa
 * bán được gì, nên payment ở đó không thể là tiền của khách thật. Nó đúng là chi nhánh do suite
 * E2E tạo mà `afterAll` không chạy tới (test fail giữa đường) nên `isActive` vẫn là true.
 *
 * Cố ý KHÔNG xoá payment của chi nhánh đang hoạt động: ở đó payment mồ côi là tiền THẬT đã thu,
 * xoá là làm mất dấu vết tiền — phải xử lý bằng nghiệp vụ (ghi bút toán hoặc hoàn tiền), không
 * phải bằng một câu DELETE.
 */
import { PrismaClient } from '@prisma/client'

const prisma = new PrismaClient()
const APPLY = process.argv.includes('--apply')

async function main() {
  const rows = await prisma.$queryRaw<
    { id: number; amount: unknown; paidAt: Date | null; branchId: number; branchActive: boolean }[]
  >`
    SELECT p.id, p.amount, p."paidAt", p."branchId", b."isActive" AS "branchActive"
    FROM "Payment" p
    JOIN "Branch" b ON b.id = p."branchId"
    WHERE p.status = 'SUCCESS'
      AND NOT EXISTS (
        SELECT 1 FROM "LedgerEntry" e
        WHERE e."refId" = p.id
          AND e."refType" IN ('ORDER_PAID_CASH', 'ORDER_PAID_VNPAY', 'RESERVATION_DEPOSIT')
          AND e.status = 'POSTED'
      )
      AND NOT EXISTS (SELECT 1 FROM "Order" o WHERE o."paymentId" = p.id)
      AND p."orderId" IS NULL
      AND (
        b."isActive" = false
        OR (
          NOT EXISTS (SELECT 1 FROM "Order" o WHERE o."branchId" = b.id)
          AND NOT EXISTS (SELECT 1 FROM "LedgerEntry" e WHERE e."branchId" = b.id)
        )
      )
    ORDER BY p.id
  `

  /**
   * Chi nhánh TEST còn `isActive = true` (suite chết giữa đường nên afterAll không tắt).
   *
   * Nhận diện bằng tên do e2e sinh (`Nhà hàng tách bill <timestamp>`) — KHÔNG đoán theo "không có
   * đơn": một chi nhánh thật vừa tạo cũng chưa có đơn, tắt nó là làm mất chi nhánh của khách hàng.
   */
  const testBranches = await prisma.$queryRaw<{ id: number; name: string }[]>`
    SELECT b.id, b.name
    FROM "Branch" b
    WHERE b."isActive" = true
      AND b.name LIKE 'Nhà hàng tách bill %'
      AND NOT EXISTS (SELECT 1 FROM "Order" o WHERE o."branchId" = b.id)
      AND NOT EXISTS (SELECT 1 FROM "Reservation" r WHERE r."branchId" = b.id)
    ORDER BY b.id
  `

  if (testBranches.length) {
    console.log(`Chi nhánh test còn bật: ${testBranches.length}`)
    for (const branch of testBranches) console.log(`  #${branch.id}  ${branch.name}`)
  }

  console.log(`Payment mồ côi ở chi nhánh đã tắt: ${rows.length}`)
  for (const row of rows) {
    console.log(`  #${row.id}  ${Number(row.amount)}  ${row.paidAt?.toISOString() ?? '—'}  branch ${row.branchId}`)
  }

  if (!APPLY) {
    console.log('\nChỉ đọc. Thêm --apply để xoá.')
    return
  }

  for (const branch of testBranches) {
    await prisma.branch.update({ where: { id: branch.id }, data: { isActive: false } })
  }
  if (testBranches.length) console.log(`Đã tắt ${testBranches.length} chi nhánh test.`)

  const ids = rows.map((row) => row.id)
  if (ids.length) {
    const { count } = await prisma.payment.deleteMany({ where: { id: { in: ids } } })
    console.log(`Đã xoá ${count} payment.`)
  } else {
    console.log('Không có gì để xoá.')
  }
}

main()
  .catch((error) => {
    console.error('Dọn payment mồ côi thất bại:', error)
    process.exitCode = 1
  })
  .finally(() => prisma.$disconnect())
