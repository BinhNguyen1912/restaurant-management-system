import { Injectable, Logger } from '@nestjs/common'
import { Prisma } from '@prisma/client'
import { PrismaService } from '@/shared/service/prisma.service'

/**
 * Nhật ký thao tác nhạy cảm (ticket #10 / ADR 0001 D9).
 *
 * Quy tắc:
 *  - **append-only**: chỉ có `record()`, không có update/delete ở bất kỳ đâu. Sửa được nhật ký
 *    thì nó không còn là bằng chứng.
 *  - truyền `tx` khi ghi trong transaction nghiệp vụ: huỷ đơn rollback thì audit cũng rollback,
 *    không có chuyện "đơn không huỷ nhưng nhật ký bảo đã huỷ".
 *  - lỗi ghi audit **không được nuốt** khi đi kèm transaction (ném ra để rollback). Với log
 *    "best-effort" bên ngoài transaction thì chỉ log lỗi, không làm hỏng nghiệp vụ.
 */

/**
 * Danh sách action của nhật ký — NGUỒN SỰ THẬT DUY NHẤT.
 *
 * `AuditActionSchema` trong `audit-log.model.ts` (schema TRẢ VỀ của `/audit-logs`) suy ra từ mảng
 * này. Trước đây là hai danh sách song song (union TS ở đây + enum zod ở model) và chúng đã lệch
 * nhau: 8 action đã ghi vào DB nhưng không có trong enum, nên chỉ cần MỘT dòng như vậy là cả
 * endpoint `/audit-logs` ném lỗi serialize — trang nhật ký chết đúng lúc cần xem ai đã huỷ món.
 *
 * Thêm action mới: thêm vào mảng này + một migration `ALTER TYPE "AuditAction" ADD VALUE`.
 */
export const AUDIT_ACTIONS = [
  'ORDER_CANCELLED',
  // khách đổi bàn: chỗ ngồi đổi nhưng tiền của đơn không đổi — vẫn phải biết ai chuyển, từ bàn nào
  'ORDER_TABLE_TRANSFERRED',
  // gộp đơn: một đơn bị huỷ và món dồn sang đơn khác — phải biết đơn nào nuốt đơn nào
  'ORDER_MERGED',
  // huỷ MỘT MÓN của đơn đang mở (khác huỷ cả đơn): động vào tiền của hoá đơn nên phải có dấu
  'ORDER_ITEM_VOIDED',
  // gửi bếp / đổi trạng thái bếp: ai báo bếp, bếp ai làm xong — món ra chậm thì phải truy được
  'KITCHEN_ITEM_SENT',
  'KITCHEN_ITEM_STATUS_CHANGED',
  // phục vụ đã bưng món ra bàn: mốc chốt đơn `COMPLETED`, khác mốc "bếp xong" ở trên
  'ORDER_SERVED',
  // gửi chiến dịch quảng cáo: ghi phân khúc + SỐ người nhận, không ghi SĐT từng người
  'CAMPAIGN_SENT',
  'ORDER_DISCOUNT_CHANGED',
  'ORDER_PRICE_CHANGED',
  'PRODUCT_PRICE_CHANGED',
  'PAYMENT_REFUNDED',
  // cấp phiếu tính tiền cho khách: số phiếu đã cấp không được cấp lại cho đơn khác
  'INVOICE_ISSUED',
  // thay đổi QUYỀN TRUY CẬP: cấp/thu hồi quyền, đổi vai trò hoặc chi nhánh của tài khoản
  'ROLE_PERMISSIONS_CHANGED',
  'ROLE_CREATED',
  'ROLE_DELETED',
  'USER_ACCESS_CHANGED',
  // nhập hàng: tồn kho tăng, có ảnh bằng chứng
  'STOCK_RECEIVED',
  // đăng nhập sai quá ngưỡng => tài khoản bị khoá tạm (prod-readiness §0.2 #3)
  'LOGIN_LOCKED',
  // trừ điểm khách để giảm giá một hoá đơn (động vào tiền của khách nên phải giải trình được)
  'POINTS_REDEEMED',
  // ghi nhận/rút đồng ý xử lý dữ liệu cá nhân của khách (NĐ 13/2023/NĐ-CP)
  'CONSENT_RECORDED',
  // ẩn danh hoá hồ sơ khách đã hết thời hạn lưu / theo yêu cầu của khách
  'CUSTOMER_ANONYMIZED',
  // sửa ghi chú chăm sóc của hồ sơ khách — before/after chỉ ghi ĐỘ DÀI, không ghi nội dung
  'CUSTOMER_NOTE_UPDATED',
  // bật/tắt 2FA của một tài khoản (NĐ 13/2023 Điều 26). Tắt được 2FA là tắt luôn rào chắn, nên
  // việc tắt cũng phải để lại dấu như việc bật
  'TWO_FACTOR_ENABLED',
  'TWO_FACTOR_DISABLED',
  // xoá 2FA của một tài khoản bởi người vận hành khi người dùng mất thiết bị. Không có đường
  // này thì "mất điện thoại" = "mất tài khoản", và lời giải duy nhất còn lại là sửa DB bằng tay
  'TWO_FACTOR_RESET',
  // đổi danh mục tài khoản kế toán (§M2 #6): loại tài khoản quyết định cách đọc số dư của MỌI dòng
  // đã ghi, nên thay đổi danh mục phải giải trình được như thay đổi quyền
  'LEDGER_ACCOUNT_CREATED',
  'LEDGER_ACCOUNT_UPDATED',
  'LEDGER_ACCOUNT_DELETED',
  // đổi trạng thái lượt đặt bàn (lễ tân xác nhận / khách vào bàn / khách không tới / hoàn tất /
  // huỷ) — trạng thái quyết định chuyện gì xảy ra với tiền cọc, nên phải biết ai đổi, từ đâu sang đâu
  'RESERVATION_STATUS_CHANGED',
  // tách hoá đơn (ticket #05): tạo kế hoạch chia và thu từng phần — mỗi phần là một lần tiền vào,
  // nên phải biết ai tách, chia mấy phần, ai thu phần nào
  'ORDER_SPLIT_CREATED',
  'ORDER_SPLIT_PART_PAID',
  'ORDER_SPLIT_COMPLETED',
  // danh mục nhà cung cấp (ticket #07): phiếu nhập và (đợt 3) công nợ phải trả dựa vào danh mục này,
  // nên tạo/đổi tên/xoá một nhà cung cấp phải để lại dấu như đổi danh mục tài khoản kế toán
  'SUPPLIER_CREATED',
  'SUPPLIER_UPDATED',
  'SUPPLIER_DEACTIVATED',
  'SUPPLIER_DELETED',
  // đơn mua hàng (ticket #08): đặt hàng với nhà cung cấp là cam kết tiền, nhận hàng là tiền đã thành
  // hàng trong kho — cả hai phải truy được ai làm, đợt nào, bao nhiêu
  'PURCHASE_ORDER_CREATED',
  'PURCHASE_ORDER_UPDATED',
  'PURCHASE_ORDER_CONFIRMED',
  'PURCHASE_ORDER_RECEIVED',
  'PURCHASE_ORDER_CANCELLED',
  'PURCHASE_ORDER_CLOSED',
] as const

export type AuditActionType = (typeof AUDIT_ACTIONS)[number]

/** Loại đối tượng của một dòng nhật ký — cùng lý do "một nguồn" với `AUDIT_ACTIONS`. */
export const AUDIT_ENTITY_TYPES = [
  'ORDER',
  'INVOICE',
  'PRODUCT',
  'SKU',
  'PAYMENT',
  'ROLE',
  'USER',
  'INGREDIENT',
  'LEDGER_ACCOUNT',
  'RESERVATION',
  'ORDER_SPLIT',
  'SUPPLIER',
  'PURCHASE_ORDER',
  'CAMPAIGN',
] as const

export type AuditEntityTypeValue = (typeof AUDIT_ENTITY_TYPES)[number]
  | 'CUSTOMER'

export type RecordAuditInput = {
  actorId?: number | null
  actorRole?: string | null
  action: AuditActionType
  entityType: AuditEntityTypeValue
  entityId: number
  before?: Prisma.InputJsonValue | null
  after?: Prisma.InputJsonValue | null
  reason?: string | null
  branchId?: number | null
}

/** hành động mà lý do là BẮT BUỘC (không có lý do thì không giải trình được gì) */
const REASON_REQUIRED: AuditActionType[] = ['ORDER_CANCELLED', 'PAYMENT_REFUNDED']

@Injectable()
export class AuditLogService {
  private readonly logger = new Logger(AuditLogService.name)

  constructor(private readonly prismaService: PrismaService) {}

  /**
   * Ghi 1 dòng nhật ký.
   * @param tx transaction hiện tại (khi cần audit "cùng sống cùng chết" với nghiệp vụ)
   */
  async record(input: RecordAuditInput, tx?: Prisma.TransactionClient) {
    if (REASON_REQUIRED.includes(input.action) && !input.reason?.trim()) {
      // Lập trình viên quên truyền lý do: ném lỗi ngay tại chỗ gọi, đừng ghi nhật ký vô nghĩa
      throw new Error(`Audit "${input.action}" bắt buộc có reason`)
    }

    const client = tx ?? this.prismaService
    return client.auditLog.create({
      data: {
        actorId: input.actorId ?? null,
        actorRole: input.actorRole ?? null,
        action: input.action,
        entityType: input.entityType,
        entityId: input.entityId,
        before: input.before ?? Prisma.JsonNull,
        after: input.after ?? Prisma.JsonNull,
        reason: input.reason?.trim() || null,
        branchId: input.branchId ?? null,
      },
    })
  }

  /**
   * Ghi ngoài transaction và KHÔNG làm hỏng nghiệp vụ nếu lỗi (trường hợp log bổ sung,
   * ví dụ đổi giá sản phẩm — mất 1 dòng log không đáng để chặn việc bán hàng).
   */
  async recordSafe(input: RecordAuditInput) {
    try {
      return await this.record(input)
    } catch (error: any) {
      this.logger.error(`Không ghi được audit ${input.action} ${input.entityType}#${input.entityId}: ${error?.message ?? error}`)
      return null
    }
  }
}
