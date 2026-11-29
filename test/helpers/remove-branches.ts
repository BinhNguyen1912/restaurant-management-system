import { PrismaService } from '../../src/shared/service/prisma.service'

/**
 * Dọn chi nhánh do test tạo: XOÁ nếu không còn gì trỏ tới, không thì TẮT hoạt động.
 *
 * Vì sao không xoá thẳng: `AuditLog.branchId`, `LedgerEntry.branchId` và
 * `ReconciliationRun.branchId` là khoá ngoại `NoAction`, mà audit log với bút toán POSTED là
 * append-only ở tầng DB (trigger chặn xoá). Nghĩa là chi nhánh đã tạo qua API (có audit) hoặc đã
 * nhận một bút toán thì **không bao giờ** xoá được.
 *
 * Hệ quả của việc chỉ gọi `deleteMany`: khoá ngoại làm hỏng CẢ câu lệnh, nên chi nhánh test nằm lại
 * với `isActive: true` — chúng lọt vào báo cáo/tổng quan của admin và làm test "ADMIN là cấp tổng"
 * đỏ khi các suite chạy song song (đã xảy ra: DB dev tích 216 chi nhánh active sau nhiều lần chạy).
 *
 * Tắt hoạt động là đủ để nó biến khỏi mọi con số tổng: báo cáo doanh thu, tổng quan và tính lại
 * projection đều lọc `isActive: true`.
 */
export async function removeBranches(prisma: PrismaService, ids: number[]): Promise<void> {
  for (const id of ids) {
    try {
      await prisma.branch.delete({ where: { id } })
      continue
    } catch {
      // còn khoá ngoại trỏ tới (audit/bút toán/đối soát) -> không xoá được, chuyển sang tắt
    }

    try {
      await prisma.branch.update({ where: { id }, data: { isActive: false } })
    } catch (error: any) {
      // P2025 = bản ghi không còn, coi như đã dọn xong; lỗi khác phải kêu lên, đừng nuốt
      if (error?.code !== 'P2025') throw error
    }
  }
}
