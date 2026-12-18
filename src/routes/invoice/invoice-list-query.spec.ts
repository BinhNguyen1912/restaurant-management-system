import { buildInvoiceListWhere } from '@/routes/invoice/invoice-list-query'

/**
 * Bộ lọc danh sách phiếu tính tiền là chỗ sai âm thầm: `where` sai không làm query lỗi, chỉ trả về
 * ít hơn hoặc nhiều hơn thứ người dùng hỏi. Test ở đây khoá đúng ba chỗ dễ hỏng: biên ngày, dấu
 * `#`, và nhánh `orderId` chỉ bật khi search là số.
 */
describe('buildInvoiceListWhere (danh sách phiếu tính tiền)', () => {
  it('không lọc gì -> where rỗng, để repo trả toàn bộ', () => {
    expect(buildInvoiceListWhere({})).toEqual({})
  })

  it('lọc theo chi nhánh', () => {
    expect(buildInvoiceListWhere({ branchId: 3 })).toEqual({ branchId: 3 })
  })

  describe('khoảng ngày', () => {
    it('fromDate bắt đầu từ 00:00:00 của ngày đó', () => {
      const where = buildInvoiceListWhere({ fromDate: '2026-12-17' })
      expect((where.issuedAt as { gte: Date }).gte.getHours()).toBe(0)
      expect((where.issuedAt as { gte: Date }).gte.getMinutes()).toBe(0)
      expect((where.issuedAt as { gte: Date }).gte.getDate()).toBe(17)
    })

    it('toDate phủ HẾT ngày cuối — phiếu cấp 23h vẫn phải nằm trong kỳ', () => {
      const where = buildInvoiceListWhere({ toDate: '2026-12-17' })
      const lte = (where.issuedAt as { lte: Date }).lte
      expect(lte.getDate()).toBe(17)
      expect(lte.getHours()).toBe(23)
      expect(lte.getMinutes()).toBe(59)
    })

    it('chỉ có một đầu khoảng thì không sinh đầu kia', () => {
      const onlyFrom = buildInvoiceListWhere({ fromDate: '2026-12-17' })
      expect((onlyFrom.issuedAt as { lte?: Date }).lte).toBeUndefined()

      const onlyTo = buildInvoiceListWhere({ toDate: '2026-12-17' })
      expect((onlyTo.issuedAt as { gte?: Date }).gte).toBeUndefined()
    })
  })

  describe('tìm kiếm', () => {
    const orOf = (search: string) => buildInvoiceListWhere({ search }).OR as Record<string, unknown>[]

    it('luôn thử số phiếu, tên khách và SĐT', () => {
      const or = orOf('Nguyễn')
      const keys = or.map((clause) => Object.keys(clause)[0])
      expect(keys).toEqual(expect.arrayContaining(['code', 'customerName', 'customerPhone']))
    })

    it('search là số -> thêm điều kiện orderId', () => {
      const or = orOf('31')
      expect(or.some((clause) => 'orderId' in clause)).toBe(true)
      expect(or.find((clause) => 'orderId' in clause)).toEqual({ orderId: 31 })
    })

    it('có dấu # ở đầu -> vẫn hiểu là mã đơn, vì màn hình hiển thị đúng kiểu đó', () => {
      const or = orOf('#31')
      expect(or.find((clause) => 'orderId' in clause)).toEqual({ orderId: 31 })
    })

    it('dấu # nằm giữa không phải mã đơn', () => {
      const or = orOf('KH#12')
      expect(or.some((clause) => 'orderId' in clause)).toBe(false)
    })

    it('search không phải số -> KHÔNG sinh orderId: NaN (Prisma sẽ ném lỗi thay vì trả rỗng)', () => {
      const or = orOf('abc')
      expect(or.some((clause) => 'orderId' in clause)).toBe(false)
    })

    it('số 0 hoặc âm không phải mã đơn hợp lệ', () => {
      expect(orOf('0').some((clause) => 'orderId' in clause)).toBe(false)
      expect(orOf('-5').some((clause) => 'orderId' in clause)).toBe(false)
    })

    it('tìm theo số phiếu vẫn không phân biệt hoa thường', () => {
      const or = orOf('HD001')
      const codeClause = or.find((clause) => 'code' in clause) as { code: { mode: string } }
      expect(codeClause.code.mode).toBe('insensitive')
    })
  })

  it('kết hợp chi nhánh + ngày + search thành một where đầy đủ', () => {
    const where = buildInvoiceListWhere({
      branchId: 2,
      fromDate: '2026-12-01',
      toDate: '2026-12-31',
      search: '#7',
    })
    expect(where.branchId).toBe(2)
    expect(where.issuedAt).toBeDefined()
    expect(where.OR).toBeDefined()
  })
})
