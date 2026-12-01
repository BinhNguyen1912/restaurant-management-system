import { moneyOutputSchema } from '@/shared/models/shared-money.model'
import { z } from 'zod'

/**
 * Nhà cung cấp (ticket #07, F2.1).
 *
 * Trước đây mỗi phiếu nhập gõ tay một chuỗi tên nhà cung cấp. Cùng một nhà cung cấp gõ ba kiểu là
 * ba nhà cung cấp khác nhau: không tra được lịch sử mua, không có công nợ, không báo cáo được.
 * Danh mục này là thứ để phiếu nhập trỏ vào.
 */

/**
 * Mã: A-Z, 0-9, `_`, `-`. Báo cáo và phiếu nhập tham chiếu bằng mã nên mã phải gõ được bằng máy.
 * Không bắt buộc khi tạo — để trống thì hệ thống cấp `NCC001`, `NCC002`… (người bán hàng không phải
 * nghĩ ra mã khi đang nhận hàng).
 */
export const SupplierCodeSchema = z
  .string()
  .trim()
  .regex(/^[A-Z0-9][A-Z0-9_-]{1,49}$/, 'Mã chỉ gồm A-Z, 0-9, _ và -, bắt đầu bằng chữ hoặc số')

/**
 * Chuẩn hoá tên để so trùng: gộp khoảng trắng, bỏ khoảng trắng đầu/cuối, không phân biệt hoa thường.
 * Dùng chung cho tạo mới, backfill và tra cứu — nếu mỗi chỗ chuẩn hoá một kiểu thì lại sinh trùng.
 */
export const normalizeSupplierName = (name: string) => name.trim().replace(/\s+/g, ' ').toLowerCase()

export const SupplierSchema = z.object({
  id: z.number(),
  code: z.string(),
  name: z.string(),
  phone: z.string().nullable(),
  taxCode: z.string().nullable(),
  note: z.string().nullable(),
  /** dương = quán còn nợ nhà cung cấp; âm = đã trả trước */
  openingBalance: moneyOutputSchema,
  isActive: z.boolean(),
  createdAt: z.date(),
  updatedAt: z.date(),
  /** số phiếu nhập đã gắn — dùng để biết có xoá được không và NCC nào đang thật sự có giao dịch */
  receiptCount: z.number(),
  lastReceivedAt: z.date().nullable(),
})

export const CreateSupplierSchema = z
  .object({
    code: SupplierCodeSchema.optional(),
    name: z.string().trim().min(1).max(255),
    phone: z.string().trim().max(30).optional(),
    taxCode: z.string().trim().max(30).optional(),
    note: z.string().trim().max(500).optional(),
    /** công nợ đầu kỳ — cho phép âm (đã trả trước cho NCC) */
    openingBalance: z.coerce.number().min(-1_000_000_000_000).max(1_000_000_000_000).optional(),
    isActive: z.boolean().optional(),
  })
  .strict()

export const UpdateSupplierSchema = z
  .object({
    name: z.string().trim().min(1).max(255).optional(),
    /** `null` = xoá trắng; không gửi = giữ nguyên */
    phone: z.string().trim().max(30).nullable().optional(),
    taxCode: z.string().trim().max(30).nullable().optional(),
    note: z.string().trim().max(500).nullable().optional(),
    openingBalance: z.coerce.number().min(-1_000_000_000_000).max(1_000_000_000_000).optional(),
    isActive: z.boolean().optional(),
  })
  .strict()

export const SupplierQuerySchema = z.object({
  search: z.string().trim().optional(),
  /**
   * Nhận CẢ `?isActive=true` (chuỗi) và `true` (boolean): pipe validate của app ép chuỗi query thành
   * JSON, nên `z.enum(['true','false'])` một mình sẽ trả 422 cho chính URL mà FE gửi (lượt bấm thật
   * bắt được: hộp nhập hàng không có nhà cung cấp nào để chọn).
   */
  isActive: z
    .union([z.boolean(), z.enum(['true', 'false'])])
    .optional()
    .transform((value) => (value === undefined ? undefined : typeof value === 'boolean' ? value : value === 'true')),
})

export const SupplierParamSchema = z.object({
  id: z.coerce.number().int().positive(),
})

export const GetSuppliersResSchema = z.object({
  message: z.string(),
  data: z.array(SupplierSchema),
})

export const GetSupplierResSchema = z.object({
  message: z.string(),
  data: SupplierSchema,
})

export type SupplierType = z.infer<typeof SupplierSchema>
export type CreateSupplierType = z.infer<typeof CreateSupplierSchema>
export type UpdateSupplierType = z.infer<typeof UpdateSupplierSchema>
export type SupplierQueryType = z.infer<typeof SupplierQuerySchema>
export type SupplierActorType = { userId: number; roleName: string }
export type GetSuppliersResType = z.infer<typeof GetSuppliersResSchema>
