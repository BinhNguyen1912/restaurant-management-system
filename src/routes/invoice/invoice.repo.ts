import { BadRequestException, Injectable } from '@nestjs/common'
import { Invoice as PrismaInvoice, Prisma } from '@prisma/client'
import { PrismaService } from '@/shared/service/prisma.service'
import { AuditLogService } from '@/shared/service/audit-log.service'
import { normalizeCustomerPhone } from '@/routes/customer/customer.identity'
import { OrderStatus, PaymentStatus } from '@/shared/constants/order.constant'
import { IssueInvoiceType, InvoiceBranchSnapshotType, InvoiceLineSnapshotType, InvoiceTaxLineType } from '@/routes/invoice/invoice.model'
import { computeOrderMoney } from '@/shared/service/order-money'
import { buildInvoiceListWhere } from '@/routes/invoice/invoice-list-query'

/**
 * Cấp phiếu tính tiền cho một đơn ĐÃ THU TIỀN.
 *
 * Bốn quyết định ở đây:
 *
 * 1. **Chỉ đơn PAID.** Phiếu tính tiền gắn với tiền đã thu; cấp trước khi thu là in một con số
 *    chưa có thật, và huỷ đơn sau đó thì phiếu đã ra khỏi cửa hàng.
 * 2. **1 đơn = 1 phiếu.** Cấp lại trả về đúng phiếu cũ (in lại), không cấp số mới — nếu không,
 *    cùng một bữa ăn có nhiều số phiếu và không đối soát được.
 * 3. **Số phiếu cấp bằng `InvoiceSequence` upsert + increment** trong transaction, không `count()+1`:
 *    hai quầy bấm cùng lúc sẽ ra cùng một số.
 * 4. **Chụp lại đầu phiếu + dòng hàng.** Đổi địa chỉ/logo chi nhánh hoặc sửa đơn về sau không làm
 *    sai phiếu đã in cho khách.
 */
@Injectable()
export class InvoiceRepo {
  constructor(
    private readonly prismaService: PrismaService,
    private readonly auditLogService: AuditLogService,
  ) {}

  /** Năm của số phiếu tính theo múi giờ chi nhánh (00:00 ngày 1/1 ở VN, không phải theo UTC) */
  private branchYear(timezone: string, now: Date): number {
    try {
      const parts = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric' }).formatToParts(now)
      const year = Number(parts.find((part) => part.type === 'year')?.value)
      return Number.isFinite(year) ? year : now.getFullYear()
    } catch {
      return now.getFullYear()
    }
  }

  async findById(id: number, branchId?: number): Promise<PrismaInvoice | null> {
    return (await this.prismaService.invoice.findFirst({
      where: { id, ...(branchId ? { branchId } : {}) },
    }))
  }

  async findByOrderId(orderId: number, branchId?: number): Promise<PrismaInvoice | null> {
    return (await this.prismaService.invoice.findFirst({
      where: { orderId, ...(branchId ? { branchId } : {}) },
    }))
  }

  /**
   * Danh sách phiếu tính tiền trong kỳ.
   *
   * Chọn cột tường minh thay vì `include` cả bản ghi: `itemsSnapshot`/`taxLines` là JSON của từng
   * món, chỉ cần khi in. Kéo chúng cho 20 dòng mỗi trang là trả về hàng trăm KB mà màn hình danh
   * sách không đọc tới.
   *
   * `search` nhận cả số phiếu, tên khách, SĐT và mã đơn: người tra cứu có trong tay cái gì thì gõ
   * cái đó, chứ không phải đoán đúng một trường.
   */
  async list(query: {
    page: number
    limit: number
    fromDate?: string
    toDate?: string
    search?: string
    branchId?: number
  }) {
    // `where` dựng ở module riêng để test được: xem `invoice-list-query.ts`.
    const where = buildInvoiceListWhere(query)

    const [data, totalItems, sums] = await Promise.all([
      this.prismaService.invoice.findMany({
        where,
        orderBy: [{ issuedAt: 'desc' }, { id: 'desc' }],
        skip: (query.page - 1) * query.limit,
        take: query.limit,
        select: {
          id: true,
          branchId: true,
          orderId: true,
          code: true,
          customerName: true,
          customerPhone: true,
          subtotal: true,
          discountTotal: true,
          serviceChargeAmount: true,
          taxTotal: true,
          tipAmount: true,
          grandTotal: true,
          currency: true,
          note: true,
          issuedAt: true,
          issuedById: true,
        },
      }),
      this.prismaService.invoice.count({ where }),
      this.prismaService.invoice.aggregate({
        where,
        _sum: { grandTotal: true, taxTotal: true },
      }),
    ])

    return {
      data,
      totalItems,
      totalPages: Math.max(1, Math.ceil(totalItems / query.limit)),
      page: query.page,
      limit: query.limit,
      totals: {
        grandTotal: sums._sum.grandTotal ?? new Prisma.Decimal(0),
        taxTotal: sums._sum.taxTotal ?? new Prisma.Decimal(0),
      },
    }
  }

  async issue({
    body,
    issuedById,
    actorRole,
    branchId,
  }: {
    body: IssueInvoiceType
    issuedById: number
    actorRole?: string | null
    branchId?: number
  }): Promise<PrismaInvoice> {
    const phone = body.customerPhone ? normalizeCustomerPhone(body.customerPhone) : null
    if (body.customerPhone && !phone) {
      throw new BadRequestException('Error.InvalidPhoneNumber')
    }

    const existing = await this.findByOrderId(body.orderId, branchId)
    if (existing) return existing

    try {
      return (await this.prismaService.$transaction(async (tx) => {
        const order = await tx.order.findFirst({
          where: { id: body.orderId, deletedAt: null, ...(branchId ? { branchId } : {}) },
          select: {
            id: true,
            status: true,
            branchId: true,
            subtotal: true,
            discountTotal: true,
            serviceChargeAmount: true,
            serviceChargeRate: true,
            taxRate: true,
            // snapshot trên đơn: phiếu phải nói đúng đơn này đã được tính VAT kiểu nào
            pricesIncludeTax: true,
            taxTotal: true,
            tipAmount: true,
            grandTotal: true,
            currency: true,
            payment: { select: { status: true } },
            items: {
              select: { productName: true, skuValue: true, quantity: true, skuPrice: true, voidedAt: true, taxRate: true },
              orderBy: { id: 'asc' },
            },
            branch: { select: { code: true, name: true, address: true, logo: true, phone: true, taxCode: true, timezone: true } },
          },
        })
        if (!order) throw new BadRequestException('Error.OrderNotFound')

        const paymentStatus = order.payment?.status
        if (order.status !== OrderStatus.PAID || (paymentStatus && paymentStatus !== PaymentStatus.SUCCESS)) {
          throw new BadRequestException('Error.InvoiceRequiresPaidOrder')
        }

        const now = new Date()
        const year = this.branchYear(order.branch?.timezone ?? 'Asia/Ho_Chi_Minh', now)
        // increment trong 1 câu upsert: nguyên tử, không cần khoá bảng
        const sequence = await tx.invoiceSequence.upsert({
          where: { branchId_year: { branchId: order.branchId, year } },
          update: { lastNumber: { increment: 1 } },
          create: { branchId: order.branchId, year, lastNumber: 1 },
        })

        const lines: InvoiceLineSnapshotType[] = order.items
          // dòng đã huỷ món không lên phiếu: khách không trả tiền cho món đó
          .filter((item) => !item.voidedAt)
          .map((item) => ({
            productName: item.productName,
            skuValue: item.skuValue,
            quantity: item.quantity,
            unitPrice: Number(item.skuPrice),
            amount: Number(new Prisma.Decimal(item.skuPrice).mul(item.quantity).toDecimalPlaces(2)),
            // mức thuế của CHÍNH dòng này: bia 10%, cơm 8% — phiếu in theo từng món
            taxRate: item.taxRate === null ? null : Number(item.taxRate),
          }))

        /**
         * Bảng VAT theo mức, tính lại từ chính dòng hàng đã chụp + các con số của đơn: mọi đầu vào
         * đều là snapshot (kể cả `taxRate` của từng dòng), nên phiếu in đúng mức của từng món mà
         * không phụ thuộc cấu hình chi nhánh hiện tại.
         */
        const taxMoney = computeOrderMoney({
          lines: order.items
            .filter((item) => !item.voidedAt)
            .map((item) => ({ price: item.skuPrice, quantity: item.quantity, taxRate: item.taxRate })),
          discountTotal: order.discountTotal,
          serviceChargeRate: order.serviceChargeRate,
          taxRate: order.taxRate,
          pricesIncludeTax: order.pricesIncludeTax,
        })

        /**
         * Σ các mức phải bằng `taxTotal` của phiếu, nếu không phiếu tự mâu thuẫn (in bảng cộng
         * không ra số tổng). Lệch nghĩa là dữ liệu đơn không còn khớp — thà in MỘT dòng theo mức
         * của đơn còn hơn in một bảng sai.
         */
        const taxLines: InvoiceTaxLineType[] = taxMoney.taxTotal.equals(new Prisma.Decimal(order.taxTotal))
          ? taxMoney.taxLines.map((group) => ({
              rate: Number(group.rate),
              base: Number(group.base),
              tax: Number(group.tax),
            }))
          : [
              {
                rate: Number(order.taxRate),
                base: Number(
                  new Prisma.Decimal(order.subtotal).minus(order.discountTotal).add(order.serviceChargeAmount),
                ),
                tax: Number(order.taxTotal),
              },
            ]

        const branchSnapshot: InvoiceBranchSnapshotType = {
          name: order.branch?.name ?? '',
          address: order.branch?.address ?? '',
          logo: order.branch?.logo ?? null,
          phone: order.branch?.phone ?? null,
          taxCode: order.branch?.taxCode ?? null,
          pricesIncludeTax: order.pricesIncludeTax,
        }

        const code = `${order.branch?.code ?? 'CN'}-${year}-${String(sequence.lastNumber).padStart(6, '0')}`

        const invoice = await tx.invoice.create({
          data: {
            branchId: order.branchId,
            orderId: order.id,
            code,
            customerName: body.customerName.trim(),
            customerPhone: phone,
            subtotal: order.subtotal,
            discountTotal: order.discountTotal,
            serviceChargeAmount: order.serviceChargeAmount,
            taxRate: order.taxRate,
            taxTotal: order.taxTotal,
            tipAmount: order.tipAmount,
            grandTotal: order.grandTotal,
            currency: order.currency,
            branchSnapshot: branchSnapshot as unknown as Prisma.InputJsonValue,
            itemsSnapshot: lines as unknown as Prisma.InputJsonValue,
            taxLines: taxLines as unknown as Prisma.InputJsonValue,
            note: body.note?.trim() || null,
            issuedAt: now,
            issuedById,
          },
        })

        await this.auditLogService.record(
          {
            actorId: issuedById,
            actorRole: actorRole ?? null,
            action: 'INVOICE_ISSUED',
            entityType: 'INVOICE',
            entityId: invoice.id,
            before: null,
            after: {
              code: invoice.code,
              orderId: order.id,
              grandTotal: invoice.grandTotal.toString(),
              lineCount: lines.length,
            },
            branchId: order.branchId,
          },
          tx,
        )

        return invoice
      }))
    } catch (error) {
      // Hai quầy bấm cùng lúc: một bên thắng unique(orderId), bên kia đọc lại phiếu vừa tạo.
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const invoice = await this.findByOrderId(body.orderId, branchId)
        if (invoice) return invoice
      }
      throw error
    }
  }
}
