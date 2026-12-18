import { Prisma } from '@prisma/client'

export type InvoiceListFilterInput = {
  fromDate?: string
  toDate?: string
  search?: string
  branchId?: number
}

/**
 * Dựng `where` cho danh sách phiếu tính tiền.
 *
 * Tách khỏi repo để test được: đây là chỗ dễ sai âm thầm nhất, vì `where` sai không làm query lỗi
 * — nó chỉ trả về đúng ít hơn hoặc nhiều hơn thứ người dùng hỏi, và không ai phát hiện.
 *
 * Ba quyết định ở đây:
 *
 *  1. `toDate` được đẩy tới `23:59:59.999`. Phiếu cấp lúc 18h ngày cuối kỳ phải nằm trong kỳ; nếu
 *     dùng `new Date('2026-12-17')` (= 00:00) thì cả ngày cuối bị loại và người dùng thấy thiếu.
 *  2. `search` thử cả bốn trường người ta có trong tay: số phiếu, tên khách, SĐT, mã đơn. `#31`
 *     cũng phải khớp orderId 31 — dấu `#` là cách màn hình khác hiển thị mã đơn, người dùng sẽ
 *     chép nguyên văn.
 *  3. `orderId` chỉ được thêm khi search LÀ một số nguyên dương. Không có nhánh này thì gõ "abc"
 *     cũng sinh điều kiện `orderId: NaN`, và Prisma ném lỗi thay vì trả về rỗng.
 */
export function buildInvoiceListWhere(input: InvoiceListFilterInput): Prisma.InvoiceWhereInput {
  const where: Prisma.InvoiceWhereInput = {}

  if (input.branchId) where.branchId = input.branchId

  if (input.fromDate || input.toDate) {
    const issuedAt: Prisma.DateTimeFilter = {}
    // Ngày trần (yyyy-mm-dd) hiểu theo giờ địa phương; API nhận đúng định dạng `DatePicker` gửi.
    if (input.fromDate) issuedAt.gte = new Date(`${input.fromDate}T00:00:00`)
    if (input.toDate) issuedAt.lte = new Date(`${input.toDate}T23:59:59.999`)
    where.issuedAt = issuedAt
  }

  if (input.search) {
    // Chỉ bỏ ký tự `#` ở ĐẦU: "KH#12" là một phần số phiếu, không phải mã đơn 12.
    const numeric = Number(input.search.replace(/^#/, ''))
    where.OR = [
      { code: { contains: input.search, mode: 'insensitive' } },
      { customerName: { contains: input.search, mode: 'insensitive' } },
      { customerPhone: { contains: input.search } },
      ...(Number.isInteger(numeric) && numeric > 0 ? [{ orderId: numeric }] : []),
    ]
  }

  return where
}
