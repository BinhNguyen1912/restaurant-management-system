import { AuditLogService } from '@/shared/service/audit-log.service'
import { SupplierRepo } from '@/routes/supplier/supplier.repo'
import { SupplierActorType, normalizeSupplierName } from '@/routes/supplier/supplier.model'

export type SupplierBackfillStats = {
  /** số phiếu nhập đã được gắn nhà cung cấp trong lần chạy này */
  linked: number
  /** số nhà cung cấp mới tạo từ tên gõ tay */
  suppliersCreated: number
  /** số lô đã xử lý (mỗi lô 1000 phiếu) */
  batches: number
  /** tên chuỗi không đọc được (rỗng/khoảng trắng) — bỏ qua, không tạo nhà cung cấp tên rỗng */
  skippedEmpty: number
}

/**
 * Backfill nhà cung cấp từ cột chuỗi cũ (`StockReceipt.supplier`) sang `supplierId` (ticket #07).
 *
 * Đây là MỘT implementation dùng cho cả hai đường: script chạy trên dữ liệu thật và endpoint
 * `POST /suppliers/backfill` — nếu mỗi đường tự gom tên một kiểu thì lại sinh trùng, đúng cái lỗi
 * mà danh mục này sinh ra để dẹp.
 *
 * Chạy lại nhiều lần vẫn an toàn:
 * - phiếu đã gắn FK thì không còn nằm trong đầu vào (`supplierId = null` mới lấy);
 * - tên đã có nhà cung cấp (so sau khi chuẩn hoá) thì dùng lại, không tạo bản trùng.
 *
 * KHÔNG xoá cột chuỗi trên phiếu: đó là dấu vết gốc để đối chiếu nếu việc gom tên sai.
 */
export async function backfillSupplierReceipts(
  repo: SupplierRepo,
  options: { actor?: SupplierActorType; auditLog?: AuditLogService; batchSize?: number } = {},
): Promise<SupplierBackfillStats> {
  const { actor, auditLog } = options
  const batchSize = options.batchSize ?? 1000
  const stats: SupplierBackfillStats = { linked: 0, suppliersCreated: 0, batches: 0, skippedEmpty: 0 }

  /** chặn vòng lặp vô hạn nếu có bản ghi không gắn được vì lý do nào đó */
  const MAX_BATCHES = 200

  for (let batch = 0; batch < MAX_BATCHES; batch++) {
    const rows = await repo.findUnlinkedReceipts(batchSize)
    if (rows.length === 0) break
    stats.batches = batch + 1

    /** gom theo tên đã chuẩn hoá, giữ cách viết của lần xuất hiện đầu tiên */
    const groups = new Map<string, { name: string; ids: number[] }>()
    for (const row of rows) {
      const raw = row.supplier?.trim()
      if (!raw) {
        stats.skippedEmpty++
        continue
      }
      const key = normalizeSupplierName(raw)
      const group = groups.get(key) ?? { name: raw.replace(/\s+/g, ' '), ids: [] }
      group.ids.push(row.id)
      groups.set(key, group)
    }
    if (groups.size === 0) break

    for (const [key, group] of groups) {
      let supplier = await repo.findByNormalizedName(key)
      if (!supplier) {
        const code = await repo.nextAutoCode()
        const created = await repo.create({ name: group.name, code }, actor?.userId ?? null)
        supplier = { id: created.id, code: created.code, name: created.name }
        stats.suppliersCreated++
        if (actor && auditLog) {
          await auditLog.recordSafe({
            actorId: actor.userId,
            actorRole: actor.roleName,
            action: 'SUPPLIER_CREATED',
            entityType: 'SUPPLIER',
            entityId: created.id,
            after: { code: created.code, name: created.name, source: 'BACKFILL_STOCK_RECEIPT' },
          })
        }
      }
      const result = await repo.assignReceipts(group.ids, supplier.id)
      stats.linked += result.count
    }
  }

  return stats
}
