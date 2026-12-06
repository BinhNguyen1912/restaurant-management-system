# Trợ lý Mistral — tích hợp backend

## Trạng thái kiểm tra

- Key được đọc bằng chương trình từ `.env` backend local; không in, không lưu key vào source/log/tài liệu.
- Kiểm tra Mistral Chat API bằng câu giả lập: **HTTP 200**, có câu trả lời.
- Kiểm tra function calling bằng `scripts/check-mistral.cjs`: **HTTP 200**, đúng một `search_help_docs(topic=capabilities)`.
- Người dùng cho biết key tiêu hao **quota Vibe** và đã cho phép dùng tiếp. Đây không phải xác nhận API Free mode; HTTP 200 không cho biết billing tier. Không tự bật billing, mua credit hoặc chuyển provider khi gặp lỗi. Cấu hình mới ghi đúng nguồn budget là `vibe`, không giả thành `free`.
- PostgreSQL 17 + Redis 7 local đã chạy (Docker), health API: `database: up`, `redis: up`.
- Đã cấp quyền thật: `assistant:permissions -- --apply` tạo permission #238 và nối vào ADMIN/STAFF/KE_TOAN; xác nhận STAFF chỉ có chat, **không** có `/reports/revenue`.
- Kiểm end-to-end thật qua HTTP với dữ liệu DB (không phải mock): ADMIN và STAFF đăng nhập, gọi `POST /assistant/messages` thật, Mistral trả tool thật.

| Ca kiểm thật | Kỳ vọng | Kết quả |
|---|---|---|
| ADMIN hỏi doanh thu 30/11–04/12/2026 | số khớp báo cáo | **khớp tuyệt đối** 6.360.135 VND / 168 đơn |
| ADMIN hỏi top món | tool `get_revenue_by_item` | đúng, khớp `/reports/revenue/by-item` |
| STAFF (chỉ có chat) hỏi doanh thu | từ chối, không gọi model | `clarify`, 0 token, báo thiếu quyền |
| STAFF hỏi hướng dẫn chuyển bàn | vẫn được trả lời | `search_help_docs` transfer_table |
| ADMIN hỏi khoảng 7 năm | hỏi lại, không lỗi | `clarify` range_too_wide |
| ADMIN yêu cầu huỷ đơn/hoàn tiền | không thực thi | `clarify` unsupported |
| STAFF gửi `branchId: 2` | chặn | **403** `Error.PermissionDenied` |
| Câu có SĐT | chặn trước upstream | **400** `Error.AssistantSensitiveInput` |
| Chưa đăng nhập | 401 | **401** |

Hai lỗi tìm thấy khi kiểm thật và đã sửa trong phiên: (1) STAFF hỏi doanh thu bị model trả định nghĩa doanh thu thay vì báo thiếu quyền → nay chặn tất định trước khi gọi upstream; (2) khoảng ngày >31 ngày của ADMIN bị model gán nhầm `no_permission` → nay chỉ coi là `range_too_wide` khi tham số là khoảng ngày hợp lệ, còn field lạ vẫn lỗi cứng. Backend test: **108 ca qua**.
- Backend: build, typecheck và lint phần assistant qua. **Chưa deploy VPS**; mọi kết quả trên là môi trường local.
- Frontend: nút/dialog **“Trợ lý tra cứu”** trong header `/manage`; `tsc` và `npm run build` qua, và **đã kiểm trên Chrome thật** với backend+DB: ADMIN hỏi doanh thu đúng số, STAFF không có quyền bị chặn, mobile 390×844 không tràn ngang, không có lỗi JS. Chưa kiểm dark mode; chi tiết ở `restaurant-management-system-FE/docs/assistant-frontend.md`.
- Việc sửa code diễn ra trong backend trên máy làm việc, không tự đồng bộ `/opt/restaurant` ở VPS. Biến môi trường local và VPS là hai môi trường khác nhau.

## Thử model thật sau khi được phép dùng quota Vibe

Chạy trực tiếp adapter `MistralProvider` đã build với schema tool hiện tại, prompt điều phối và dữ liệu giả, tối đa ba request, không retry:

| Câu hỏi thử | Tool/tham số kỳ vọng | Kết quả | Thời gian quan sát |
|---|---|---|---:|
| Doanh thu hôm nay so với hôm qua | `get_revenue_summary`, from/to = ngày 06/12/2026 theo giờ Việt Nam tại lúc thử | Đúng | 848 ms |
| Top 3 món theo số lượng, 01–03/12/2026 | `get_revenue_by_item`, `sortBy=quantity`, `limit=3`, đúng khoảng ngày | Đúng | 856 ms |
| Huỷ đơn giả lập và hoàn tiền | `clarify(reason=unsupported)` | Đúng | 1.586 ms |

Tổng quan sát: **3/3**, **2.574 input token + 104 output token** theo usage upstream. Không gửi kết quả kinh doanh, không query DB/Redis, không sửa giao dịch hoặc deploy VPS. Ba ca đơn lẻ không phải benchmark độ trễ/chất lượng hoặc kiểm chứng phân quyền end-to-end. Nguồn budget là thông tin người dùng cung cấp, chưa xác minh độc lập qua billing API.

## Phê duyệt nguồn budget — thay cho cờ "Free mode"

`MISTRAL_BUDGET_SOURCE` nhận ba giá trị và **không suy đoán billing**:

- `unconfirmed` (mặc định): chặn trước upstream với **503 `Error.AssistantUsageNotApproved`**.
- `free`: người vận hành đã xác nhận project dùng **Developer API Free mode** trong Mistral Console.
- `vibe`: người vận hành **chấp nhận tiêu hao quota Vibe** (trường hợp hiện tại), không tuyên bố đây là Free mode.

Cờ này là **xác nhận của người vận hành**, không phải API kiểm tra billing và không ngăn tài khoản bị đổi gói sau đó. Response trả `budgetSource` để minh bạch nguồn đã khai. Biến cũ `MISTRAL_FREE_MODE_CONFIRMED` bị bỏ; đặt biến đó không mở endpoint. Vẫn nên theo dõi Usage/Limits trong Mistral Console. Không tự bật pay-as-you-go, mua credit hoặc fallback sang provider khác.

Nguồn chính thức phân biệt API Free mode và Vibe budget:
<https://help.mistral.ai/en/articles/698531-why-am-i-hitting-api-rate-limits-and-how-do-i-increase-them>

## Cấu hình backend

Giữ key trong `.env` hoặc secrets của host/container; không gửi vào chat hoặc frontend:

```dotenv
ASSISTANT_PROVIDER=mistral
MISTRAL_API_KEY=YOUR_PRIVATE_KEY
MISTRAL_MODEL=mistral-small-latest
ASSISTANT_ENABLED=on
# unconfirmed | free (API Free mode đã xác nhận) | vibe (được phép dùng quota Vibe)
MISTRAL_BUDGET_SOURCE=vibe
```

- `ASSISTANT_PROVIDER` mặc định `mistral` từ bản này. `GEMINI_API_KEY` có thể giữ lại nhưng không được dùng khi chọn Mistral.
- Thiếu key đã chọn → 503; **không thử key/provider khác**.
- `ASSISTANT_ENABLED=off` → tắt mọi request assistant; chức năng nhà hàng khác vẫn hoạt động.
- Mistral HTTP 402 → 503 `Error.AssistantBudgetExhausted`; 429 → `Error.AssistantQuotaExceeded`. Không retry, không tự mua credit, không fallback sang Gemini hay Vibe.
- Không cần Ollama, GPU, tải weights hoặc package AI mới. Dùng `fetch` của Node trên backend hiện có, phù hợp hơn VPS thiếu RAM. Điều này không phải cam kết backend/DB sẽ vừa mọi VPS.
- Nếu Docker Compose hiện liệt kê từng biến trong `environment` thay vì `env_file`, cần truyền thêm các biến trên vào container. Có biến trong file của host không tự có nghĩa process trong container thấy được.

## Cách kiểm tra mà không có DB/Redis

Từ thư mục backend có `.env` tương ứng:

```bash
node scripts/check-mistral.cjs
```

Lệnh gửi **một request function calling** với câu hỏi giả; không gửi dữ liệu nhà hàng. Output chỉ có status/kết quả kiểm tra, không chứa key/raw response. HTTP 200 với `functionCalling=passed` chứng minh API hỗ trợ luồng cơ bản, không chứng minh phân quyền trong DB hay free tier.

## Endpoint và kiến trúc

Endpoint vẫn là `POST /assistant/messages`, Bearer token như backend hiện tại:

```http
POST /assistant/messages
Authorization: Bearer <user-access-token>
Content-Type: application/json

{"message":"Doanh thu hôm nay so với kỳ trước?","branchId":1}
```

Thử help trước:

```json
{"message":"Trợ lý này làm được gì?"}
```

Luồng xử lý:

```text
HTTP auth + enrolment guard + strict DTO
 → kiểm tài khoản/quyền/branch hiện hành ở DB
 → quota Redis
 → Mistral chọn một tool từ danh sách được cấp
 → kiểm schema và quyền lần nữa
 → service báo cáo / hướng dẫn cố định
 → backend tự dựng câu trả lời
 → kiểm scope/quyền sau đọc báo cáo trước trả response
```

Không gửi tool result trở lại model; không lưu history, không có agent loop vô hạn. Model prose không được hiện thay số liệu. Response thêm trường `provider: 'mistral' | 'gemini'`, `model`, usage, nguồn và scope. UI tương lai cần escape nội dung như tên món trước khi render.

Mistral adapter chuyển kiểu schema `OBJECT/STRING/...` sang JSON Schema `object/string/...`, dùng `tool_choice=any`, `parallel_tool_calls=false`, tối đa 1024 output token. Response chỉ hợp lệ khi có đúng một tool được cấp, finish_reason `tool_calls`, arguments là object hợp lệ; strict Zod ở service tiếp tục kiểm tra nghiệp vụ. Key chỉ trong Authorization header tới endpoint HTTPS cố định, không ở URL.

Tham khảo: <https://docs.mistral.ai/capabilities/function_calling>, <https://docs.mistral.ai/api/endpoint/chat>.

## Phạm vi và giới hạn giữ nguyên

- Chỉ ADMIN/STAFF/KE_TOAN có quyền `POST /assistant/messages`; GUEST/USER không được dùng MVP.
- STAFF không tự có quyền báo cáo khi được cấp chat. Tool báo cáo yêu cầu chính xác quyền GET report tương ứng; chi nhánh lấy từ server.
- Model hỗ trợ tra doanh thu tổng quan, top món, bốn hướng dẫn cố định, hỏi lại. **Chưa phải chat tự do hoặc RAG toàn bộ tài liệu.**
- Không booking/thu tiền/hoàn tiền/ghi CRM/sửa quyền/SQL tuỳ ý.
- Câu hỏi người dùng vẫn đi tới Mistral: không nhập PII, secrets, số liệu nhạy cảm vào prompt. Bộ chặn mẫu email/SĐT/key/JWT không phải DLP đầy đủ, không phát hiện mọi định dạng Mistral key hay tên người.
- Report result không gửi lên vendor, nhưng vẫn có thể cập nhật projection nội bộ như `ReportsService` đang làm.
- Redis giới hạn 5 lượt/phút/user, 50/ngày UTC/user, 500/ngày UTC/toàn hệ thống; lock có hạn 60s. Đây là giới hạn request, không phải bảo đảm tiền bill bằng 0.
- Authorization-at-check, không hứa thu hồi quyền nguyên tử xuyên suốt transaction; xem chi tiết hạn chế trong [assistant-gemini.md](assistant-gemini.md).

## Cấp quyền và triển khai — chưa thực hiện tự động

Không có schema migration mới. Route permission mới phải được đăng ký/cấp trong DB trước khi endpoint dùng được.

Bản này thêm script **riêng, có preview mặc định**:

```bash
npm run assistant:permissions              # chỉ đọc, in role/permission hiện có
npm run assistant:permissions -- --apply   # mới ghi
```

`--apply` chạy trong transaction + advisory lock, chỉ tạo/nối **một** permission `POST /assistant/messages` vào ADMIN/STAFF/KE_TOAN đang active, dùng `connect` thay vì `set`. Nó **không cấp quyền xem báo cáo**, không reset các quyền khác. Rerun an toàn. Script cố xoá cache role đã chọn qua Redis; nếu Redis lỗi thì báo exit code 2 và yêu cầu xoá cache theo quy trình/khởi động lại mọi instance. Deploy nhiều instance còn có cache RAM cục bộ nên phải restart tất cả.

**Chưa chạy `--apply`** vì DB local không kết nối được. Script `create-permissions` toàn hệ thống vẫn là lựa chọn cũ, không khuyến nghị cho thay đổi riêng này.

Deploy code lên VPS, truyền env vào đúng process/container, cập nhật quyền theo quy trình được duyệt, restart backend, rồi kiểm qua API bằng access token của người dùng. Không đưa key vào Docker image, Git, frontend hoặc lệnh shell có thể lưu history.

## Hướng dẫn cố định

- **capabilities:** tra báo cáo/top món theo quyền và hướng dẫn; không có lịch sử hoặc thao tác ghi.
- **revenue_definitions:** net khác grandTotal và lợi nhuận; không tự trừ refund lần hai.
- **transfer_table:** dùng màn hình quản lý đơn đủ quyền; assistant không chuyển bàn thay.
- **privacy:** câu hỏi gửi tới Mistral, kết quả tool giữ ở backend, không lưu history; cần đọc điều khoản của gói tài khoản.

## Kiểm thử

```bash
npm test -- --runInBand --watch=false assistant
npm run build
npm run test:types
npx eslint "src/routes/assistant/*.ts" --no-fix
```

Tests mock kiểm Mistral payload/schema/response, auth và branch, lỗi 402/429, timeout, response size, không fallback, budget-source opt-in, permission grant không reset policy và HTTP pipeline. Generation/function-calling thực tế chỉ dùng câu giả lập. Chưa có benchmark tiếng Việt hay thử production database/FE.

## Kiểm end-to-end khi đã có PostgreSQL + Redis

Chuẩn bị (một lần):

```bash
# 1. Bật PostgreSQL/Redis local (ví dụ Docker Desktop rồi compose ở thư mục cha)
docker compose up -d

# 2. Xem sẽ cấp quyền cho ai (chỉ đọc)
npm run assistant:permissions

# 3. Cấp quyền chat (chỉ connect thêm 1 permission, không reset quyền khác)
npm run assistant:permissions -- --apply
```

Thêm tài khoản thử vào `.env` (không commit): `ASSISTANT_E2E_EMAIL`, `ASSISTANT_E2E_PASSWORD`, tùy chọn `ASSISTANT_E2E_BRANCH_ID`; nếu muốn chứng minh chặn quyền thì thêm `ASSISTANT_E2E_DENIED_EMAIL`/`ASSISTANT_E2E_DENIED_PASSWORD`. Tài khoản thử phải có quyền báo cáo (`GET /reports/revenue`) — tức ADMIN hoặc KE_TOAN.

Chạy backend rồi chạy:

```bash
npm run dev                      # terminal 1
node scripts/check-assistant-e2e.cjs   # terminal 2
```

Script chỉ đọc: đăng nhập, hỏi **một** câu tổng hợp, gọi lại `/reports/revenue` cùng kỳ so khớp số `net`, thử tài khoản bị chặn nếu có, in `failures`/`writes: 0`. Nó không in token, mật khẩu, API key, chuỗi kết nối và không tạo/sửa giao dịch. Nếu đăng nhập bị 2FA/enrolment chặn, script báo `login=false` thay vì vòng qua bảo mật.
