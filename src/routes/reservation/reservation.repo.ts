import { toMoneyNumbers } from '@/shared/service/money-serializer'
import { computeDepositAmount, isAllowedDepositPercent } from '@/shared/service/deposit-policy'
import { resolveBranchIdByTableNode } from '@/shared/service/branch.resolver'
import { PrismaService } from '@/shared/service/prisma.service'
import { BadRequestException, ConflictException, Injectable } from '@nestjs/common'
import {
  PublicReservationBodyType,
  ReservationBaseQueryType,
  ReservationBodyType,
  ReservationIncludeUrlVnpayType,
  ReservationQueryType,
} from './reservation.model'
import { SharedOrdersRepo } from '@/shared/shared-repository/shared-orders.repo'
import { CreateNewOrderType } from '@/shared/models/shared-order.model'
import { depositKind as depositKindConstant, reservationStatus, reservationStatusType } from '@/shared/constants/reservation.constant'
import { VnPayService } from '@/shared/service/vnpay.service'
import { Request } from 'express'
import { ReservationType } from '@/shared/models/shared-reservation.model'
import { generateForVnp_TxnRef } from '@/shared/helper'
import { TypeToOrderStatus } from '@/shared/constants/order.constant'
import { TableStatus } from '@/shared/constants/table.constant'
import { Prisma, Reservation, ReservationStatus } from '@prisma/client'
import { AuditLogService } from '@/shared/service/audit-log.service'
import {
  releaseTableIfNoOtherHolder,
  releasesReservedTable,
  reservationAction,
  reservationActionType,
} from './reservation-state'
import {
  PUBLIC_SERVICE_WINDOW,
  reservationOverlapRange,
  reservationSlotHoldingStatuses,
  reservationSlotMinutes,
  reservationSlotWindow,
} from './reservation-slot'
import { SharedTableNodeRepo } from '@/shared/shared-repository/shared-tableNode.repo'
import { TableNodeNotFoundException, reservationSlotTakenException } from './reservation.error'
import { depositExitTreatment } from './reservation-deposit'
import { LedgerPostingService } from '@/shared/service/ledger-posting.service'
import { CustomerRepo } from '@/routes/customer/customer.repo'
import { normalizeCustomerPhone } from '@/routes/customer/customer.identity'
import { CONSENT_POLICY_VERSION, currentConsents } from '@/routes/customer/customer.consent-policy'

@Injectable()
export class ReservationRepo {
  constructor(
    private readonly prismaService: PrismaService,
    private readonly sharedOrderRepo: SharedOrdersRepo,
    private readonly vnpayService: VnPayService,
    private readonly sharedTableNodeRepo: SharedTableNodeRepo,
    private readonly customerRepo: CustomerRepo,
    private readonly auditLogService: AuditLogService,
    private readonly ledgerPosting: LedgerPostingService,
  ) {}

  /**
   * Hồ sơ khách của lượt đặt bàn — tạo/gộp ngay trong transaction của caller.
   *
   * SĐT không chuẩn hoá được (khách gõ "0901", "abc") thì trả `null` chứ không ném lỗi: mất một
   * hồ sơ CRM là thiếu số liệu, còn chặn luồng đặt bàn vì ô SĐT gõ xấu là hỏng việc kinh doanh.
   */
  private async resolveCustomerId(
    tx: Prisma.TransactionClient | PrismaService,
    input: { phone: string; name: string; userId: number | null; marketingConsent?: boolean },
  ): Promise<number | null> {
    const phone = normalizeCustomerPhone(input.phone)
    if (!phone) return null
    const customerId = await this.customerRepo.upsertProfile(tx, { phone, name: input.name, userId: input.userId })
    await this.recordMarketingConsent(tx, customerId, input.marketingConsent, input.userId)
    return customerId
  }

  /**
   * Ghi nhận đồng ý nhận ưu đãi ngay lúc thu SĐT (NĐ 13/2023: đồng ý theo từng mục đích).
   *
   * Chỉ ghi khi khách ĐÃ ĐƯỢC HỎI (`marketingConsent !== undefined`) và câu trả lời KHÁC lần trước —
   * không tự ghi "đồng ý" thay khách, và không sinh một dòng mỗi lần đặt bàn.
   */
  private async recordMarketingConsent(
    tx: Prisma.TransactionClient | PrismaService,
    customerId: number,
    marketingConsent: boolean | undefined,
    actorId: number | null,
  ): Promise<void> {
    if (marketingConsent === undefined) return
    const current = currentConsents(await this.customerRepo.consents(customerId, tx)).find(
      (state) => state.purpose === 'MARKETING',
    )
    if (current && current.granted === marketingConsent && !current.stale) return
    await this.customerRepo.appendConsent(
      {
        customerId,
        purpose: 'MARKETING',
        version: CONSENT_POLICY_VERSION,
        granted: marketingConsent,
        note: 'Ghi nhận khi đặt bàn',
        createdById: actorId,
      },
      tx,
    )
  }

  private async calculatePreOrderTotal(preOrderItems: CreateNewOrderType): Promise<{
    totalSku: number
    skus: {
      id: number
      price: number
      product: {
        name: string
      }
    }[]
  } | null> {
    if (!preOrderItems || preOrderItems.length === 0) {
      return null
    }
    try {
      const skuIds = preOrderItems.map((item) => item.skuId)
      const skus = await this.prismaService.sKU.findMany({
        where: {
          id: {
            in: skuIds,
          },
        },
        select: {
          id: true,
          price: true,
          product: {
            select: {
              name: true,
            },
          },
        },
      })

      // Gia SKU la Decimal: giu Decimal khi tinh tien coc de khong sai so lam tron
      const skusPriceMap = new Map<number, Prisma.Decimal>(skus.map((item) => [item.id, new Prisma.Decimal(item.price)]))

      const missingSkus = preOrderItems.filter((item) => !skusPriceMap.has(item.skuId))
      if (missingSkus.length > 0) {
        throw new Error(`SKU not found: ${missingSkus.map((item) => item.skuId).join(', ')}`)
      }

      const totalSku = preOrderItems
        .reduce(
          (sum, item) => sum.add((skusPriceMap.get(item.skuId) ?? new Prisma.Decimal(0)).mul(item.quantity)),
          new Prisma.Decimal(0),
        )
        .toDecimalPlaces(2)
        .toNumber()

      return {
        totalSku,
        skus: toMoneyNumbers(skus),
      }
    } catch (error) {
      console.error('Error in calculatePreOrderTotal:', error)
      throw error
    }
  }
  /**
   * Bàn có tồn tại và có dùng được không — chỉ những thứ KHÔNG phụ thuộc giờ.
   *
   * `RESERVED` và `OCCUPIED` không còn chặn ở đây: chúng nói "hiện tại" của cái bàn, còn một lượt
   * đặt bàn nói về một khung giờ cụ thể — bàn đang có khách trưa vẫn phải đặt được cho tối nay, và
   * bàn có lượt tuần sau vẫn phải nhận được lượt khác ở khung giờ khác.
   *
   * Bán đúng khung giờ đang diễn ra thì API không tạo được (`ReservationSchema` chỉ nhận giờ tương
   * lai), nhưng đặt bàn cho **vài phút nữa** trong lúc bàn đang có khách thì vẫn được — và đó là
   * chủ ý: cờ `OCCUPIED` không nói khi nào khách đứng lên, nên chặn là đoán thay lễ tân. Trước #02
   * chỗ này chặn mọi lượt trên bàn đang có khách; bỏ chặn đó thuộc vé này, không phải bỏ sót.
   */
  async ValidateTable(tableNodeId: number) {
    const table = await this.sharedTableNodeRepo.GetTableNodeById(tableNodeId)
    if (!table) {
      throw TableNodeNotFoundException
    }
    this.assertTableUsable(table)
    return table
  }

  /** Trạng thái bàn mà không khung giờ nào cứu được: đang ẩn hoặc đang sửa chữa. */
  private assertTableUsable(table: { name: string; status: string }) {
    if (table.status == 'HIDE' || table.status == 'OUT_OF_SERVICE') {
      throw new BadRequestException(`Bàn ${table.name} đã bị ẩn hoặc đang sửa chữa. Vui lòng chọn bàn khác`)
    }
  }

  /**
   * Khoá dòng cái bàn cho tới hết transaction và trả về trạng thái THẬT của nó lúc đã khoá.
   *
   * Đây là chỗ thật sự chặn đua: đọc "trống" bằng một câu SELECT rồi INSERT là không đủ, vì hai
   * transaction cùng đọc thấy trống rồi cùng ghi. Khoá dòng bàn bắt hai request cùng bàn xếp hàng,
   * nên request thứ hai đọc thấy lượt của request thứ nhất; hai bàn khác nhau khoá hai dòng khác
   * nhau nên không chờ nhau.
   *
   * `FOR UPDATE` trên một dòng không tồn tại thì khoá không có gì và hai request cùng đi tiếp, nên
   * phải kiểm sự tồn tại ở đây (lúc đã khoá), chứ không tin kết quả đọc trước transaction. Cách này
   * dựa vào mức cô lập mặc định READ COMMITTED của Postgres — đã ghim tường minh ở hai chỗ
   * `$transaction` của lượt đặt bàn, đổi sang REPEATABLE READ là mất tác dụng.
   *
   * Chọn khoá dòng thay vì exclusion constraint của Postgres vì bảng đã có 83 cặp lượt chồng lấn
   * lịch sử (dữ liệu dev thật): tạo constraint sẽ đòi xoá hoặc bịa lại giờ của những lượt đã xảy ra.
   * Đổi lại, đường tạo lượt trong ứng dụng chỉ có một (`createNewReservation`); seed demo và e2e
   * ghi thẳng bằng prisma nên nằm ngoài luật này.
   */
  private async lockTableNode(
    tx: Prisma.TransactionClient,
    tableNodeId: number,
  ): Promise<{ id: number; name: string; status: string }> {
    const [table] = await tx.$queryRaw<{ id: number; name: string; status: string }[]>`
      SELECT "id", "name", "status"::text AS status FROM "TableNode"
      WHERE "id" = ${tableNodeId} AND "deletedAt" IS NULL
      FOR UPDATE`
    if (!table) throw TableNodeNotFoundException
    this.assertTableUsable(table)
    return table
  }

  /** Khung giờ này đã có lượt khác giữ bàn chưa. Chỉ gọi sau `lockTableNode`, trong cùng transaction. */
  private async assertReservationSlotFree(
    tx: Prisma.TransactionClient,
    { table, reservationTime }: { table: { id: number; name: string }; reservationTime: Date },
  ) {
    const conflict = await tx.reservation.findFirst({
      where: {
        tableNodeId: table.id,
        deletedAt: null,
        status: { in: reservationSlotHoldingStatuses as ReservationStatus[] },
        reservationTime: reservationOverlapRange(reservationTime),
      },
      orderBy: { reservationTime: 'asc' },
      select: { reservationTime: true },
    })
    if (!conflict) return

    const held = reservationSlotWindow(conflict.reservationTime)
    throw reservationSlotTakenException({
      tableNodeId: table.id,
      tableName: table.name,
      conflictFrom: held.start.toISOString(),
      conflictTo: held.end.toISOString(),
    })
  }

    async createNewReservation({
    body,
    userId,
    req,
  }: {
    body: ReservationBodyType
    userId: number
    req: Request
  }): Promise<ReservationIncludeUrlVnpayType | ReservationType> {
    const {
      hasPreOrder,
      customerPhone,
      guestCount,
      preOrderItems,
      tableNodeId,
      depositPercent,
      reservationTime,
      customerName,
      note,
      marketingConsent,
      depositKind = depositKindConstant.SECURITY,
    } = body

    try {
      let preOrderTotal = 0
      const table = await this.ValidateTable(tableNodeId)
      if (hasPreOrder && preOrderItems.length > 0) {
        console.log('hasPreOrder', hasPreOrder)

        const calculation = await this.calculatePreOrderTotal(preOrderItems)
        if (!calculation) {
          throw new Error('Error')
        }
        // Mức cọc lạ (ví dụ 40%) không được zod chặn, nên phải chặn ở đây: computeDepositAmount
        // ném lỗi thường và biến thành 500 thay vì 400.
        if (!isAllowedDepositPercent(depositPercent)) {
          throw new BadRequestException(`Mức cọc phải là 30, 50, 70 hoặc 100%, nhận ${depositPercent ?? 0}%`)
        }
        // Tiền cọc server luôn tự tính từ %cọc × giá trị món đặt trước. Client không gửi số tiền cọc,
        // nên Payment.amount, số VNPay thu và bút toán quyết toán cọc luôn là cùng một số.
        const expectedDeposit = computeDepositAmount(calculation.totalSku, depositPercent!)
        preOrderTotal = calculation.totalSku
        const result = await this.prismaService.$transaction(
          async (tx) => {
            // Khoá bàn TRƯỚC khi đọc lịch (ticket #02): hai request cùng bàn cùng giờ phải xếp hàng,
            // người sau nhận 409 thay vì cả hai cùng ghi.
            const lockedTable = await this.lockTableNode(tx, tableNodeId)
            await this.assertReservationSlotFree(tx, {
              table: lockedTable,
              reservationTime: new Date(reservationTime),
            })
            // Reservation gan voi 1 ban cu the -> chi nhanh lay tu ban (ADR 0001 D4)
            const branchId = await resolveBranchIdByTableNode(tx, tableNodeId)
            // Hồ sơ khách tạo TRƯỚC lượt đặt bàn, trong cùng transaction: không có khách mồ côi và
            // reservation luôn trỏ được tới người đã đặt.
            const customerId = await this.resolveCustomerId(tx, {
              phone: customerPhone,
              name: customerName,
              userId,
              marketingConsent,
            })
            const newReservation = await tx.reservation.create({
              data: {
                branchId,
                customerPhone,
                customerName,
                customerId,
                guestCount,
                depositAmount: expectedDeposit,
                depositPercent,
                depositKind,
                createdById: userId,
                userId,
                tableNodeId,
                note,
                hasPreOrder,
                status: reservationStatus.PENDING,
                reservationTime: new Date(reservationTime),
              },
            })

            const order = await this.sharedOrderRepo.CreateOrdersForUser({
              orderItems: preOrderItems,
              tableNodeId,
              reservationId: newReservation.id,
              userId,
              createdById: userId,
              depositAmount: expectedDeposit,
              tx,
            })

            const processedOrderId = generateForVnp_TxnRef({
              type: TypeToOrderStatus.RESERVATION,
              userId,
            })
            // Vo hieu hoa intent cu con treo cua chinh don nay, roi chot so tien coc phai thu
            await tx.paymentIntent.updateMany({
              where: {
                provider: 'vnpay',
                status: 'PENDING',
                orderIds: { hasSome: order?.id ? [order.id] : [] },
              },
              data: { status: 'VOID', consumedAt: new Date() },
            })
            await tx.paymentIntent.create({
              data: {
                provider: 'vnpay',
                reference: processedOrderId,
                amount: new Prisma.Decimal(expectedDeposit),
                orderIds: order?.id ? [order.id] : [],
                payload: { type: TypeToOrderStatus.RESERVATION, userId, reservationId: newReservation.id },
              },
            })
            const urlVnPay = await this.vnpayService.createUrlVnpay({
              amount: expectedDeposit,
              req,
              processedOrderId: processedOrderId,
            })

            return {
              reservation: newReservation,
              urlVnPay: urlVnPay,
            }
          },
          // Khoá dòng chỉ chặn được đua ở READ COMMITTED: dưới REPEATABLE READ, câu đọc lịch sau khi
          // chờ khoá vẫn thấy ảnh chụp cũ và hai request cùng lọt. Ghim tường minh thay vì tin vào
          // mặc định của Postgres.
          { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
        )
        return result
      }
      // Nhánh không đặt trước: cả lượt đặt bàn nằm trong MỘT transaction để giữ khoá bàn (ticket
      // #02) — khoá chỉ nhả ở cuối transaction, nên request thứ hai đọc thấy lượt của request thứ
      // nhất thay vì cùng đọc "trống".
      return await this.prismaService.$transaction(
        async (tx) => {
          const lockedTable = await this.lockTableNode(tx, tableNodeId)
          await this.assertReservationSlotFree(tx, {
            table: lockedTable,
            reservationTime: new Date(reservationTime),
          })
          const customerId = await this.resolveCustomerId(tx, {
            phone: customerPhone,
            name: customerName,
            userId,
            marketingConsent,
          })
          const newReservation = await tx.reservation.create({
            data: {
              branchId: await resolveBranchIdByTableNode(tx as any, tableNodeId),
              customerPhone,
              customerName,
              customerId,
              guestCount,
              depositAmount: null,
              depositPercent: null,
              depositKind,
              createdById: userId,
              userId,
              tableNodeId,
              note,
              hasPreOrder,
              status: reservationStatus.PENDING,
              reservationTime: new Date(reservationTime),
            },
          })
          // Cờ bàn chỉ đổi khi bàn đang TRỐNG: một lượt đặt cho khung giờ khác không được xoá dấu "đang
          // có khách" khỏi bản đồ, nếu không phục vụ tại chỗ mất dấu bàn đang ngồi.
          await tx.tableNode.updateMany({
            where: { id: tableNodeId, deletedAt: null, status: TableStatus.AVAILABLE },
            data: { status: TableStatus.RESERVED },
          })
          return newReservation
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
      )
    } catch (error) {
      console.log('[ERROR.RESER-REPO]', error)

      throw error
    }
  }

  /**
   * Khách vãng lai tự đặt bàn từ website công khai (POST /public/reservation).
   *
   * Khác `createNewReservation` ở đúng một điểm: khách **không** chọn bàn, vì họ không biết sơ đồ
   * bàn và cũng không được thấy sơ đồ đó (api công khai không trả vị trí/token bàn). Server tự xếp
   * bàn: đủ chỗ cho số khách, chưa bị ẩn/hỏng, và khung giờ còn trống.
   *
   * Dùng lại nguyên `lockTableNode` + `assertReservationSlotFree` của luồng nhân viên thay vì viết
   * lại: đó là chỗ duy nhất thật sự chặn đua (khoá dòng bàn + READ COMMITTED). Viết bản thứ hai là
   * tạo ra đường thứ hai có thể quên khoá.
   *
   * Trả `null` khi không còn bàn nào phù hợp — người gọi đổi thành 409 kèm danh sách khung giờ còn
   * trống, để khách chọn giờ khác thay vì đọc "lỗi hệ thống".
   */
  async createPublicReservation({
    body,
    req,
  }: {
    body: PublicReservationBodyType
    req: Request
  }): Promise<Reservation | null> {
    const { branchId, guestCount, customerName, customerPhone, reservationTime, note, marketingConsent } = body
    const start = new Date(reservationTime)

    return await this.prismaService.$transaction(
      async (tx) => {
        // Ứng viên: bàn của chi nhánh, đủ chỗ, không ẩn/hỏng. Sắp theo số ghế TĂNG dần để giữ bàn
        // lớn cho đoàn đông — khách 2 người không nên chiếm bàn 12 chỗ còn trống cho đoàn 10.
        const candidates = await tx.tableNode.findMany({
          where: {
            branchId,
            deletedAt: null,
            seats: { gte: guestCount },
            status: { notIn: [TableStatus.HIDE, TableStatus.OUT_OF_SERVICE] },
          },
          select: { id: true },
          orderBy: [{ seats: 'asc' }, { id: 'asc' }],
        })
        if (candidates.length === 0) return null

        let tableNodeId: number | null = null
        for (const candidate of candidates) {
          // `lockTableNode` ném lỗi khi bàn không dùng được; ở đây đã lọc trước nên chỉ cần bắt
          // trường hợp bị ẩn giữa hai bước, còn bàn đang kín giờ là chuyện bình thường — thử bàn kế.
          try {
            const locked = await this.lockTableNode(tx, candidate.id)
            await this.assertReservationSlotFree(tx, { table: locked, reservationTime: start })
            tableNodeId = candidate.id
            break
          } catch (error) {
            if (error instanceof ConflictException) continue
            throw error
          }
        }
        if (tableNodeId === null) return null

        // `userId` rỗng: khách chưa có tài khoản. Hồ sơ CRM vẫn được tạo/gộp theo SĐT (resolveCustomerId
        // nhận userId null) nên khách quay lại vẫn được nhận ra.
        const customerId = await this.resolveCustomerId(tx, {
          phone: customerPhone,
          name: customerName,
          userId: null,
          marketingConsent,
        })

        const created = await tx.reservation.create({
          data: {
            branchId,
            customerPhone,
            customerName,
            customerId,
            guestCount,
            depositAmount: null,
            depositPercent: null,
            depositKind: depositKindConstant.SECURITY,
            userId: null,
            createdById: undefined,
            tableNodeId,
            note,
            // Khách công khai không đặt trước món: không có bước thanh toán cọc, và đơn đặt trước
            // cần chọn món + tính tiền — nằm ngoài phạm vi form công khai.
            hasPreOrder: false,
            status: reservationStatus.PENDING,
            reservationTime: start,
          },
        })
        await tx.tableNode.updateMany({
          where: { id: tableNodeId, deletedAt: null, status: TableStatus.AVAILABLE },
          data: { status: TableStatus.RESERVED },
        })
        return created
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
    )
  }

  /**
   * Các khung giờ còn bàn cho một chi nhánh trong một ngày (GET /public/reservation/availability).
   *
   * Trả theo khung `reservationSlotMinutes` của quán để FE không tự bịa bước nhảy 30/60 phút: khách
   * chọn 19:15 trong khi bếp xếp lượt theo 2 giờ là chuyện phải chặn ở đây, không phải ở lễ tân.
   *
   * `remaining` = số bàn còn trống ở khung đó. Không trả id bàn: khách không chọn bàn.
   *
   * Hai lỗi đã sửa ở đây, cả hai đều nhìn thấy được trên trang đặt bàn thật:
   *
   *  1. **Giờ mở cửa.** Trước đây sinh khung suốt 24 giờ, nên khách được mời đặt 01:00, 03:00,
   *     05:00 — những giờ quán không mở. Khung giờ phải nằm trong giờ phục vụ; `PUBLIC_SERVICE_WINDOW`
   *     là hằng số của nghiệp vụ nhà hàng, không phải của từng chi nhánh (schema `Branch` không có
   *     cột giờ mở/đóng). Khi nào có cột đó thì thay hằng số này bằng dữ liệu chi nhánh.
   *  2. **Mốc ngày.** `new Date(`${date}T00:00:00.000Z`)` là nửa đêm **UTC**, không phải nửa đêm giờ
   *     Việt Nam: ở GMT+7 nó ứng với 07:00 sáng, nên "ngày 12" thực chất là 07:00 ngày 12 →
   *     07:00 ngày 13. Khách chọn thứ Bảy nhận được cả khung giờ rạng sáng Chủ nhật. Ở đây dựng
   *     mốc theo giờ địa phương rồi mới cộng từng khung.
   */
  async listPublicAvailability({
    branchId,
    date,
    guestCount,
  }: {
    branchId: number
    date: string
    guestCount: number
  }): Promise<{ start: string; remaining: number }[]> {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date)
    if (!match) throw new BadRequestException(`Ngày không hợp lệ: ${date}`)
    const [, year, month, day] = match.map(Number)
    // Tháng trong JS bắt đầu từ 0. Giờ địa phương của server (VN) — đúng ngày khách chọn.
    const dayStart = new Date(year, month - 1, day, 0, 0, 0, 0)
    if (Number.isNaN(dayStart.getTime())) throw new BadRequestException(`Ngày không hợp lệ: ${date}`)
    const dayEnd = new Date(dayStart.getTime() + 24 * 60 * 60 * 1000)

    const tables = await this.prismaService.tableNode.findMany({
      where: {
        branchId,
        deletedAt: null,
        seats: { gte: guestCount },
        status: { notIn: [TableStatus.HIDE, TableStatus.OUT_OF_SERVICE] },
      },
      select: { id: true },
    })
    if (tables.length === 0) return []
    const tableIds = tables.map((table) => table.id)

    const held = await this.prismaService.reservation.findMany({
      where: {
        tableNodeId: { in: tableIds },
        deletedAt: null,
        status: { in: reservationSlotHoldingStatuses as ReservationStatus[] },
        reservationTime: { gte: new Date(dayStart.getTime() - reservationSlotMinutes * 60_000), lt: dayEnd },
      },
      select: { tableNodeId: true, reservationTime: true },
    })

    const now = new Date()
    const slots: { start: string; remaining: number }[] = []
    for (let at = dayStart.getTime(); at < dayEnd.getTime(); at += reservationSlotMinutes * 60_000) {
      const slotStart = new Date(at)
      if (slotStart <= now) continue
      // Chỉ những khung mà quán thực sự nhận khách (xem `PUBLIC_SERVICE_WINDOW`).
      //
      // So cả giờ KẾT THÚC bằng mốc tuyệt đối, không bằng `getHours()`: khung 22:00 + 2h = 00:00
      // hôm sau, và `getHours()` trả 0 chứ không phải 24 —so sánh `> closeHour` sẽ cho lọt đúng
      // khung vượt giờ đóng. Gặp 00:00 thì ngày của `slotEnd` đã sang ngày khác, nên chỉ cần so
      // ngày là đủ phân biệt.
      const slotEnd = new Date(slotStart.getTime() + reservationSlotMinutes * 60_000)
      const closeAt = new Date(
        slotStart.getFullYear(),
        slotStart.getMonth(),
        slotStart.getDate(),
        PUBLIC_SERVICE_WINDOW.closeHour,
        0,
        0,
        0,
      )
      if (
        slotStart.getHours() < PUBLIC_SERVICE_WINDOW.openHour ||
        slotEnd.getTime() > closeAt.getTime()
      )
        continue
      const { gt, lt } = reservationOverlapRange(slotStart)
      const busy = new Set(
        held
          .filter((row) => row.reservationTime > gt && row.reservationTime < lt)
          .map((row) => row.tableNodeId),
      )
      const remaining = tableIds.length - busy.size
      if (remaining > 0) slots.push({ start: slotStart.toISOString(), remaining })
    }
    return slots
  }

  /**
   * Lượt đặt bàn trong phạm vi được xem. `branchId` = undefined ⇒ ADMIN xem mọi chi nhánh; có id ⇒
   * chỉ chi nhánh đó, nên lượt của chi nhánh khác trả `null` (rồi thành 404) thay vì lộ sự tồn tại.
   */
  async findByIdInBranch(id: number, branchId?: number) {
    return this.prismaService.reservation.findFirst({
      where: { id, deletedAt: null, ...(branchId ? { branchId } : {}) },
    })
  }

  /**
   * Ghi một lần chuyển trạng thái — đổi trạng thái, nhả bàn khi khách không tới/bị huỷ, và ghi
   * nhật ký trong CÙNG một transaction: rollback thì không có chuyện "trạng thái cũ nhưng nhật ký
   * bảo đã đổi".
   *
   * Điều kiện `status = trạng thái đã đọc` là chốt chặn đua: hai request cùng bấm "khách vào bàn"
   * thì chỉ một cái ghi được, cái sau nhận 0 dòng ⇒ caller trả 409. Nhờ vậy `check_in_time` chỉ
   * được ghi một lần, không phải bằng cách hy vọng.
   *
   * Trả `null` khi không còn đúng trạng thái cũ (người khác vừa đổi trước).
   */
  async applyTransition({
    reservation,
    action,
    next,
    actor,
  }: {
    reservation: Pick<
      Reservation,
      'id' | 'status' | 'tableNodeId' | 'branchId' | 'check_in_time' | 'depositKind' | 'depositAmount'
    >
    action: reservationActionType
    next: reservationStatusType
    actor: { userId: number; roleName?: string | null }
  }): Promise<ReservationType | null> {
    const data: Prisma.ReservationUncheckedUpdateManyInput = {
      status: next as ReservationStatus,
      updatedById: actor.userId,
    }
    // `check_in_time` là mốc khách thực sự ngồi vào bàn: ghi lần đầu, không ghi đè lần sau
    const checkInTime =
      action === reservationAction.CHECK_IN && !reservation.check_in_time ? new Date() : null
    if (checkInTime) data.check_in_time = checkInTime

    return this.prismaService.$transaction(async (tx) => {
      const written = await tx.reservation.updateMany({
        where: { id: reservation.id, status: reservation.status as ReservationStatus, deletedAt: null },
        data,
      })
      if (written.count === 0) return null

      // Không tới / huỷ ⇒ bàn đang bị giữ cho lượt này phải về trống, nếu không bàn chết vĩnh viễn.
      // Chỉ nhả khi bàn ĐANG là RESERVED: bàn đã có khách ngồi (OCCUPIED) thì việc đóng bàn là của
      // luồng bàn (table-node), không phải của lượt đặt bàn.
      if (releasesReservedTable(next)) {
        await releaseTableIfNoOtherHolder(tx, {
          tableNodeId: reservation.tableNodeId,
          releasingReservationId: reservation.id,
        })
      }

      const updated = await tx.reservation.findUniqueOrThrow({ where: { id: reservation.id } })

      // Tiền cọc đi theo đúng lần chuyển này (ticket #03): huỷ / không tới với cọc bảo đảm là phạt
      // cọc, với cọc trả trước là hoàn tiền. Nằm trong cùng transaction nên không có cảnh trạng
      // thái đã đổi mà sổ chưa ghi — hoặc ngược lại.
      await this.settleDepositOnExit(tx, { reservation, status: next })

      await this.auditLogService.record(
        {
          actorId: actor.userId,
          actorRole: actor.roleName ?? null,
          action: 'RESERVATION_STATUS_CHANGED',
          entityType: 'RESERVATION',
          entityId: reservation.id,
          before: { status: reservation.status },
          after: { status: next, ...(checkInTime ? { checkInTime: checkInTime.toISOString() } : {}) },
          branchId: reservation.branchId,
        },
        tx,
      )

      return updated
    })
  }

  /**
   * Ghi sổ phần tiền cọc khi lượt đặt bàn kết thúc xấu (ticket #03).
   *
   * Luật *cách ghi* nằm ở `reservation-deposit.ts` (thuần, có test riêng); *bao nhiêu* thì đọc từ
   * sổ cái — cọc đã tất toán vào hoá đơn thì số dư bằng 0 và không có bút toán nào được ghi, nên
   * không thể phạt/hoàn hai lần cho một khoản tiền.
   */
  private async settleDepositOnExit(
    tx: Prisma.TransactionClient,
    {
      reservation,
      status,
    }: {
      reservation: Pick<Reservation, 'id' | 'branchId' | 'depositKind'>
      status: reservationStatusType
    },
  ) {
    const treatment = depositExitTreatment({
      status,
      kind: reservation.depositKind,
    })
    if (treatment === 'NONE') return

    const input = { reservationId: reservation.id, branchId: reservation.branchId }
    if (treatment === 'FORFEIT') {
      await this.ledgerPosting.forfeitReservationDeposit(input, tx)
      return
    }
    await this.ledgerPosting.refundReservationDeposit(
      { ...input, reason: 'Hoàn cọc vì lượt đặt bàn bị huỷ hoặc khách không tới' },
      tx,
    )
  }

  async list(query: ReservationQueryType, where: Prisma.ReservationWhereInput) {
    const { limit, page, orderBy, orderDirection } = query
    const skip = (page - 1) * limit
    const take = limit
    const [data, total] = await Promise.all([
      this.prismaService.reservation.findMany({
        where,
        skip,
        take,
        // Không truyền `orderBy` xuống thì database trả thứ tự tuỳ ý, và màn hình lễ tân hiện danh
        // sách lộn xộn dù dữ liệu đúng (ticket #04). Mặc định giữ nguyên thứ tự cũ của đường khách.
        orderBy: { [orderBy ?? 'createdAt']: orderDirection ?? 'desc' },
        include: {
          tableNode: {
            select: {
              area: {
                select: {
                  id: true,
                  name: true,
                },
              },
              name: true,
              status: true,
              seats: true,
            },
          },
          user: {
            select: {
              email: true,
              name: true,
              id: true,
              avatar: true,
            },
          },
          orders: {
            include: {
              items: true,
              products: true,
            },
          },
        },
      }),
      this.prismaService.reservation.count({
        where,
      }),
    ])
    return {
      data: toMoneyNumbers(data),
      total,
      page,
      limit,
    }
  }
}
