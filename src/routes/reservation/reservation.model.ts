import { reservationStatus } from '@/shared/constants/reservation.constant'
import { PaginationQuerySchema } from '@/shared/models/request.model'
import { OrderItemSchema } from '@/shared/models/shared-order.model'
import { ReservationSchema } from '@/shared/models/shared-reservation.model'
import { isAllowedDepositPercent } from '@/shared/service/deposit-policy'
import { normalizeCustomerPhone } from '@/routes/customer/customer.identity'
import z from 'zod'

export const reservationBodySchema = ReservationSchema.pick({
  customerName: true,
  customerPhone: true,
  tableNodeId: true,
  guestCount: true,
  depositPercent: true,
  reservationTime: true,
  note: true,
}).extend({
  /**
   * Khách có đồng ý nhận ưu đãi không, hỏi lúc đặt bàn (NĐ 13/2023 — đồng ý theo từng mục đích).
   *
   * KHÔNG gửi = chưa hỏi khách ⇒ không ghi gì. `false` cũng là thông tin phải lưu: đừng hỏi lại
   * mỗi lần khách đặt bàn.
   */
  marketingConsent: z.boolean().optional(),
  /**
   * Bản chất khoản cọc (xem depositKind trong reservation.constant.ts). Không gửi = `SECURITY`,
   * tức cọc bảo đảm: khách bỏ đơn thì mất cọc, khoản đó là phạt cọc chứ không phải doanh thu.
   * Chỉ chọn `PREPAYMENT` khi tiền cọc thực chất là trả trước tiền dịch vụ (phải xuất hoá đơn).
   */
  depositKind: z.enum(['SECURITY', 'PREPAYMENT']).optional(),
})
  .extend({
    hasPreOrder: z.boolean(),
    preOrderItems: z.array(OrderItemSchema),
  })
  // Tiền cọc server luôn tự tính từ depositPercent; client không gửi depositAmount, nên số tiền
  // không thể đi vòng qua Payment.amount và bút toán quyết toán cọc.
  .superRefine(({ hasPreOrder, depositPercent, preOrderItems }, cx) => {
    if (hasPreOrder == false && depositPercent != null && depositPercent !== 0) {
      cx.addIssue({
        code: 'custom',
        message: 'Chỉ được phép nhập depositPercent khi hasPreOrder = true',
      })
    }
    if (hasPreOrder == true && (!preOrderItems || preOrderItems.length === 0)) {
      cx.addIssue({
        code: 'custom',
        message: 'Phải có ít nhất 1 món trong preOrderItems khi hasPreOrder = true',
      })
    }
    if (hasPreOrder == true && !isAllowedDepositPercent(depositPercent)) {
      cx.addIssue({
        code: 'custom',
        message: 'Cần phải thanh toán cọc trước khi đặt chỗ: depositPercent phải là 30, 50, 70 hoặc 100%',
      })
    }
  })
export const reservationIncludeUrlVnpaySchema = z.object({
  reservation: ReservationSchema,
  urlVnPay: z.string(),
})

export const ReservationBaseQuerySchema = PaginationQuerySchema.extend({
  date: z.string().optional(),
  fromDate: z.string().optional(),
  toDate: z.string().optional(),
  status: z
    .enum([
      reservationStatus.CANCELLED,
      reservationStatus.CHECKED_IN,
      reservationStatus.COMPLETED,
      reservationStatus.NO_SHOW,
      reservationStatus.CONFIRMED,
      reservationStatus.PENDING,
      // Đã cọc là trạng thái phổ biến nhất của một lượt đặt bàn có đặt món trước; thiếu nó thì màn
      // hình lễ tân không lọc được đúng nhóm khách đã trả tiền (ticket #04).
      reservationStatus.DEPOSITED,
    ])
    .optional(),

  search: z.string().optional(),
})

export const StaffReservationQuerySchema = ReservationBaseQuerySchema.extend({
  userId: z.coerce.number().optional(),
  customerPhone: z.string().optional(),
  tableNodeId: z.coerce.number().optional(),
  includeSensitive: z.boolean().default(false),
  /** chi nhánh lễ tân đang xem; người không phải ADMIN luôn bị ép về chi nhánh của mình */
  branchId: z.coerce.number().optional(),
  /** danh sách lễ tân sắp theo giờ khách tới, không theo thứ tự ghi */
  orderBy: z.enum(['createdAt', 'id', 'reservationTime']).optional(),
})

export const ReservationQuerySchema = z.union([ReservationBaseQuerySchema, StaffReservationQuerySchema])

export const reservationQuerySchema = PaginationQuerySchema.extend({})
export const ReservationUnionSchema = z.union([ReservationSchema, reservationIncludeUrlVnpaySchema])

/** `:id` của một lượt đặt bàn (dùng cho các route chuyển trạng thái) */
export const ReservationParamsSchema = z.object({
  id: z.coerce.number(),
})
export type ReservationParamsType = z.infer<typeof ReservationParamsSchema>
export type ReservationBodyType = z.infer<typeof reservationBodySchema>

/**
 * Đặt bàn từ website công khai — khách vãng lai, không có tài khoản.
 *
 * Khác `reservationBodySchema` ở ba điểm, đều có lý do:
 *  - **không** có `tableNodeId`: khách không biết sơ đồ bàn và API công khai không được để họ thấy
 *    (kèm toạ độ/token bàn). Server tự xếp bàn ở `createPublicReservation`.
 *  - **không** có `hasPreOrder`/`preOrderItems`/`depositPercent`: đặt trước món cần chọn SKU + bước
 *    thanh toán cọc, tức phải có phiên đăng nhập và luồng VNPay — nằm ngoài phạm vi form công khai.
 *    Lượt công khai vì thế luôn `hasPreOrder: false`, tiến thẳng vào trạng thái PENDING.
 *  - có `branchId`: chi nhánh suy từ bàn ở luồng nhân viên, còn ở đây khách chọn chi nhánh trước khi
 *    hệ thống chọn bàn.
 */
export const publicReservationBodySchema = z.object({
  branchId: z.coerce.number().int().positive(),
  customerName: z.string().trim().min(1).max(100),
  /**
   * SĐT bắt buộc và phải chuẩn hoá được: đây là kênh liên hệ duy nhất khi khách không có tài khoản,
   * và nó cũng là khoá gộp hồ sơ CRM. Luồng nhân viên cho phép SĐT xấu (lễ tân gõ nhanh vẫn phải
   * nhận khách); ở đây thì chặn sớm để khách sửa, thay vì nhận một lượt không liên lạc được.
   */
  customerPhone: z
    .string()
    .trim()
    .min(1)
    .max(20)
    .refine((value) => normalizeCustomerPhone(value) !== null, {
      message: 'Số điện thoại không hợp lệ',
    }),
  guestCount: z.coerce.number().int().min(1).max(50),
  reservationTime: z.coerce.date().superRefine((data, ctx) => {
    if (new Date(data) < new Date()) {
      ctx.addIssue({ code: 'custom', message: 'Thời gian đặt bàn phải lớn hơn thời điểm hiện tại' })
    }
  }),
  note: z.string().trim().max(500).optional(),
  /** Khách có đồng ý nhận ưu đãi không — không gửi = chưa hỏi, không ghi gì (NĐ 13/2023). */
  marketingConsent: z.boolean().optional(),
})
export type PublicReservationBodyType = z.infer<typeof publicReservationBodySchema>

/**
 * Kết quả tra khung giờ còn bàn. Chỉ trả giờ + số bàn còn trống: khách không chọn bàn nên không có
 * id/toạ độ nào được lộ, tránh dò được sơ đồ và sức chứa của quán.
 */
export const publicAvailabilityQuerySchema = z.object({
  branchId: z.coerce.number().int().positive(),
  /** YYYY-MM-DD (ngày khách muốn tới) */
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Ngày phải có dạng YYYY-MM-DD'),
  guestCount: z.coerce.number().int().min(1).max(50),
})
export type PublicAvailabilityQueryType = z.infer<typeof publicAvailabilityQuerySchema>

/** Một lượt đặt bàn công khai đã tạo — chỉ những gì khách cần đọc lại. */
export const publicReservationResSchema = z.object({
  id: z.number(),
  customerName: z.string(),
  customerPhone: z.string(),
  guestCount: z.number(),
  reservationTime: z.date(),
  status: z.string(),
  note: z.string().nullable(),
  branchId: z.number(),
})
export type PublicReservationResType = z.infer<typeof publicReservationResSchema>
export type ReservationIncludeUrlVnpayType = z.infer<typeof reservationIncludeUrlVnpaySchema>
export type ReservationBaseQueryType = z.infer<typeof ReservationBaseQuerySchema>
export type StaffReservationQueryType = z.infer<typeof StaffReservationQuerySchema>
export type ReservationQueryType = z.infer<typeof ReservationQuerySchema>
