import 'dotenv/config'

import { PrismaService } from '@/shared/service/prisma.service'
import { SupplierRepo } from '@/routes/supplier/supplier.repo'
import { backfillSupplierReceipts } from '@/routes/supplier/supplier.backfill'

/**
 * Backfill danh mục nhà cung cấp từ cột chuỗi cũ trên phiếu nhập (ticket #07, F2.1).
 *
 * Vì sao cần: trước đợt này mỗi phiếu nhập gõ tay tên nhà cung cấp. Danh mục mới chỉ có ích nếu
 * lịch sử mua cũ cũng trỏ vào nó; nếu không thì "nhà cung cấp" chỉ đúng với phiếu nhập từ hôm nay.
 *
 * An toàn khi chạy lại: chỉ lấy phiếu `supplierId = null`, tên đã có thì dùng lại (so sau chuẩn
 * hoá). Cột chuỗi KHÔNG bị xoá — còn đó để đối chiếu nếu việc gom tên sai.
 *
 * Chạy:
 *   npm run suppliers:backfill
 */
async function main() {
  const prisma = new PrismaService()
  const repo = new SupplierRepo(prisma)

  try {
    const withString = await prisma.stockReceipt.count({ where: { supplier: { not: null } } })
    const alreadyLinked = await prisma.stockReceipt.count({ where: { supplierId: { not: null } } })
    const suppliersBefore = await prisma.supplier.count()

    console.log(
      `Trước: ${withString} phiếu có tên NCC dạng chuỗi, ${alreadyLinked} phiếu đã gắn FK, ${suppliersBefore} NCC trong danh mục`,
    )

    const stats = await backfillSupplierReceipts(repo)

    const suppliersAfter = await prisma.supplier.count()
    const stillUnlinked = await prisma.stockReceipt.count({
      where: { supplierId: null, supplier: { not: null } },
    })
    const blankNames = await prisma.stockReceipt.count({ where: { supplier: { not: null } } })

    console.log('---')
    console.log(`Đã xử lý ${stats.batches} lô: gắn ${stats.linked} phiếu, tạo ${stats.suppliersCreated} NCC`)
    console.log(`Sau: ${suppliersAfter} NCC trong danh mục (tăng ${suppliersAfter - suppliersBefore})`)
    console.log(`Phiếu còn chuỗi mà chưa gắn FK: ${stillUnlinked}`)
    console.log(`Phiếu có tên NCC dạng chuỗi (gồm cả đã gắn): ${blankNames}`)

    /**
     * Trùng tên phải bằng 0: đó là toàn bộ lý do của danh mục này. Đếm sau khi chuẩn hoá để bắt cả
     * trường hợp "Hải Nam" và "hải  nam" lọt vào hai bản ghi.
     */
    const all = await prisma.supplier.findMany({ select: { code: true, name: true } })
    const byName = new Map<string, string[]>()
    for (const row of all) {
      const key = row.name.trim().replace(/\s+/g, ' ').toLowerCase()
      byName.set(key, [...(byName.get(key) ?? []), row.code])
    }
    const duplicates = [...byName.entries()].filter(([, codes]) => codes.length > 1)
    console.log(`Nhóm tên bị trùng: ${duplicates.length}`)
    for (const [name, codes] of duplicates) console.log(`  "${name}" -> ${codes.join(', ')}`)

    if (stillUnlinked > 0 || duplicates.length > 0) {
      console.error('CẢNH BÁO: backfill chưa sạch (còn phiếu chưa gắn hoặc danh mục còn trùng tên)')
      process.exitCode = 1
    }
  } finally {
    await prisma.$disconnect()
  }
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
