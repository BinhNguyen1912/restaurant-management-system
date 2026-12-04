/**
 * Sửa dữ liệu bàn bị LỆCH giữa `status` và `openedAt`.
 *
 * Chạy: `npm run tables:repair-sessions` (chỉ đọc) — thêm `--apply` để ghi.
 *
 * Vì sao cần script riêng thay vì một câu UPDATE tay: có hai kiểu lệch, và mỗi kiểu phải sửa theo
 * hướng khác nhau. Sửa sai hướng là mất dấu vết khách đang ngồi (đóng bàn của người ta) hoặc mở
 * bàn cho khách không có ở đó.
 *
 *   1. `status = OCCUPIED`, `openedAt = null`
 *      Bàn được đánh dấu có khách nhưng chưa từng mở phiên → khách quét QR bị
 *      `Error.TableNotOpened`, nhân viên cũng không đóng được. Không có đơn chưa thu nào thì bàn
 *      thực chất TRỐNG → trả về `AVAILABLE`.
 *      Có đơn chưa thu (đơn tạo tay qua quản trị, không qua QR) thì bàn ĐANG có khách → mở phiên
 *      với giờ của đơn cũ nhất, để khách quét QR được và ca két vẫn đối chiếu đúng.
 *
 *   2. `status != OCCUPIED`, `openedAt != null`
 *      Còn phiên mở trên bàn đang trống → khách quét QR vào được bàn không có ai ngồi, và lần
 *      "mở bàn" sau sẽ không chạy (open đòi `openedAt` null). Không có đơn chưa thu → xoá phiên.
 */
import { PrismaClient, TableStatus, OrderStatus } from '@prisma/client'
import { UNPAID_ORDER_STATUSES } from '../../shared/constants/order.constant'

const prisma = new PrismaClient()
const APPLY = process.argv.includes('--apply')

/**
 * Trạng thái đơn còn treo tiền: bàn có đơn này thì đúng là đang có khách.
 *
 * Dùng hằng số chung, không viết tay: danh sách cũ thiếu `COMPLETED`, nên script coi bàn có khách đã
 * phục vụ xong (chưa trả tiền) là bàn trống.
 */
const UNPAID: OrderStatus[] = UNPAID_ORDER_STATUSES as OrderStatus[]

async function main() {
  const occupiedWithoutSession = await prisma.tableNode.findMany({
    where: { deletedAt: null, status: TableStatus.OCCUPIED, openedAt: null },
    select: { id: true, name: true, branchId: true },
  })
  const sessionWithoutOccupied = await prisma.tableNode.findMany({
    where: { deletedAt: null, status: { not: TableStatus.OCCUPIED }, openedAt: { not: null } },
    select: { id: true, name: true, branchId: true, status: true },
  })

  console.log(`OCCUPIED nhưng chưa mở phiên: ${occupiedWithoutSession.length}`)
  console.log(`Có phiên mở nhưng không OCCUPIED: ${sessionWithoutOccupied.length}`)

  const reopen: number[] = []
  const release: number[] = []
  for (const table of occupiedWithoutSession) {
    const unpaid = await prisma.order.count({
      where: { tableNodeId: table.id, deletedAt: null, status: { in: UNPAID } },
    })
    if (unpaid > 0) reopen.push(table.id)
    else release.push(table.id)
  }

  console.log(`  → có đơn chưa thu, sẽ MỞ phiên: ${reopen.length}`)
  console.log(`  → không có đơn, sẽ trả về AVAILABLE: ${release.length}`)

  if (!APPLY) {
    console.log('\nChỉ đọc. Thêm --apply để ghi thay đổi.')
    return
  }

  for (const table of occupiedWithoutSession) {
    if (reopen.includes(table.id)) {
      const oldest = await prisma.order.findFirst({
        where: { tableNodeId: table.id, deletedAt: null, status: { in: UNPAID } },
        orderBy: { createdAt: 'asc' },
        select: { createdAt: true, createdById: true },
      })
      await prisma.tableNode.update({
        where: { id: table.id },
        data: { openedAt: oldest?.createdAt ?? new Date(), openedById: oldest?.createdById ?? null },
      })
    } else {
      await prisma.tableNode.update({
        where: { id: table.id },
        data: { status: TableStatus.AVAILABLE, openedAt: null, openedById: null },
      })
    }
  }

  for (const table of sessionWithoutOccupied) {
    const unpaid = await prisma.order.count({
      where: { tableNodeId: table.id, deletedAt: null, status: { in: UNPAID } },
    })
    if (unpaid > 0) {
      // Có khách thật (đơn treo tiền) mà status lại trống: bật OCCUPIED, giữ phiên.
      await prisma.tableNode.update({ where: { id: table.id }, data: { status: TableStatus.OCCUPIED } })
    } else {
      await prisma.tableNode.update({
        where: { id: table.id },
        data: { openedAt: null, openedById: null },
      })
    }
  }

  console.log('Đã sửa xong.')
}

main()
  .catch((error) => {
    console.error('Sửa phiên bàn thất bại:', error)
    process.exitCode = 1
  })
  .finally(() => prisma.$disconnect())
