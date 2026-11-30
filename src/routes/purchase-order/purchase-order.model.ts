import { moneyOutputSchema } from '@/shared/models/shared-money.model'
import { z } from 'zod'

/**
 * Đơn mua hàng & nhận hàng một phần (ticket #08, F2 đợt 2).
 *
 * Đơn chỉ đi MỘT chiều: `DRAFT → ORDERED → (PARTIALLY_RECEIVED →) RECEIVED`, và hai đường kết thúc
 * sớm: `ORDERED → CANCELLED` (chưa nhận được gì) hoặc `PARTIALLY_RECEIVED → CLOSED` (nhà cung cấp
 * giao thiếu rồi thôi — bắt buộc có lý do). Không có đường quay lại trạng thái trước: phiếu nhập đã
 * sinh là đã cộng tồn kho, "mở lại" đơn sẽ làm sổ kho và đơn nói hai chuyện khác nhau.
 */
export const PurchaseOrderStatusSchema = z.enum([
  'DRAFT',
  'ORDERED',
  'PARTIALLY_RECEIVED',
  'RECEIVED',
  'CLOSED',
  'CANCELLED',
])
export type PurchaseOrderStatusType = z.infer<typeof PurchaseOrderStatusSchema>

/** Trạng thái còn nhận hàng được — dùng chung cho repo và thông báo lỗi */
export const RECEIVABLE_STATUSES: PurchaseOrderStatusType[] = ['ORDERED', 'PARTIALLY_RECEIVED']

/**
 * Dung sai so sánh số lượng nhận.
 *
 * `quantity`/`orderedQty` là `Float` (double), nên 0.1 + 0.2 không bằng 0.3: so sánh chặt sẽ chặn
 * oan lần nhận cuối cùng ("còn 0.3 mà nhận 0.3" bị coi là thừa). 1e-6 đủ nhỏ để không nuốt một lần
 * nhận thật nào (đơn vị nhỏ nhất trong quán là gram).
 */
export const QUANTITY_EPSILON = 1e-6

export const PurchaseOrderLineInputSchema = z.object({
  ingredientId: z.coerce.number().int().positive(),
  /** số lượng ĐẶT, > 0 */
  orderedQty: z.coerce.number().positive().max(1_000_000),
  /** giá đặt cho 1 đơn vị; bỏ trống = 0 (chưa chốt giá, lần nhận sẽ ghi giá thực tế) */
  unitCost: z.coerce.number().min(0).max(1_000_000_000_000).optional(),
  note: z.string().trim().max(255).optional(),
})

export const CreatePurchaseOrderSchema = z
  .object({
    supplierId: z.coerce.number().int().positive(),
    /** ngày dự kiến hàng về */
    expectedAt: z.coerce.date().optional(),
    note: z.string().trim().max(500).optional(),
    /** `ORDERED` = gửi nhà cung cấp luôn; bỏ trống = lưu nháp, còn sửa dòng */
    status: z.enum(['DRAFT', 'ORDERED']).optional(),
    lines: z.array(PurchaseOrderLineInputSchema).min(1).max(200),
  })
  .strict()

export const UpdatePurchaseOrderSchema = z
  .object({
    supplierId: z.coerce.number().int().positive().optional(),
    expectedAt: z.coerce.date().nullable().optional(),
    note: z.string().trim().max(500).nullable().optional(),
    /** gửi lên thì THAY TOÀN BỘ dòng (đơn nháp chưa có phiếu nhập nào nên không mất dữ liệu gì) */
    lines: z.array(PurchaseOrderLineInputSchema).min(1).max(200).optional(),
  })
  .strict()

/**
 * Một đợt nhận hàng: chỉ khai dòng nào về bao nhiêu.
 *
 * `unitCost` của lần nhận là GIÁ THỰC TẾ trên hoá đơn/phiếu giao, có thể khác giá đặt; bỏ trống thì
 * lấy giá đặt của dòng. Nhà cung cấp lấy từ ĐƠN, không cho client gửi — nhận hàng cho đơn của nhà
 * cung cấp A mà ghi nhà cung cấp B thì sổ mua hàng sai ngay từ dòng đầu.
 */
export const ReceivePurchaseOrderSchema = z
  .object({
    note: z.string().trim().max(500).optional(),
    images: z.array(z.string().trim().max(500)).max(5).optional(),
    lines: z
      .array(
        z.object({
          lineId: z.coerce.number().int().positive(),
          quantity: z.coerce.number().positive().max(1_000_000),
          unitCost: z.coerce.number().min(0).max(1_000_000_000_000).optional(),
        }),
      )
      .min(1)
      .max(200),
  })
  .strict()

/** Đóng phần còn lại của đơn đã nhận một phần — bắt buộc nói lý do */
export const ClosePurchaseOrderSchema = z
  .object({
    reason: z.string().trim().min(3).max(500),
  })
  .strict()

/** Huỷ đơn chưa nhận được gì; lý do tuỳ chọn nhưng ghi lại nếu có */
export const CancelPurchaseOrderSchema = z
  .object({
    reason: z.string().trim().max(500).optional(),
  })
  .strict()

export const PurchaseOrderQuerySchema = z.object({
  status: PurchaseOrderStatusSchema.optional(),
  supplierId: z.coerce.number().int().positive().optional(),
  /** tìm theo mã đơn, tên/mã nhà cung cấp */
  search: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
})

export const PurchaseOrderParamSchema = z.object({
  id: z.coerce.number().int().positive(),
})

export const PurchaseOrderLineSchema = z.object({
  id: z.number(),
  ingredientId: z.number(),
  ingredientName: z.string(),
  unitId: z.string(),
  orderedQty: z.number(),
  receivedQty: z.number(),
  /** số còn phải giao = orderedQty − receivedQty (không bao giờ âm) */
  remainingQty: z.number(),
  unitCost: moneyOutputSchema,
  note: z.string().nullable(),
  /** số phiếu nhập đã sinh cho dòng này (nhận một phần = nhiều phiếu) */
  receiptCount: z.number(),
})

export const PurchaseOrderReceiptSchema = z.object({
  id: z.number(),
  lineId: z.number().nullable(),
  ingredientId: z.number(),
  ingredientName: z.string(),
  quantity: z.number(),
  unitCost: moneyOutputSchema,
  stockAfter: z.number(),
  note: z.string().nullable(),
  receivedAt: z.date(),
  createdByName: z.string().nullable(),
})

export const PurchaseOrderSchema = z.object({
  id: z.number(),
  code: z.string(),
  supplierId: z.number(),
  supplierCode: z.string(),
  supplierName: z.string(),
  status: PurchaseOrderStatusSchema,
  expectedAt: z.date().nullable(),
  note: z.string().nullable(),
  /** Σ(orderedQty × unitCost) — giá trị ĐẶT */
  totalAmount: moneyOutputSchema,
  /** Σ(phiếu nhập thật) — giá trị ĐÃ NHẬN, đợt 3 đối chiếu hoá đơn bằng số này */
  receivedAmount: moneyOutputSchema,
  closedReason: z.string().nullable(),
  createdAt: z.date(),
  updatedAt: z.date(),
  createdByName: z.string().nullable(),
  lines: z.array(PurchaseOrderLineSchema),
})

export const GetPurchaseOrderResSchema = z.object({
  message: z.string(),
  data: PurchaseOrderSchema.extend({
    receipts: z.array(PurchaseOrderReceiptSchema),
  }),
})

export const GetPurchaseOrdersResSchema = z.object({
  message: z.string(),
  data: z.array(PurchaseOrderSchema),
  total: z.number(),
  page: z.number(),
  limit: z.number(),
})

export type CreatePurchaseOrderType = z.infer<typeof CreatePurchaseOrderSchema>
export type UpdatePurchaseOrderType = z.infer<typeof UpdatePurchaseOrderSchema>
export type ReceivePurchaseOrderType = z.infer<typeof ReceivePurchaseOrderSchema>
export type ClosePurchaseOrderType = z.infer<typeof ClosePurchaseOrderSchema>
export type CancelPurchaseOrderType = z.infer<typeof CancelPurchaseOrderSchema>
export type PurchaseOrderQueryType = z.infer<typeof PurchaseOrderQuerySchema>
