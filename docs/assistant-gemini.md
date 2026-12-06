# Gemini assistant — bản backend đầu tiên

> **Cập nhật:** backend hiện hỗ trợ Mistral và Gemini, mặc định chọn **Mistral**. Xem [assistant-mistral.md](assistant-mistral.md) cho trạng thái mới nhất và yêu cầu xác nhận API Free mode. Phần kiểm tra 403 Gemini bên dưới là kết quả tại thời điểm tích hợp ban đầu, không phải trạng thái Mistral.

## Trạng thái đã kiểm tra trong phiên tích hợp

- Key được lấy từ biến môi trường, không hiển thị hoặc đưa vào source.
- Gọi `models.list`: HTTP **200**; có `gemini-2.5-flash`.
- Gọi tạo nội dung thật với câu giả lập: HTTP **403 PERMISSION_DENIED**, thông báo được phân loại có liên quan billing. Không lưu/in raw provider body.
- Vì vậy **chưa thể xác nhận trợ lý hoạt động end-to-end với tài khoản Google này**. ListModels thành công không chứng minh quyền generateContent.
- Build và kiểm kiểu chạy riêng; tests dùng mock Gemini/DB/Redis. Không chạy test trên DB thật, không chạy seed quyền, không thay billing, không thêm frontend.

## Phạm vi của bản này

Endpoint **POST `/assistant/messages`**, JSON, cần Bearer access token hiện hữu. Chưa có khung chat frontend, SSE, history, booking hoặc tool ghi. Đây là trợ lý có câu trả lời theo template đã kiểm soát, không phải chatbot hỏi đáp tự do.

Model chỉ nhận **câu hỏi + ngày hiện tại + danh sách tool được phép**, trả đúng một đề xuất gọi tool. Backend kiểm schema/quyền/chi nhánh rồi gọi service và tự trình bày kết quả. **Không gửi kết quả báo cáo, danh tính actor hay hồ sơ khách ngược lên Gemini.** Nếu người dùng tự viết dữ liệu nhạy cảm trong câu hỏi thì dữ liệu đó có thể đi ra ngoài; có chặn mẫu email/SĐT/key/JWT phổ biến nhưng không phải bộ lọc PII hoàn chỉnh.

Các công cụ:

1. `get_revenue_summary`: `ReportsService.overview`, doanh thu thuần/tổng tiền, so kỳ trước. Không kết luận lợi nhuận.
2. `get_revenue_by_item`: `revenueByItem`, backend sắp top 1–10 theo số lượng hoặc doanh thu.
3. `search_help_docs`: **bốn đoạn hướng dẫn cố định** trong `assistant-tools.ts`, không phải vector RAG hay tìm toàn bộ repository.
4. `clarify`: câu hỏi làm rõ/từ chối cố định, không hiện prose chưa kiểm chứng của model.

Mỗi câu phải đủ ngữ cảnh. Tham chiếu “như câu trước” chưa được hỗ trợ. Khoảng ngày báo cáo tối đa 31 ngày; tool tổng quan còn đọc kỳ so sánh qua service hiện có. Phạm vi admin mặc định tất cả chi nhánh; chọn một branch bằng trường JSON `branchId`, không dùng tên chi nhánh trong prompt để cấp quyền.

## Cấu hình

Thêm vào `.env` backend (đừng commit):

```dotenv
ASSISTANT_PROVIDER=gemini
GEMINI_API_KEY=YOUR_NEW_KEY
GEMINI_MODEL=gemini-2.5-flash
ASSISTANT_ENABLED=on
```

- Không cần Project ID trong request dùng API key: key đã gắn với project.
- `GEMINI_MODEL` mặc định `gemini-2.5-flash`, được thấy trong ListModels của tài khoản ở phiên này; quyền/quota generate vẫn phải kiểm riêng.
- `ASSISTANT_ENABLED=off` là kill switch. Thiếu key trả 503 cho assistant, không làm hỏng cấu hình backend chính.
- File env production mẫu để `off`, chỉ opt-in sau khi duyệt sử dụng dữ liệu.
- Không tự bật billing. Free tier không có nghĩa mọi project/model đều đủ điều kiện. Google có thể yêu cầu verification; gói Gemini trên web không tự cấp API usage.
- Không dùng key đã từng gửi trong chat; thu hồi và thay mới.

Kiểm kết nối độc lập, không cần chạy Nest/Redis/Postgres:

```bash
node scripts/check-gemini.cjs
```

Lệnh này gửi một câu giả lập ngắn, tốn một request nếu có quyền; không đọc DB hay gửi số liệu nhà hàng. Script không in key/raw response và không retry.

### Xử lý HTTP 403 hiện tại

1. Mở <https://aistudio.google.com/projects>, đúng tài khoản Google, đúng project gắn key.
2. Xem **Status**, **Billing Tier**, thông báo verification/restricted/unavailable.
3. Kiểm quota Free tier tại AI Studio Usage/Rate limits, không chỉ xem model có trong danh sách.
4. Kiểm Generative Language API được bật và key restricted đúng API. Với tài khoản tổ chức cần quyền phù hợp.
5. Nếu chỉ có lựa chọn bật billing, **dừng lại nếu mục tiêu là miễn phí**. Chụp thông báo đã che key để xác định eligibility/support; không tạo key/project liên tục với hy vọng chắc chắn được free.
6. Khi quyền thay đổi, chạy lại check script. Chỉ HTTP 200 mới vượt qua kiểm tra generation cơ bản; sau đó còn kiểm function calling và toàn endpoint.

Nguồn Google: <https://ai.google.dev/gemini-api/docs/api-key>, <https://ai.google.dev/gemini-api/docs/pricing>.

## Quyền truy cập — cần cập nhật DB trước khi gọi endpoint

Quyền HTTP mới: `POST /assistant/messages`, module `ASSISTANT`.

- Chỉ ADMIN, STAFF, KE_TOAN được xét trong MVP, role phải active và khớp token/DB.
- Bản seed mặc định cấp quyền chat cho ba nhóm trên; GUEST/USER không được cấp.
- Chat **không cấp quyền tài chính**. Tool báo cáo yêu cầu chính xác `GET /reports/revenue` hoặc `GET /reports/revenue/by-item` trong quyền hiện hành.
- STAFF mặc định không có REPORTS: chỉ nhận help/clarify. KE_TOAN xem báo cáo đúng chi nhánh được gán. ADMIN có thể chọn toàn hệ thống.
- Không tự grant mọi quyền để sửa lỗi 403.

Chưa chạy lệnh seed vì nó thay đổi dữ liệu/phân quyền thật. Trên môi trường dev phù hợp, sau khi kiểm tra và chấp thuận:

```bash
npm run create-permissions
```

**Cảnh báo:** script này là script toàn hệ thống có sẵn, không phải migration chỉ cho assistant: nó đồng bộ endpoint và gán lại quyền các role mặc định theo policy. Nếu hệ thống có quyền tuỳ chỉnh, không chạy mù trên production. Phải đăng ký permission mới và cấp bằng quy trình quản trị được duyệt. Script có xoá cache role; nếu cấp thủ công cần xử lý cache quyền đang giữ tới 1 giờ theo cơ chế hiện tại.

Backend vẫn cần Postgres/Redis như trước. Không có migration schema mới.

## Gọi API

Sau khi generation có quyền, DB permissions đã được cập nhật, và backend được khởi động lại:

```http
POST /assistant/messages
Authorization: Bearer <access-token-cua-nguoi-dung>
Content-Type: application/json

{"message":"Doanh thu hôm nay so với kỳ trước?","branchId":1}
```

Hoặc thử help trước:

```json
{"message":"Trợ lý này làm được những gì?"}
```

Response có `answer`, `tool`, `data`, `sources`, `scope`, `fetchedAt`, `model`, `usage`, `privacy`. UI nên render số liệu từ `data`, escape nội dung text/tên món và chỉ cho phép link nguồn hợp lệ. `fetchedAt` là thời điểm đọc hoàn tất, không cam kết projection đã cập nhật tới giây đó. Hiện POST thành công dùng HTTP 201 theo mặc định NestJS.

## Giới hạn và xử lý lỗi

- Một request Gemini, một tool; không vòng lặp/retry/fallback sang provider khác.
- Gemini timeout 15 giây, response tối đa 64 KiB, output cap 1024 token. Đây **không phải deadline cho toàn bộ truy vấn báo cáo/Redis**; các service hiện hữu có hành vi timeout riêng.
- Request message 1–2.000 ký tự, schema strict không nhận userId/role/history/SQL.
- Redis quota atomic: 5 lượt/phút/user, 50 lượt/ngày UTC/user, 500 lượt/ngày UTC/toàn hệ thống. Đếm cả lần thử thất bại sau khi claim. Không hoàn quota để tránh spam lỗi.
- Lock theo user, TTL 60 giây, release có token ownership; đây là giới hạn concurrency có thời hạn, không bảo đảm lock vô hạn nếu business query chạy lâu hơn TTL. Redis unavailable thì không gọi Gemini.
- HTTP throttler bổ sung 5/phút theo tracker/IP hiện tại; nhiều người chung IP có thể chia giới hạn này.
- Không có cam kết 0 đồng nếu project đã bật paid billing. Quota request không phải hard monetary cap; theo dõi Google usage riêng.

| Mã ứng dụng | Ý nghĩa |
|---|---|
| `Error.AssistantNotConfigured` (503) | Thiếu key hoặc kill switch |
| `Error.PermissionDenied` (403) | Không có quyền chat/tool/tài nguyên hoặc identity đổi |
| `Error.AssistantSensitiveInput` (400) | Phát hiện mẫu thông tin nhạy cảm phổ biến trong câu hỏi |
| `Error.AssistantQuotaExceeded` (429) | Quota Redis hoặc upstream hết hạn mức |
| `Error.AssistantRequestInProgress` (429) | User còn request đang xử lý |
| `Error.AssistantBudgetUnavailable` (503) | Không kiểm soát được quota Redis |
| `Error.AssistantProviderUnavailable` (502) | Upstream lỗi, gồm 403 generation; raw provider body bị ẩn |
| `Error.AssistantTimeout` (504) | Gemini quá thời gian |
| `Error.AssistantInvalidProviderResponse` (502) | Model không trả một tool hợp lệ/đúng finish reason |
| `Error.AssistantInvalidToolArguments` (502) | Ngày/limit/tham số model không hợp lệ |

### Ranh giới bảo mật cần hiểu đúng

Policy đọc DB mới trước và sau lượt Gemini, kiểm lại sau report trước khi trả kết quả; nếu quyền/branch thay đổi hoặc report sai scope thì bỏ response. Đây là **authorization-at-check**, không phải transaction tuyến tính với việc đổi quyền. Một lần revoke sau kiểm tra cuối không tự huỷ byte đã gửi. Kiểm lại sau đọc có thể chặn tiết lộ, nhưng không hoàn tác lần đọc/projection refresh đã xảy ra. `ReportsService` hiện có thể cập nhật projection khi đọc, nên tool “chỉ tra cứu nghiệp vụ” không đồng nghĩa DB chỉ SELECT.

## Bốn hướng dẫn cố định được tool trả lời

### capabilities — Năng lực

Tra báo cáo doanh thu và top món khi có quyền; hướng dẫn ngắn. Chưa có lịch sử chat, CRM, booking hay thao tác ghi.

### revenue_definitions — Chỉ tiêu

Net là doanh thu món sau giảm giá, cộng phí phục vụ, không gồm VAT/tip; grandTotal gồm net, thuế, tip và làm tròn. Không lấy doanh thu thay lợi nhuận, không tự trừ refund lần hai.

### transfer_table — Chuyển bàn

Dùng màn hình quản lý đơn bằng tài khoản đủ quyền; kiểm tra đơn nguồn, chi nhánh và bàn đích rồi dùng thao tác chuyển bàn. Trợ lý không thực hiện thay.

### privacy — Dữ liệu

Câu hỏi đi tới Gemini; kết quả tool giữ tại backend; không lưu history trong bản này. Không nhập dữ liệu khách, secrets hay thanh toán vào câu hỏi. Đọc điều khoản free/paid trước triển khai.

## Kiểm tra dành cho developer

```bash
npm test -- --runInBand --watch=false assistant
npm run build
npm run test:types
```

Tests gồm provider mock, strict schemas, identity/branch/role policy, quota wrapper, HTTP thật với Bearer/enrolment/DTO và provider/DB/Redis giả. Không thay thế kiểm thử generation thật, load-test Redis Lua nhiều replica, hoặc đối chiếu báo cáo trên DB staging. Chưa benchmark chất lượng tiếng Việt hoặc 100-case eval được đề xuất trong tài liệu nghiên cứu.
