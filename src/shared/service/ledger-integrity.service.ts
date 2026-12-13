import { Injectable } from '@nestjs/common'
import { Prisma } from '@prisma/client'
import { PrismaService } from '@/shared/service/prisma.service'
import { RECEIVING_REF_TYPE_LIST } from '@/shared/constants/ledger.constant'

export type LedgerIntegrityReport = {
  ok: boolean
  /** bút toán có ít hơn 2 dòng, hoặc Σ Nợ ≠ Σ Có */
  unbalancedEntries: number
  /** bút toán DRAFT treo quá 5 phút (ghi dở) */
  staleDrafts: number
  /** payment đã SUCCESS nhưng chưa có bút toán nào */
  paidPaymentsWithoutEntry: number
  /**
   * Chính những payment đó, tối đa 50 dòng mới nhất.
   *
   * Vì sao kèm danh sách: con số "7 payment chưa ghi sổ" không cho biết là 7 khoản NÀO, nên người
   * trực không có cách nào sửa. Đây là cùng nguyên tắc với cảnh báo tồn kho thấp — phải bấm được
   * tới đúng dòng dữ liệu.
   */
  unpostedPayments: {
    id: number
    amount: number
    method: string | null
    paidAt: Date | null
    branchId: number
    orderId: number | null
  }[]
}

const STALE_DRAFT_MINUTES = 5

/**
 * Kiểm tra toàn vẹn sổ cái — dùng cho cảnh báo hằng ngày (ADR 0001 D7).
 *
 * Cùng ý tưởng với `finance-integrity.service` của trustwow-backend: không tin "đã ghi đúng",
 * mà đếm lại từ DB những bất thường đã biết.
 */
@Injectable()
export class LedgerIntegrityService {
  constructor(private readonly prismaService: PrismaService) {}

  async verify(): Promise<LedgerIntegrityReport> {
    const [unbalanced] = await this.prismaService.$queryRaw<{ count: number }[]>`
      SELECT count(*)::int AS count FROM (
        SELECT e.id
        FROM "LedgerEntry" e
        LEFT JOIN "LedgerLine" l ON l."entryId" = e.id
        GROUP BY e.id
        HAVING count(l.id) < 2
            OR SUM(CASE WHEN l.direction = 'DEBIT' THEN l.amount ELSE 0 END)
               <> SUM(CASE WHEN l.direction = 'CREDIT' THEN l.amount ELSE 0 END)
      ) AS broken
    `

    const [staleDrafts] = await this.prismaService.$queryRaw<{ count: number }[]>`
      SELECT count(*)::int AS count
      FROM "LedgerEntry"
      WHERE status = 'DRAFT'
        AND "createdAt" < now() - (${STALE_DRAFT_MINUTES} * interval '1 minute')
    `

    /**
     * Danh sách tiền đã thu mà sổ chưa ghi, kèm thông tin để người dùng TÌM RA nó.
     *
     * Chỉ trả con số là bắt người trực phải tự dò trong hàng nghìn payment — cùng lý do với các
     * cảnh báo khác trong hệ thống: một con số không có đường dẫn tới dòng dữ liệu thì không ai
     * xử lý được. `orderId` có thể null (payment không gắn đơn), nên trả cả `branchId`, `paidAt`,
     * `method` và `transactionId` để đối chiếu với sao kê.
     */
    /**
     * Danh sách refType “đã thu tiền thật”, lấy từ MỘT nguồn (`RECEIVING_REF_TYPES`).
     * Trước đây hai câu SQL hard-code cùng một danh sách, nên thêm một kênh thanh toán
     * mới (ví dụ chuyển khoản vào tài khoản nhân viên) sẽ làm cả hai câu cùng
     * lệch một lúc — và triệu chứng “đã thu mà chưa ghi sổ” sẽ báo động giả.
     */
    const receivingRefTypes = Prisma.raw(
      RECEIVING_REF_TYPE_LIST.map((refType) => `'${refType}'`).join(', '),
    )
    const missingEntries = await this.prismaService.$queryRaw<
      {
        id: number
        amount: unknown
        method: string | null
        paidAt: Date | null
        branchId: number
        orderId: number | null
      }[]
    >`
      SELECT p.id, p.amount, p.method, p."paidAt", p."branchId", p."orderId"
      FROM "Payment" p
      JOIN "Branch" b ON b.id = p."branchId"
      WHERE p.status = 'SUCCESS'
        -- Bỏ qua chi nhánh ĐÃ TẮT: đó là chi nhánh do test E2E tạo rồi dọn (removeBranches tắt
        -- thay vì xoá khi còn khoá ngoại). Rác của test không phải việc của người trực ca: báo động
        -- sai làm người ta quen với cảnh báo đỏ, và cảnh báo thật sau đó bị bỏ qua.
        AND b."isActive" = true
        AND NOT EXISTS (
          SELECT 1 FROM "LedgerEntry" e
          WHERE e."refId" = p.id
            AND e."refType" IN (${receivingRefTypes})
            AND e.status = 'POSTED'
        )
      ORDER BY p."paidAt" DESC NULLS LAST, p.id DESC
      LIMIT 50
    `

    /**
     * Tổng số khoản thiếu, KHÔNG phải số dòng mẫu bên trên.
     *
     * `LIMIT 50` chỉ để danh sách mở ra được chứ không đổ hàng nghìn dòng vào một response; lấy
     * `missingEntries.length` làm con số thì sổ thiếu 120 khoản mà màn hình báo "50" — người trực
     * tưởng đã xử lý hết, trong khi 70 khoản còn lại vẫn chưa có bút toán. Cùng điều kiện với câu
     * trên, kể cả việc bỏ qua chi nhánh đã tắt.
     */
    const [missingCount] = await this.prismaService.$queryRaw<{ count: number }[]>`
      SELECT count(*)::int AS count
      FROM "Payment" p
      JOIN "Branch" b ON b.id = p."branchId"
      WHERE p.status = 'SUCCESS'
        AND b."isActive" = true
        AND NOT EXISTS (
          SELECT 1 FROM "LedgerEntry" e
          WHERE e."refId" = p.id
            AND e."refType" IN (${receivingRefTypes})
            AND e.status = 'POSTED'
        )
    `

    const report: LedgerIntegrityReport = {
      ok: false,
      unbalancedEntries: Number(unbalanced?.count ?? 0),
      staleDrafts: Number(staleDrafts?.count ?? 0),
      paidPaymentsWithoutEntry: Number(missingCount?.count ?? 0),
      unpostedPayments: missingEntries.map((row) => ({
        id: row.id,
        amount: Number(row.amount),
        method: row.method,
        paidAt: row.paidAt,
        branchId: row.branchId,
        orderId: row.orderId,
      })),
    }

    return {
      ...report,
      ok: report.unbalancedEntries === 0 && report.staleDrafts === 0 && report.paidPaymentsWithoutEntry === 0,
    }
  }
}
