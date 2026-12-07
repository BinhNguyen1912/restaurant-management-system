import { AssistantToolName } from './assistant.model'
import { AssistantFunctionDeclaration } from './assistant-provider'

const dates = {
  fromDate: { type: 'STRING', description: 'Ngày đầu YYYY-MM-DD, theo Asia/Ho_Chi_Minh.' },
  toDate: { type: 'STRING', description: 'Ngày cuối YYYY-MM-DD, tính cả ngày này; tối đa 31 ngày.' },
}
export const HELP_TOPIC_VALUES = [
  'stock_receipt',
  'purchase_order',
  'stocktake',
  'recipe',
  'cash_shift',
  'reservation',
  'order_split',
  'kitchen',
  'invoice',
  'voucher',
  'transfer_table',
  'revenue_definitions',
  'privacy',
] as const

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
  get_cash_movements: {
    name: 'get_cash_movements',
    description:
      'Thu/chi TIỀN MẶT trong két theo kỳ: tổng thu, tổng chi, danh sách từng khoản (lý do, số tiền, ai làm). Dùng khi hỏi "đã chi những gì", "chi bao nhiêu", "ai chi".',
    parameters: {
      type: 'OBJECT',
      properties: {
        ...dates,
        detail: {
          type: 'STRING',
          enum: ['totals', 'list'],
          description: 'totals = chỉ số tổng; list = kèm từng khoản chi tiết.',
        },
        type: {
          type: 'STRING',
          enum: ['ALL', 'IN', 'OUT'],
          description: 'ALL = cả thu và chi; OUT = chỉ khoản chi; IN = chỉ khoản thu.',
        },
      },
      required: ['fromDate', 'toDate', 'detail', 'type'],
    },
  },
  get_expense_summary: {
    name: 'get_expense_summary',
    description:
      'Chi phí ghi trong SỔ CÁI theo kỳ (giá vốn, hao hụt, chênh lệch quỹ, chi phí khác). KHÁC tiền mặt trong két — không cộng hai nguồn này với nhau.',
    parameters: {
      type: 'OBJECT',
      properties: dates,
      required: ['fromDate', 'toDate'],
    },
  },
  search_help_docs: {
    name: 'search_help_docs',
    description:
      'Tra hướng dẫn thao tác đã duyệt trong hệ thống: nhập hàng, đơn mua, kiểm kê, công thức, ca quỹ, đặt bàn, tách hoá đơn, màn hình bếp, phiếu tính tiền, voucher, chuyển bàn, chỉ tiêu doanh thu, quyền riêng tư.',
    parameters: {
      type: 'OBJECT',
      properties: {
        topic: { type: 'STRING', enum: [...HELP_TOPIC_VALUES, 'capabilities'] },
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

/**
 * Danh sách chủ đề hướng dẫn — nguồn sự thật DUY NHẤT cho cả enum của tool và kho nội dung.
 *
 * Mỗi mục dưới đây được viết từ CODE/UI thật của repo (route, tên nút, thứ tự bước), không phải từ
 * trí nhớ của model. Khi màn hình đổi thì sửa ở đây — đó là lý do nội dung nằm trong code chứ không
 * nhúng vào prompt.
 */
export type HelpTopicKey = (typeof HELP_TOPIC_VALUES)[number]

export const HELP: Record<HelpTopicKey | 'capabilities', { title: string; answer: string }> = {
  capabilities: {
    title: 'Năng lực trợ lý',
    answer:
      'Tôi tra báo cáo doanh thu, top món bán chạy và hướng dẫn thao tác trong hệ thống. Tôi chỉ ĐỌC: không tạo, sửa, huỷ, thu tiền hay hoàn tiền. Không có lịch sử hội thoại giữa các lần mở. Hỏi tôi ví dụ: "doanh thu hôm qua", "top 5 món tháng này", "hướng dẫn nhập hàng".',
  },

  /*
   * NHẬP HÀNG — theo `stock-receipt-dialog.tsx` và `ingredient.controller.ts` (`POST /ingredients/:id/receipts`).
   */
  stock_receipt: {
    title: 'Nhập hàng (phiếu nhập kho)',
    answer: [
      'Vào màn Nguyên Liệu, chọn nguyên liệu cần nhập, bấm nút "Nhập hàng" ở dòng đó.',
      'Điền: số lượng nhập, giá nhập, nhà cung cấp, ghi chú, và ảnh bằng chứng (chụp hoá đơn — trên điện thoại form mở thẳng camera sau).',
      'Lưu lại: hệ thống CỘNG DỒN vào tồn kho, không ghi đè, nên bạn chỉ nhập số lượng của lần này.',
      'Chọn nhà cung cấp trong danh mục để phiếu trỏ đúng vào đó; gõ tên ngoài danh mục vẫn lưu được nhưng sẽ không đối chiếu được công nợ sau này.',
      'Xem lại lịch sử: cùng màn Nguyên Liệu, mở "lịch sử phiếu nhập".',
    ].join('\n'),
  },

  /* ĐƠN MUA — `purchase-order.controller.ts`: confirm → receipts (nhiều đợt) → close/cancel. */
  purchase_order: {
    title: 'Đơn mua hàng (đặt trước nhà cung cấp)',
    answer: [
      'Đơn mua khác phiếu nhập: đơn mua là ĐẶT TRƯỚC, phiếu nhập là hàng về thực tế.',
      'Các bước: tạo đơn → xác nhận (confirm) → nhận hàng từng đợt (receipts) → đóng phần còn lại (close) hoặc huỷ (cancel).',
      'Mỗi lần nhận hàng ghi một phiếu nhập kho và cộng tồn ngay.',
      'Nhận thừa so với đơn bị chặn — phải sửa đơn trước.',
      'Đơn đã nhận một phần vẫn có thể đóng để chốt phần không về nữa.',
    ].join('\n'),
  },

  /* KIỂM KÊ — `stocktake.controller.ts`: recordCounts → close; recordWaste; wasteReport. */
  stocktake: {
    title: 'Kiểm kê và hao hụt',
    answer: [
      'Vào màn Kiểm Kê, tạo phiên kiểm kê cho chi nhánh.',
      'Đếm thực tế rồi nhập số đếm từng nguyên liệu (recordCounts).',
      'Chốt phiên (close): hệ thống ghi chênh lệch và bút toán điều chỉnh tồn.',
      'Hao hụt ghi ngoài phiên được bằng chức năng ghi hao hụt; xem lại ở báo cáo hao hụt.',
      'Hao hụt KHÔNG tính vào giá vốn hàng bán — nó là chi phí riêng, đừng cộng nhầm khi đọc lãi gộp.',
    ].join('\n'),
  },

  /* CÔNG THỨC — `recipe/` + `SKURecipeIngredient`. */
  recipe: {
    title: 'Công thức món (định lượng)',
    answer: [
      'Vào màn Công Thức, chọn món (SKU) rồi thêm từng nguyên liệu kèm định lượng và đơn vị.',
      'Công thức là cơ sở để trừ tồn kho khi bán món.',
      'Đơn vị phải có quy đổi về đơn vị gốc của nguyên liệu (màn Đơn Vị / Quy Đổi), nếu không hệ thống không trừ được tồn.',
      'Sửa công thức chỉ ảnh hưởng các lần bán SAU đó, không tính lại đơn đã bán.',
    ].join('\n'),
  },

  /* CA QUỸ — `cash-shift.controller.ts`: open → addMovement → close. */
  cash_shift: {
    title: 'Ca làm việc và két tiền mặt',
    answer: [
      'Mỗi chi nhánh chỉ có MỘT ca mở tại một thời điểm.',
      'Mở ca: nhập tiền lẻ đầu ca — hệ thống lấy số dư két cuối ca trước làm gợi ý.',
      'Trong ca: ghi các khoản thu/chi tiền mặt tay (ví dụ đổi tiền lẻ, mua đá) bằng "thêm thu chi".',
      'Đóng ca: đếm tiền thực tế, nhập số đếm; chênh lệch so với sổ được ghi thành bút toán chênh lệch két để đối chiếu, không sửa số cũ.',
      'Sổ quỹ và sổ cái là hai góc nhìn của cùng dòng tiền — lệch thì xem đối soát.',
    ].join('\n'),
  },

  /* ĐẶT BÀN — `reservation-state.ts` 7 trạng thái + slot chặn trùng giờ. */
  reservation: {
    title: 'Đặt bàn và cọc',
    answer: [
      'Vòng đời: chờ xác nhận → đã xác nhận → check-in → hoàn tất; hoặc không tới (no-show) / huỷ.',
      'Hệ thống chặn hai đặt bàn trùng giờ trên cùng một bàn — đổi bàn hoặc giờ nếu bị báo trùng.',
      'Cọc có hai loại khác nhau về kế toán: cọc BẢO ĐẢM (khách huỷ thì mất cọc, không xuất hoá đơn, không tính GTGT) và TRẢ TRƯỚC (là doanh thu nhận trước, phải xuất hoá đơn và tính GTGT). Chọn đúng loại ngay từ đầu — sau khi chốt thì không đổi được.',
      'Khách không tới mà có cọc bảo đảm: ghi no-show, tiền cọc vào khoản phạt cọc chứ không phải doanh thu bán hàng.',
    ].join('\n'),
  },

  /* TÁCH HOÁ ĐƠN — `order-split.controller.ts`: payPart, getPartReceipt. */
  order_split: {
    title: 'Tách hoá đơn, trả từng phần',
    answer: [
      'Mở đơn cần tách, vào phần tách hoá đơn.',
      'Chọn các món cho phần thanh toán đầu tiên rồi thanh toán phần đó (payPart).',
      'Mỗi phần được in phiếu tính tiền riêng; in lại đúng phiếu của phần đó bằng chức năng in lại.',
      'Tiền vẫn đi qua Payment và sổ cái như đơn thường, nên báo cáo doanh thu không bị lệch.',
      'Không tách sau khi đơn đã thu đủ tiền — khi đó phải hoàn tiền rồi thu lại.',
    ].join('\n'),
  },

  /* KDS — `kitchen.controller.ts`: sendToKitchen → updateStatus; snapshot. */
  kitchen: {
    title: 'Màn hình bếp (KDS)',
    answer: [
      'Phục vụ gọi món xong thì bấm "gửi bếp" — bếp chỉ thấy món ĐÃ gửi, món chưa gửi không hiện.',
      'Màn bếp đọc hàng đợi theo thời điểm gửi; trạng thái đi một chiều: chờ làm → đang làm → xong.',
      'Huỷ món dùng chức năng huỷ món của đơn, KHÔNG xoá dòng: dòng vẫn còn để đối soát nhưng không tính tiền.',
      'Nếu màn bếp mất kết nối, tải lại trang để lấy snapshot mới — trạng thái cũ không tự đồng bộ lại.',
    ].join('\n'),
  },

  /* PHIẾU TÍNH TIỀN — `invoice.service.ts`: chốt số tại lúc in. */
  invoice: {
    title: 'Phiếu tính tiền (hoá đơn in)',
    answer: [
      'Chỉ cấp được phiếu cho đơn ĐÃ THU TIỀN.',
      'Phiếu chốt số tại lúc in: sửa đơn sau đó không làm sai phiếu đã in.',
      'Một đơn có một phiếu; in lại trả đúng phiếu đó, không cấp số mới.',
      'Phiếu tách theo từng mức VAT (ví dụ đồ ăn 8%, bia rượu 10%) — số thuế trên phiếu là số đã tính theo từng món, không phải một mức chung.',
      'Hoá đơn điện tử (mẫu số, ký số) CHƯA có trong hệ thống — đừng hứa với khách.',
    ].join('\n'),
  },

  /* VOUCHER — `voucher.controller.ts` + `VoucherSnapshot`. */
  voucher: {
    title: 'Voucher / mã giảm giá',
    answer: [
      'Voucher chỉ ADMIN tạo và sửa ở màn Voucher.',
      'Khách nhập mã lúc đặt món; đơn lưu lại bản chụp voucher tại thời điểm dùng, nên sửa voucher sau không làm đổi đơn cũ.',
      'Mỗi mã có số lần dùng; hết lượt thì không áp được nữa.',
      'Giảm giá bằng voucher và giảm giá tay đều vào cột giảm giá của báo cáo, đã quy về doanh thu thuần (trừ phần VAT nằm trong số giảm).',
    ].join('\n'),
  },

  /* CHUYỂN BÀN — route `transferTable` trong orders.controller. */
  transfer_table: {
    title: 'Chuyển bàn',
    answer: [
      'Mở màn Đơn hàng, tìm đơn đang phục vụ của bàn nguồn.',
      'Dùng thao tác chuyển bàn, chọn bàn đích còn trống trong CÙNG chi nhánh.',
      'Toàn bộ món và trạng thái bếp đi theo đơn sang bàn mới; bàn cũ được đóng phiên.',
      'Không chuyển được sang bàn đang có khách khác ngồi.',
      'Hệ thống ghi nhật ký thao tác chuyển bàn để tra lại ai làm và lúc nào.',
    ].join('\n'),
  },

  revenue_definitions: {
    title: 'Phân biệt các chỉ tiêu doanh thu',
    answer: [
      'Doanh thu thuần (net) = doanh thu món sau giảm giá + phí phục vụ. KHÔNG gồm VAT, KHÔNG gồm tip.',
      'Tổng tiền khách thanh toán (grandTotal) = net + thuế + tip + chênh lệch làm tròn.',
      'Số liệu đọc từ SỔ CÁI đã ghi, không cộng trạng thái đơn, nên báo cáo luôn khớp sổ.',
      'Hoàn tiền đã phản ánh trong sổ — không tự trừ thêm lần nữa khi đọc báo cáo.',
      'Doanh thu KHÔNG phải lợi nhuận: lợi nhuận còn phải trừ giá vốn và chi phí, hiện hệ thống chưa có báo cáo lãi gộp hoàn chỉnh.',
    ].join('\n'),
  },

  privacy: {
    title: 'Dữ liệu và quyền riêng tư',
    answer: [
      'Câu hỏi của bạn được gửi tới nhà cung cấp AI để chọn công cụ. Kết quả báo cáo được xử lý trong backend, không gửi ngược lên model.',
      'Trợ lý KHÔNG lưu lịch sử hội thoại; đóng là mất.',
      'Đừng nhập số điện thoại, tên khách, thông tin thanh toán, mật khẩu hay API key vào ô chat.',
      'Trợ lý chỉ đọc dữ liệu theo quyền của chính tài khoản bạn và theo chi nhánh của bạn.',
    ].join('\n'),
  },
}

export const CLARIFICATIONS = {
  missing_dates: 'Bạn muốn xem ngày hoặc khoảng ngày nào? Mỗi lần hỗ trợ tối đa 31 ngày, theo giờ Việt Nam.',
  ambiguous_metric:
    'Bạn muốn xem doanh thu thuần, tiền khách thanh toán hay lợi nhuận? Tôi hỗ trợ báo cáo doanh thu, chưa hỗ trợ kết luận lợi nhuận.',
  unsupported:
    'Việc này là thao tác ghi (tạo/sửa/huỷ/thu chi), nên tôi không thực hiện thay. Bạn làm trên màn hình tương ứng của hệ thống; nếu muốn biết cách làm, hỏi tôi "hướng dẫn <việc đó>".',
  missing_scope:
    'Bạn hãy chọn chi nhánh ở trường branchId hoặc nêu rõ muốn xem phạm vi nào. Chỉ ADMIN được chọn phạm vi khác chi nhánh tài khoản.',
  no_permission:
    'Tài khoản của bạn không có quyền xem số liệu này, nên tôi không tra. Vui lòng liên hệ quản lý nếu cần quyền.',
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
