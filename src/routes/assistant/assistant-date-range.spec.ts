import {
  CAPABILITY_PATTERN,
  GREETING_PATTERN,
  HELP_GENERIC_PATTERN,
  HOW_TO_PATTERN,
  METRIC_PATTERN,
  WRITE_PATTERN,
  resolveHelpTopic,
  resolveRange,
  todayIn,
  MAX_RANGE_DAYS,
} from './assistant-date-range'

const TODAY = '2026-12-07'

/**
 * Ba lỗi người dùng báo trên trình duyệt, mỗi lỗi một nhóm test:
 *  - "hôm nay có bao nhiêu đơn hàng" → trả "hỏi lại ngày", vì model không đổi được "hôm nay".
 *  - "7 tuần vừa qua" → bị coi là vượt 31 ngày và hỏi lại thay vì nêu rõ giới hạn.
 *  - "alo" → nhận câu "yêu cầu này chưa thuộc các công cụ được cấp".
 *
 * Test ở đây khoá phần TẤT ĐỊNH (không gọi model), nên chúng chạy nhanh và không phụ thuộc
 * Mistral trả lời gì hôm đó.
 */
describe('todayIn', () => {
  it('trả ngày theo múi giờ nghiệp vụ, không theo TZ tiến trình', () => {
    // 2026-12-07T18:30Z = 2026-12-08 01:30 giờ VN → phải là ngày 08.
    const instant = new Date('2026-12-07T18:30:00Z')
    expect(todayIn('Asia/Ho_Chi_Minh', instant)).toBe('2026-12-08')
    expect(todayIn('UTC', instant)).toBe('2026-12-07')
  })
})

describe('resolveRange — mốc tương đối', () => {
  it.each([
    ['hôm nay có bao nhiêu đơn hàng', '2026-12-07', '2026-12-07'],
    ['Hôm nay doanh thu bao nhiêu', '2026-12-07', '2026-12-07'],
    ['doanh thu hôm qua', '2026-12-06', '2026-12-06'],
    ['hom qua ban duoc bao nhieu', '2026-12-06', '2026-12-06'],
    ['tuần này bán được bao nhiêu', '2026-12-07', '2026-12-07'], // 07/12/2026 là Thứ Hai
    ['tháng trước doanh thu', '2026-11-01', '2026-11-30'],
  ])('%s → %s..%s', (message, from, to) => {
    const result = resolveRange(message, TODAY)
    expect(result?.range).toMatchObject({ fromDate: from, toDate: to })
    expect(result?.tooWide).toBeUndefined()
  })

  it('hiểu "N tuần vừa qua" là khoảng 7N ngày, không phải 7 tuần = 1 ngày', () => {
    const result = resolveRange('7 tuần vừa qua', TODAY)
    // 7 tuần = 49 ngày > 31 → phải là tooWide, KHÔNG được im lặng cắt còn 31.
    expect(result?.tooWide).toMatchObject({ fromDate: '2026-10-20', toDate: '2026-12-07' })
    expect(result?.range).toBeUndefined()
  })

  it('nhận số viết bằng chữ', () => {
    expect(resolveRange('ba ngày gần đây', TODAY)?.range).toMatchObject({
      fromDate: '2026-12-05',
      toDate: '2026-12-07',
    })
  })

  it('30 ngày vẫn trong giới hạn, 31 ngày cũng vậy', () => {
    expect(resolveRange('30 ngày vừa qua', TODAY)?.range?.fromDate).toBe('2026-11-08')
    expect(resolveRange('31 ngày vừa qua', TODAY)?.range?.fromDate).toBe('2026-11-07')
    expect(resolveRange('32 ngày vừa qua', TODAY)?.tooWide?.fromDate).toBe('2026-11-06')
    expect(MAX_RANGE_DAYS).toBe(31)
  })
})

describe('resolveRange — ngày viết tay', () => {
  it.each([
    ['doanh thu từ 30/11 đến 04/12', '2026-11-30', '2026-12-04'],
    ['từ 30/11/2026 tới 4/12/2026', '2026-11-30', '2026-12-04'],
    ['ngày 2/12 doanh thu', '2026-12-02', '2026-12-02'],
    ['01-12-2026 đến 03-12-2026', '2026-12-01', '2026-12-03'],
  ])('%s', (message, from, to) => {
    expect(resolveRange(message, TODAY)?.range).toMatchObject({ fromDate: from, toDate: to })
  })

  it('bỏ trống năm thì lấy năm hiện tại', () => {
    expect(resolveRange('từ 1/12 đến 5/12', TODAY)?.range).toMatchObject({
      fromDate: '2026-12-01',
      toDate: '2026-12-05',
    })
  })

  it('từ chối ngày không tồn tại thay vì tự sửa', () => {
    expect(resolveRange('từ 31/02 đến 05/03', TODAY)).toBeNull()
  })

  it('khoảng viết tay quá dài cũng là tooWide', () => {
    expect(resolveRange('từ 01/10 đến 30/11', TODAY)?.tooWide).toBeTruthy()
  })

  it('trả null khi câu không nêu kỳ nào (để service hỏi lại)', () => {
    expect(resolveRange('doanh thu bao nhiêu', TODAY)).toBeNull()
    expect(resolveRange('top món bán chạy', TODAY)).toBeNull()
  })
})

describe('nhận diện ý định không cần model', () => {
  it.each(['alo', 'Alo', 'chào', 'Hello', 'hi', 'bot ơi', 'có ai không', 'xin chào'])(
    '"%s" là lời chào, không phải yêu cầu không hỗ trợ',
    (message) => {
      expect(GREETING_PATTERN.test(message.trim())).toBe(true)
    },
  )

  it('câu hỏi về số liệu KHÔNG bị nhận thành lời chào', () => {
    for (const message of ['chào, doanh thu hôm nay bao nhiêu', 'hi, top món tháng này']) {
      expect(GREETING_PATTERN.test(message.trim())).toBe(false)
      expect(METRIC_PATTERN.test(message)).toBe(true)
    }
  })

  it.each(['trợ lý này làm được gì', 'bạn là ai', 'có chức năng gì'])('"%s" là hỏi năng lực', (message) =>
    expect(CAPABILITY_PATTERN.test(message)).toBe(true),
  )

  /*
   * "hướng dẫn chuyển bàn" và "cách dùng hệ thống" TỪNG được coi là câu hỏi năng lực, và đó là lỗi:
   * câu đầu phải trả về hướng dẫn chuyển bàn (lỗi người dùng báo với "hướng dẫn nhập hàng"), câu sau
   * là hỏi chung nên đi nhánh capabilities. Tách ra để khoá đúng hành vi mới.
   */
  it('"hướng dẫn chuyển bàn" là chủ đề chuyển bàn, không phải năng lực', () => {
    expect(CAPABILITY_PATTERN.test('hướng dẫn chuyển bàn')).toBe(false)
    expect(resolveHelpTopic('hướng dẫn chuyển bàn')).toBe('transfer_table')
  })

  it('"cách dùng hệ thống" là hỏi chung, không nêu chủ đề', () => {
    expect(CAPABILITY_PATTERN.test('cách dùng hệ thống')).toBe(false)
    expect(HELP_GENERIC_PATTERN.test('cách dùng hệ thống')).toBe(true)
    expect(resolveHelpTopic('cách dùng hệ thống')).toBeNull()
  })

  it.each(['tạo đơn cho khách', 'tạo đơn hàng', 'huỷ đơn 5', 'hoàn tiền', 'thu tiền bàn 3'])(
    '"%s" là thao tác ghi',
    (message) => expect(WRITE_PATTERN.test(message)).toBe(true),
  )

  /*
   * Ngược lại: câu HỎI CÁCH LÀM không được chặn. Đây là lỗi đã xảy ra khi mở rộng pattern quá tay —
   * "Làm sao chuyển bàn?" bị coi là lệnh ghi nên trả "yêu cầu này chưa thuộc công cụ", trong khi
   * câu trả lời đúng đã có sẵn trong `HELP.transfer_table`.
   */
  it.each(['làm sao chuyển bàn', 'chuyển bàn thế nào', 'hướng dẫn chuyển bàn cho tôi'])(
    '"%s" là câu hỏi hướng dẫn, KHÔNG phải lệnh ghi',
    (message) => expect(WRITE_PATTERN.test(message)).toBe(false),
  )

  it('câu vừa có số liệu vừa có động từ ghi thì KHÔNG bị coi là thao tác ghi', () => {
    // "đơn hàng" chứa "đơn" nên nếu chỉ khớp WRITE_PATTERN sẽ bị chặn nhầm.
    const message = 'hôm nay có bao nhiêu đơn hàng'
    expect(METRIC_PATTERN.test(message)).toBe(true)
    expect(WRITE_PATTERN.test(message) && !METRIC_PATTERN.test(message)).toBe(false)
  })
})

describe('Phase 1: phân loại ý định — lỗi "hướng dẫn nhập hàng"', () => {
  it('KHÔNG coi "hướng dẫn" trần là câu hỏi năng lực', () => {
    // Đây là lỗi người dùng báo: câu này từng trả về "Tôi tra báo cáo doanh thu, top món…".
    expect(CAPABILITY_PATTERN.test('hướng dẫn nhập hàng')).toBe(false)
    expect(CAPABILITY_PATTERN.test('hướng dẫn')).toBe(false)
  })

  it('nhận đúng chủ đề nhập hàng từ nhiều cách nói', () => {
    expect(resolveHelpTopic('hướng dẫn nhập hàng')).toBe('stock_receipt')
    expect(resolveHelpTopic('nhập hàng thế nào')).toBe('stock_receipt')
    expect(resolveHelpTopic('cách nhập kho nguyên liệu')).toBe('stock_receipt')
    expect(resolveHelpTopic('lam sao tao phieu nhap hang')).toBe('stock_receipt')
  })

  it('nhận đúng các chủ đề vận hành khác', () => {
    expect(resolveHelpTopic('hướng dẫn kiểm kê')).toBe('stocktake')
    expect(resolveHelpTopic('đặt bàn như thế nào')).toBe('reservation')
    expect(resolveHelpTopic('cách tách hoá đơn')).toBe('order_split')
    expect(resolveHelpTopic('mở ca quỹ ra sao')).toBe('cash_shift')
    expect(resolveHelpTopic('gửi bếp thế nào')).toBe('kitchen')
    expect(resolveHelpTopic('công thức món ở đâu')).toBe('recipe')
  })

  it('KHÔNG nhận chủ đề khi câu là hỏi số liệu', () => {
    // "đơn mua" là chủ đề hướng dẫn, nhưng "bao nhiêu" biến nó thành câu số liệu.
    const message = 'đơn mua tháng này bao nhiêu'
    expect(METRIC_PATTERN.test(message)).toBe(true)
  })

  it('"hướng dẫn" trần hoặc "cách dùng hệ thống" là hỏi chung, không phải chủ đề', () => {
    expect(HELP_GENERIC_PATTERN.test('hướng dẫn')).toBe(true)
    expect(HELP_GENERIC_PATTERN.test('cách dùng hệ thống')).toBe(true)
    expect(resolveHelpTopic('hướng dẫn')).toBeNull()
  })

  it('câu hỏi năng lực thật vẫn được nhận', () => {
    for (const message of ['làm được gì', 'bạn là ai', 'có chức năng gì', 'giúp được gì']) {
      expect(CAPABILITY_PATTERN.test(message)).toBe(true)
    }
  })

  it('câu hỏi cách làm được nhận diện', () => {
    for (const message of ['hướng dẫn nhập hàng', 'làm sao tách hoá đơn', 'cách kiểm kê', 'quy trình đặt bàn']) {
      expect(HOW_TO_PATTERN.test(message)).toBe(true)
    }
  })
})
