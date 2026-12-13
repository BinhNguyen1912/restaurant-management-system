import { Prisma } from '@prisma/client'
import { buildOrderLedgerLines } from './order-ledger-lines'
import { checkBalanced } from './ledger-balance'

/**
 * Dòng bút toán của 1 đơn — cam kết Σ Nợ = Σ Có trong MỌI trường hợp,
 * kể cả dữ liệu cũ bị backfill lệch (khi đó có dòng ROUNDING_ADJUSTMENT).
 */
const sum = (lines: { direction: 'DEBIT' | 'CREDIT'; amount: Prisma.Decimal }[], direction: 'DEBIT' | 'CREDIT') =>
  lines
    .filter((line) => line.direction === direction)
    .reduce((total, line) => total.add(line.amount), new Prisma.Decimal(0))

const parts = {
  grandTotal: 189000,
  subtotal: 200000,
  discountTotal: 20000,
  serviceChargeAmount: 9000,
  taxTotal: 0,
}

describe('buildOrderLedgerLines', () => {
  it('đơn có giảm giá + phí phục vụ: Nợ tiền = doanh thu + phí', () => {
    const lines = buildOrderLedgerLines(parts, 'CASH')

    expect(lines).toHaveLength(3)
    expect(lines[0]).toMatchObject({ accountCode: 'CASH', direction: 'DEBIT' })
    expect(String(lines[0].amount)).toBe('189000')
    expect(lines[1]).toMatchObject({ accountCode: 'REVENUE_FOOD', direction: 'CREDIT' })
    expect(String(lines[1].amount)).toBe('180000')
    expect(lines[2]).toMatchObject({ accountCode: 'SERVICE_CHARGE', direction: 'CREDIT' })
    expect(String(lines[2].amount)).toBe('9000')
    expect(() => checkBalanced(lines)).not.toThrow()
  })

  it('VNPay: Nợ vào tài khoản chờ về, không phải tiền mặt', () => {
    const lines = buildOrderLedgerLines(parts, 'VNPAY_CLEARING')
    expect(lines[0].accountCode).toBe('VNPAY_CLEARING')
  })

  it('có thuế thì tách ra TAX_PAYABLE, không gộp vào doanh thu', () => {
    const lines = buildOrderLedgerLines(
      { grandTotal: 204120, subtotal: 200000, discountTotal: 20000, serviceChargeAmount: 9000, taxTotal: 15120 },
      'CASH',
    )

    expect(lines.find((line) => line.accountCode === 'TAX_PAYABLE')).toMatchObject({ direction: 'CREDIT' })
    expect(() => checkBalanced(lines)).not.toThrow()
  })

  /**
   * Mục M2 #2 của kế hoạch: VAT đã gồm trong giá + có phí phục vụ thì thuế nằm rải trong CẢ hai
   * khoản. Gom hết vào tiền món làm doanh thu món hụt đúng phần VAT của phí, còn `SERVICE_CHARGE`
   * ghi khống phần đó — báo cáo lãi lỗ đọc sai cơ cấu doanh thu.
   */
  it('VAT đã gồm trong giá + có phí: chia thuế theo nguồn, không dồn lên tiền món', () => {
    const lines = buildOrderLedgerLines(
      { grandTotal: 1100, subtotal: 1000, discountTotal: 0, serviceChargeAmount: 100, taxTotal: 81, pricesIncludeTax: true },
      'CASH',
    )

    const credit = (code: string) => String(lines.find((line) => line.accountCode === code)?.amount)
    expect(credit('REVENUE_FOOD')).toBe('926') // 1.000 − 74 (VAT của món)
    expect(credit('SERVICE_CHARGE')).toBe('93') // 100 − 7 (VAT của phí)
    expect(credit('TAX_PAYABLE')).toBe('81')
    expect(() => checkBalanced(lines)).not.toThrow()
  })

  it('VAT cộng lên trên: doanh thu món và phí giữ nguyên, thuế ghi riêng', () => {
    const lines = buildOrderLedgerLines(
      { grandTotal: 1188, subtotal: 1000, discountTotal: 0, serviceChargeAmount: 100, taxTotal: 88, pricesIncludeTax: false },
      'CASH',
    )

    const credit = (code: string) => String(lines.find((line) => line.accountCode === code)?.amount)
    expect(credit('REVENUE_FOOD')).toBe('1000')
    expect(credit('SERVICE_CHARGE')).toBe('100')
    expect(credit('TAX_PAYABLE')).toBe('88')
    expect(() => checkBalanced(lines)).not.toThrow()
  })

  /**
   * Mục M2 #3: tip là nợ phải trả nhân viên, không phải doanh thu của quán và cũng không phải
   * "sai số làm tròn". Trước đây tip không được ghi dòng nào nên nó rơi vào `ROUNDING_ADJUSTMENT`
   * — tài khoản mà M2 #4 chỉ cho phép lệch tối đa 1 đồng.
   */
  it('tip ghi Có TIP_PAYABLE, không rơi vào ROUNDING_ADJUSTMENT', () => {
    const lines = buildOrderLedgerLines(
      { grandTotal: 1050, subtotal: 1000, discountTotal: 0, serviceChargeAmount: 0, taxTotal: 74, tipAmount: 50, pricesIncludeTax: true },
      'CASH',
    )

    const credit = (code: string) => String(lines.find((line) => line.accountCode === code)?.amount)
    expect(credit('REVENUE_FOOD')).toBe('926') // 1.000 − 74 VAT
    expect(credit('TAX_PAYABLE')).toBe('74')
    expect(credit('TIP_PAYABLE')).toBe('50')
    expect(lines.some((line) => line.accountCode === 'ROUNDING_ADJUSTMENT')).toBe(false)
    expect(() => checkBalanced(lines)).not.toThrow()
  })

  it('bút toán cũ không có cờ giá-đã-gồm-VAT: suy ra từ tổng, vẫn chia đúng nguồn', () => {
    // grandTotal = đúng tiền món + phí ⇒ giá đã gồm thuế
    const inclusive = buildOrderLedgerLines(
      { grandTotal: 1100, subtotal: 1000, discountTotal: 0, serviceChargeAmount: 100, taxTotal: 81 },
      'CASH',
    )
    expect(String(inclusive.find((line) => line.accountCode === 'REVENUE_FOOD')?.amount)).toBe('926')

    // grandTotal = tiền món + phí + thuế ⇒ thuế cộng lên trên
    const exclusive = buildOrderLedgerLines(
      { grandTotal: 1188, subtotal: 1000, discountTotal: 0, serviceChargeAmount: 100, taxTotal: 88 },
      'CASH',
    )
    expect(String(exclusive.find((line) => line.accountCode === 'REVENUE_FOOD')?.amount)).toBe('1000')
    expect(() => checkBalanced(exclusive)).not.toThrow()
  })

  it('lệch ≤ 1 đồng mới được ghi ROUNDING_ADJUSTMENT, lớn hơn thì chặn (M2 #4)', () => {
    // đơn khớp số: không có dòng chênh
    const exact = buildOrderLedgerLines(
      { grandTotal: 114000, subtotal: 114000, discountTotal: 0, serviceChargeAmount: 0, taxTotal: 0 },
      'CASH',
    )
    expect(() => checkBalanced(exact)).not.toThrow()
    expect(exact.some((line) => line.accountCode === 'ROUNDING_ADJUSTMENT')).toBe(false)

    // lệch đúng 1 đồng = sai số làm tròn của VND: vẫn ghi để bút toán cân
    const oneOff = buildOrderLedgerLines(
      { grandTotal: 189001, subtotal: 189000, discountTotal: 0, serviceChargeAmount: 0, taxTotal: 0 },
      'CASH',
    )
    expect(oneOff.find((line) => line.accountCode === 'ROUNDING_ADJUSTMENT')).toMatchObject({ direction: 'CREDIT' })
    expect(String(sum(oneOff, 'CREDIT'))).toBe('189001')
    expect(() => checkBalanced(oneOff)).not.toThrow()

    // lệch 19.000đ: số trên đơn không khớp nhau, không được giấu vào tài khoản làm tròn
    expect(() =>
      buildOrderLedgerLines(
        { grandTotal: 189000, subtotal: 170000, discountTotal: 0, serviceChargeAmount: 0, taxTotal: 0 },
        'CASH',
      ),
    ).toThrow('Error.LedgerRoundingTooLarge')
  })

  it('dòng 0 đồng bị bỏ (DB cấm tiền <= 0)', () => {
    const lines = buildOrderLedgerLines(
      { grandTotal: 100000, subtotal: 100000, discountTotal: 0, serviceChargeAmount: 0, taxTotal: 0 },
      'CASH',
    )
    expect(lines.some((line) => line.amount.isZero())).toBe(false)
    expect(/SERVICE_CHARGE/.test(lines.map((line) => line.accountCode).join())).toBe(false)
  })

  it('đơn 0 đồng không sinh bút toán', () => {
    expect(buildOrderLedgerLines({ ...parts, grandTotal: 0 }, 'CASH')).toHaveLength(0)
  })

  it('giảm giá lớn hơn subtotal: doanh thu về 0, bút toán vẫn cân', () => {
    // tiền món bị kẹp về 0, hoá đơn chỉ còn phí phục vụ — không sinh doanh thu âm
    const lines = buildOrderLedgerLines(
      { grandTotal: 5000, subtotal: 40000, discountTotal: 45000, serviceChargeAmount: 5000, taxTotal: 0 },
      'CASH',
    )
    expect(() => checkBalanced(lines)).not.toThrow()
    expect(lines.some((line) => line.accountCode === 'REVENUE_FOOD')).toBe(false)
    expect(String(lines[0].amount)).toBe('5000')
  })

  it('đơn có cọc: Nợ tiền mặt chỉ phần còn lại, phần cọc chuyển từ nợ khách sang doanh thu', () => {
    const lines = buildOrderLedgerLines(
      { grandTotal: 1_000_000, subtotal: 900_000, discountTotal: 0, serviceChargeAmount: 100_000, taxTotal: 0 },
      'CASH',
      { depositSettled: 300_000 },
    )

    const cash = lines.find((line) => line.accountCode === 'CASH')
    expect(cash).toMatchObject({ direction: 'DEBIT' })
    expect(String(cash?.amount)).toBe('700000')

    const deposit = lines.find((line) => line.accountCode === 'DEPOSIT_LIABILITY')
    expect(deposit).toMatchObject({ direction: 'DEBIT' })
    expect(String(deposit?.amount)).toBe('300000')

    expect(String(sum(lines, 'DEBIT'))).toBe('1000000')
    expect(String(sum(lines, 'CREDIT'))).toBe('1000000')
    expect(() => checkBalanced(lines)).not.toThrow()
  })

  it('không truyền cọc: giữ nguyên hành vi cũ, Nợ tiền mặt = grandTotal, không có DEPOSIT_LIABILITY', () => {
    const lines = buildOrderLedgerLines(
      { grandTotal: 1_000_000, subtotal: 900_000, discountTotal: 0, serviceChargeAmount: 100_000, taxTotal: 0 },
      'CASH',
    )

    expect(String(lines[0].amount)).toBe('1000000')
    expect(lines.some((line) => line.accountCode === 'DEPOSIT_LIABILITY')).toBe(false)
    expect(() => checkBalanced(lines)).not.toThrow()
  })

  it('cọc lớn hơn hoá đơn: cọc bị chặn ở grandTotal, không dòng Nợ nào vượt grandTotal, sổ vẫn cân', () => {
    const lines = buildOrderLedgerLines(
      { grandTotal: 1_000_000, subtotal: 900_000, discountTotal: 0, serviceChargeAmount: 100_000, taxTotal: 0 },
      'CASH',
      { depositSettled: 1_500_000 },
    )

    expect(lines.some((line) => line.accountCode === 'CASH')).toBe(false)
    const deposit = lines.find((line) => line.accountCode === 'DEPOSIT_LIABILITY')
    expect(deposit).toMatchObject({ direction: 'DEBIT' })
    expect(String(deposit?.amount)).toBe('1000000')

    const debits = lines.filter((line) => line.direction === 'DEBIT')
    expect(debits.every((line) => line.amount.lessThanOrEqualTo(1_000_000))).toBe(true)
    expect(String(sum(lines, 'DEBIT'))).toBe('1000000')
    expect(String(sum(lines, 'CREDIT'))).toBe('1000000')
    expect(() => checkBalanced(lines)).not.toThrow()
  })

  /*
   * Khách trả bằng chuyển khoản / ví điện tử — thường vào tài khoản CỦA NHÂN VIÊN đứng quầy, không
   * vào két và không về thẳng ngân hàng của quán.
   *
   * Trước đây chỉ có hai đường ghi sổ (CASH, VNPAY_CLEARING), và endpoint thu tiền chỉ nhận CASH,
   * nên ca này bị thu giả làm tiền mặt: sổ ghi "Nợ CASH" trong khi két không có đồng nào. Đóng ca thì
   * `expectedCash` cao hơn tiền đếm thật và hệ thống sinh khoản THIẾU QUỸ GIẢ, quy trách nhiệm cho
   * nhân viên về số tiền mà thực ra đang nằm trong tài khoản họ.
   *
   * Đúng phải là một khoản PHẢI THU từ nhân viên, đối ứng với nghiệp vụ nộp lại tiền sau đó.
   */
  it('khách trả qua tài khoản nhân viên: Nợ STAFF_RECEIVABLE, KHÔNG đụng CASH', () => {
    const lines = buildOrderLedgerLines(
      { grandTotal: 500_000, subtotal: 500_000, discountTotal: 0, serviceChargeAmount: 0, taxTotal: 0 },
      'STAFF_RECEIVABLE',
    )

    expect(lines.find((line) => line.accountCode === 'STAFF_RECEIVABLE')).toMatchObject({ direction: 'DEBIT' })
    expect(String(lines.find((line) => line.accountCode === 'STAFF_RECEIVABLE')?.amount)).toBe('500000')
    // Không có dòng CASH nào: tiền chưa vào két thì không được ghi là đã vào két.
    expect(lines.some((line) => line.accountCode === 'CASH')).toBe(false)
    expect(() => checkBalanced(lines)).not.toThrow()
  })

  it('trả qua tài khoản nhân viên + đã đặt cọc: cọc vẫn tất toán, chỉ phần còn lại vào STAFF_RECEIVABLE', () => {
    const lines = buildOrderLedgerLines(
      { grandTotal: 1_000_000, subtotal: 1_000_000, discountTotal: 0, serviceChargeAmount: 0, taxTotal: 0 },
      'STAFF_RECEIVABLE',
      { depositSettled: 300_000 },
    )

    const receivable = lines.find((line) => line.accountCode === 'STAFF_RECEIVABLE')
    const deposit = lines.find((line) => line.accountCode === 'DEPOSIT_LIABILITY')
    expect(String(receivable?.amount)).toBe('700000')
    expect(String(deposit?.amount)).toBe('300000')
    expect(lines.some((line) => line.accountCode === 'CASH')).toBe(false)
    expect(() => checkBalanced(lines)).not.toThrow()
  })
})
