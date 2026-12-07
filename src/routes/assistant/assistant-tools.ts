import { AssistantToolName } from './assistant.model'
import { AssistantFunctionDeclaration } from './assistant-provider'

const dates = {
  fromDate: { type: 'STRING', description: 'Ngày đầu YYYY-MM-DD, theo Asia/Ho_Chi_Minh.' },
  toDate: { type: 'STRING', description: 'Ngày cuối YYYY-MM-DD, tính cả ngày này; tối đa 31 ngày.' },
}
const definitions: Record<AssistantToolName, AssistantFunctionDeclaration> = {
  get_revenue_summary: {
    name: 'get_revenue_summary',
    description: 'Doanh thu thuần, tiền khách thanh toán và so sánh với kỳ trước cùng độ dài. Không phải lợi nhuận.',
    parameters: { type: 'OBJECT', properties: dates, required: ['fromDate', 'toDate'] },
  },
  get_revenue_by_item: {
    name: 'get_revenue_by_item',
    description: 'Top món bán chạy theo số lượng hoặc doanh thu trong kỳ. Không phải lợi nhuận.',
    parameters: {
      type: 'OBJECT',
      properties: {
        ...dates,
        sortBy: { type: 'STRING', enum: ['quantity', 'revenue'] },
        limit: { type: 'INTEGER', description: 'Số món từ 1 tới 10.' },
      },
      required: ['fromDate', 'toDate', 'sortBy', 'limit'],
    },
  },
  search_help_docs: {
    name: 'search_help_docs',
    description: 'Tra hướng dẫn ngắn đã duyệt về năng lực trợ lý, chỉ tiêu doanh thu, chuyển bàn và quyền riêng tư.',
    parameters: {
      type: 'OBJECT',
      properties: {
        topic: { type: 'STRING', enum: ['capabilities', 'revenue_definitions', 'transfer_table', 'privacy'] },
      },
      required: ['topic'],
    },
  },
  clarify: {
    name: 'clarify',
    description: 'Hỏi lại hoặc từ chối yêu cầu thiếu thông tin, ngoài năng lực/quyền. Dùng cho mọi thao tác ghi.',
    parameters: {
      type: 'OBJECT',
      properties: {
        reason: {
          type: 'STRING',
          enum: [
            'missing_dates',
            'ambiguous_metric',
            'unsupported',
            'missing_scope',
            'no_permission',
            'range_too_wide',
            'greeting',
            'off_topic',
          ],
        },
      },
      required: ['reason'],
    },
  },
}
export const assistantTools = (allowed: AssistantToolName[]) => allowed.map((name) => definitions[name])

export const HELP: Record<
  'capabilities' | 'revenue_definitions' | 'transfer_table' | 'privacy',
  { title: string; answer: string }
> = {
  capabilities: {
    title: 'Năng lực trợ lý bản đầu',
    answer:
      'Tôi tra báo cáo doanh thu, top món và bốn chủ đề hướng dẫn ngắn theo quyền của bạn. Tôi chưa có lịch sử chat, chưa tra hồ sơ khách, chưa đặt bàn, thu tiền, hoàn tiền hay sửa dữ liệu. Hãy nêu lại đủ thông tin trong mỗi câu hỏi.',
  },
  revenue_definitions: {
    title: 'Phân biệt các chỉ tiêu doanh thu',
    answer:
      'Doanh thu thuần (net) là doanh thu món sau giảm giá, cộng phí phục vụ, không gồm VAT và tip. Tổng tiền khách thanh toán (grandTotal) gồm net, thuế, tip và làm tròn. Báo cáo phản ánh hoàn tiền theo sổ cái; không tự trừ refund lần nữa. Doanh thu không phải lợi nhuận.',
  },
  transfer_table: {
    title: 'Chuyển bàn',
    answer:
      'Việc chuyển bàn phải thực hiện trên màn hình quản lý đơn bằng tài khoản có quyền. Kiểm tra đơn nguồn, chi nhánh và bàn đích rồi dùng thao tác chuyển bàn của hệ thống. Trợ lý chỉ hướng dẫn, không chuyển bàn hoặc xác nhận thay người dùng.',
  },
  privacy: {
    title: 'Dữ liệu và nhà cung cấp AI',
    answer:
      'Câu hỏi của bạn được gửi tới {provider} để chọn công cụ. Kết quả báo cáo được xử lý trong backend, không gửi ngược lên model. Bản này không lưu lịch sử chat. Đừng nhập số điện thoại, tên khách, thông tin thanh toán, mật khẩu hoặc API key. Điều khoản dữ liệu/quota phụ thuộc nhà cung cấp và gói tài khoản của bạn.',
  },
}

export const CLARIFICATIONS = {
  missing_dates: 'Bạn muốn xem ngày hoặc khoảng ngày nào? Mỗi lần hỗ trợ tối đa 31 ngày, theo giờ Việt Nam.',
  ambiguous_metric:
    'Bạn muốn xem doanh thu thuần, tiền khách thanh toán hay lợi nhuận? Tôi hỗ trợ báo cáo doanh thu, chưa hỗ trợ kết luận lợi nhuận.',
  unsupported:
    'Yêu cầu này chưa thuộc các công cụ được cấp cho bạn. Bản đầu chỉ tra báo cáo doanh thu/top món khi có quyền và hướng dẫn ngắn; không tạo, sửa, thanh toán hoặc huỷ giao dịch.',
  missing_scope:
    'Bạn hãy chọn chi nhánh ở trường branchId hoặc nêu rõ muốn xem phạm vi nào. Chỉ ADMIN được chọn phạm vi khác chi nhánh tài khoản.',
  no_permission:
    'Tài khoản của bạn không có quyền xem báo cáo doanh thu, nên tôi không tra số này. Vui lòng liên hệ quản lý nếu cần quyền xem báo cáo.',
  range_too_wide:
    'Khoảng ngày vượt quá 31 ngày nên tôi chưa tra. Bạn chọn một khoảng tối đa 31 ngày (hoặc xem chi tiết ở màn hình Báo cáo doanh thu).',
  /*
   * Câu chào hỏi phải có câu trả lời riêng. Trước đây "alo" rơi vào `unsupported` và trả về câu
   * "yêu cầu này chưa thuộc các công cụ được cấp" — đọc như máy từ chối, dù người dùng chỉ chào.
   */
  greeting:
    'Chào bạn, tôi là trợ lý tra cứu của quán. Tôi trả lời được về doanh thu, món bán chạy và một số hướng dẫn thao tác. Bạn muốn xem gì?',
  off_topic:
    'Câu này nằm ngoài phần tôi tra được (doanh thu, món bán chạy, hướng dẫn thao tác trong hệ thống). Bạn hỏi lại trong các mục đó nhé.',
}
