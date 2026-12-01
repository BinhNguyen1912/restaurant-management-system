import { z } from 'zod'

import { moneyOutputSchema } from '@/shared/models/shared-money.model'

/**
 * Tách hoá đơn của một bàn (ticket #05, F4).
 *
 * Hoá đơn = TẬP đơn còn mở của khách đang ngồi, vì mỗi lượt gọi món là một `Order`. Nhưng đơn vị
 * ghi sổ và in phiếu vẫn là từng đơn, nên mỗi phần tách mang phân bổ tiền THEO TỪNG ĐƠN.
 */

export const SplitItemSelectionSchema = z.object({
  /** `ProductSKUSnapshot.id` của dòng món (không phải `skuId`: hai lượt gọi cùng một món là hai dòng) */
  itemId: z.coerce.number().int().positive(),
  quantity: z.coerce.number().int().min(1),
})

export const SplitSelectionSchema = z.object({
  orderId: z.coerce.number().int().positive(),
  items: z.array(SplitItemSelectionSchema).min(1).max(200),
})

export const CreateOrderSplitSchema = z
  .object({
    /** khách đang ngồi — hoá đơn là các đơn còn mở của khách này */
    guestId: z.coerce.number().int().positive(),
    mode: z.enum(['BY_ITEMS', 'BY_GUESTS']),
    /** tách theo số khách: 2..50 */
    partCount: z.coerce.number().int().min(2).max(50).optional(),
    /**
     * tách theo món: mỗi phần là một lần chọn; món KHÔNG chọn tự dồn vào phần cuối, nên khách không
     * bao giờ còn món chưa ai trả sau khi thu đủ các phần.
     */
    selections: z.array(SplitSelectionSchema).min(1).max(49).optional(),
  })
  .superRefine((value, ctx) => {
    if (value.mode === 'BY_GUESTS' && value.partCount === undefined) {
      ctx.addIssue({ code: 'custom', path: ['partCount'], message: 'Error.SplitPartCountInvalid' })
    }
    if (value.mode === 'BY_ITEMS' && value.selections === undefined) {
      ctx.addIssue({ code: 'custom', path: ['selections'], message: 'Error.SplitNoSelection' })
    }
  })

export const OrderSplitParamSchema = z.object({ id: z.coerce.number().int().positive() })

export const OrderSplitPartParamSchema = z.object({
  id: z.coerce.number().int().positive(),
  partIndex: z.coerce.number().int().min(1),
})

export const PaySplitPartSchema = z.object({
  note: z.string().trim().max(255).optional(),
})

/** Dòng món của một phần — chụp lại tên/giá lúc tách, in phiếu sau không phụ thuộc menu đã đổi */
export const SplitAllocationLineSchema = z.object({
  itemId: z.number().int().positive(),
  productName: z.string(),
  skuValue: z.string(),
  quantity: z.number().int(),
  unitPrice: moneyOutputSchema,
  amount: moneyOutputSchema,
})

export const SplitAllocationSchema = z.object({
  orderId: z.number().int().positive(),
  subtotal: moneyOutputSchema,
  discountTotal: moneyOutputSchema,
  serviceChargeAmount: moneyOutputSchema,
  taxTotal: moneyOutputSchema,
  grandTotal: moneyOutputSchema,
  /** `null` = chia đều theo khách: tiền không quy được về món nào */
  lines: z.array(SplitAllocationLineSchema).nullable(),
})

export const OrderSplitPartSchema = z.object({
  id: z.number().int().positive(),
  partIndex: z.number().int().positive(),
  amount: moneyOutputSchema,
  status: z.enum(['PENDING', 'PAID']),
  paidAt: z.date().nullable(),
  allocations: z.array(SplitAllocationSchema),
  /** Payment đã tạo khi thu phần này — mỗi đơn một dòng */
  paymentRefs: z.array(z.object({ orderId: z.number().int(), paymentId: z.number().int() })).nullable(),
})

export const OrderSplitSchema = z.object({
  id: z.number().int().positive(),
  branchId: z.number().int(),
  guestId: z.number().int().nullable(),
  mode: z.enum(['BY_ITEMS', 'BY_GUESTS']),
  partCount: z.number().int(),
  totalAmount: moneyOutputSchema,
  status: z.enum(['OPEN', 'COMPLETED', 'CANCELLED']),
  createdAt: z.date(),
  completedAt: z.date().nullable(),
  parts: z.array(OrderSplitPartSchema),
})

/** "Hoá đơn của khách đã tách chưa" — null là CHƯA tách (không phải lỗi), nên phải bọc trong object:
 * serializer của route không nhận body null. */
export const GuestOpenOrderSplitSchema = z.object({ split: OrderSplitSchema.nullable() })

/** Phiếu in cho MỘT phần — chứng từ nội bộ, không phải hoá đơn điện tử */
export const SplitPartReceiptSchema = z.object({
  /** số chứng từ của phần: `<mã chi nhánh>-SPLIT-<id>-<phần>` */
  code: z.string(),
  issuedAt: z.date(),
  branch: z.object({
    name: z.string(),
    address: z.string(),
    phone: z.string().nullable(),
    logo: z.string().nullable(),
  }),
  guestName: z.string().nullable(),
  partIndex: z.number().int().positive(),
  partCount: z.number().int(),
  amount: moneyOutputSchema,
  allocations: z.array(SplitAllocationSchema),
})

export type CreateOrderSplitType = z.infer<typeof CreateOrderSplitSchema>
