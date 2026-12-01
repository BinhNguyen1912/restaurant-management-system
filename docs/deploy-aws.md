# Triển khai Restaurant Management System lên AWS — bản cầm tay chỉ việc

> Hướng dẫn cho hai repo [backend NestJS](https://github.com/BinhNguyen1912/restaurant-management-system) và
> [frontend Next.js](https://github.com/BinhNguyen1912/restaurant-management-system-FE).
> Đối chiếu mã nguồn và trang release ngày 01/12/2026. Thay `example.com`, instance ID, tên bucket bằng giá trị của bạn.
> **Không dán mật khẩu hoặc API key thật vào GitHub.**

---

## Mục lục

| Mục | Nội dung | Khi nào đọc |
|---|---|---|
| [0](#0-cách-dùng-tài-liệu-này) | Cách dùng tài liệu, sổ ghi giá trị, thời gian | Đọc trước |
| [1](#1-bạn-sắp-dựng-cái-gì-và-vì-sao-chọn-cách-này) | Kiến trúc, từ điển, chi phí | Đọc trước |
| [2](#2-kiểm-tra-repo-trước-khi-tạo-hạ-tầng) | Đối chiếu repo, chốt domain gốc hay `app.` | Trước khi tạo hạ tầng |
| [3](#3-tạo-ngân-sách-cảnh-báo-trước) | Budget cảnh báo | Việc đầu tiên trên AWS |
| [4](#4-ghi-thông-số-project-và-tạo-role-cho-ec2) | Region, account ID, IAM role | Bắt đầu hạ tầng |
| [5](#5-tạo-máy-ec2) | Tạo EC2 từng field | |
| [6](#6-gắn-elastic-ip) | Elastic IP | |
| [7](#7-trỏ-domain-về-elastic-ip) | DNS | Trước khi bật HTTPS |
| [8](#8-vào-máy-lần-đầu-và-cài-những-gì-cần-thiết) | SSM, Docker, Compose, swap | |
| [9](#9-clone-hai-repo-và-tạo-network-chung) | Clone, network | |
| [10](#10-điền-file-env-cho-hai-repo) | Env BE/FE từng biến | |
| [11](#11-triển-khai-tay-lần-đầu--từng-repo-một) | Deploy tay **từng repo**: BE 5 bước, FE 4 bước, deploy lại về sau | Lần đầu và mỗi lần cập nhật |
| [12](#12-kiểm-tra-ứng-dụng-thật-đừng-dừng-ở-health) | Kiểm tra nghiệp vụ thật | |
| [13](#13-sao-lưu-postgresql-lên-s3) | Backup S3, cron, thử restore | Ngay sau khi chạy được |
| [14](#14-cho-github-actions-quyền-vào-aws-bằng-oidc) | OIDC, role, biến repo | |
| [15](#15-hai-script-deploy-trên-ec2) | Hai script deploy, giải thích từng dòng | |
| [16](#16-gắn-cd-vào-ci-backend) | Workflow BE | |
| [17](#17-gắn-cd-vào-ci-frontend) | Workflow FE | |
| [18](#18-chạy-thử-toàn-tuyến-và-đọc-log-ở-ba-nơi) | Bài thử end-to-end, đọc log | |
| [19](#19-khi-có-lỗi-chẩn-đoán-theo-tầng) | Bảng chẩn đoán theo triệu chứng | Khi có sự cố |
| [20](#20-rollback-và-phục-hồi) | Rollback, restore, reconcile Redis | Khi cần |
| [21](#21-cứng-hóa-và-giám-sát-làm-sau-khi-hệ-thống-đã-chạy-ổn) | SSH, IMDSv2, ruleset, CloudWatch | Sau khi ổn định |
| [22](#22-checklist-tự-đánh-giá-và-viết-cv-trung-thực) | Checklist, CV | Cuối |
| [23](#23-dọn-tài-nguyên-khi-kết-thúc) | Dọn tài nguyên | Kết thúc lab |
| [24](#24-phụ-lục) | Cheat sheet, bảng cổng, FAQ | Tra cứu nhanh |

---

## 0. Cách dùng tài liệu này

Tài liệu cũ nói **phải làm gì**. Bản này nói thêm **bấm vào đâu, gõ lệnh gì, màn hình phải hiện ra cái gì, và nếu
không hiện ra thì kiểm tra gì trước**. Mỗi bước đều có bốn khối cố định:

| Khối | Nội dung |
|---|---|
| **Vì sao** | Bước này để làm gì, bỏ qua thì hỏng ở đâu. Đọc khối này một lần là hiểu, không cần học thuộc. |
| **Làm** | Các bước bấm/gõ theo đúng thứ tự. Có thể làm theo mà không cần đọc chỗ khác. |
| **Đúng phải thấy** | Dấu hiệu chứng minh bước đã thành công. Không thấy thì đừng đi tiếp. |
| **Sai thì sao** | Triệu chứng sai thường gặp và lệnh kiểm tra nhanh. |

Ba quy ước nhỏ:

- `<...>` là chỗ bạn phải thay bằng giá trị thật, ví dụ `<ELASTIC_IP>`.
- Khối lệnh có ghi rõ **chạy ở đâu**: trên **máy bạn** (Windows/macOS/Linux), trong **AWS Console** (trình duyệt), hay
  trên **EC2** (terminal mở qua Session Manager). Ba nơi này khác nhau hoàn toàn — nhầm chỗ là lỗi phổ biến nhất.
- Chỗ nào có dấu **DỪNG** là chỗ cố ý chặn lại để kiểm tra. Đi tiếp khi chưa xanh thì lỗi sẽ nổ ở một bước xa hơn
  và khó tìm hơn nhiều.

### 0.1. Sổ ghi giá trị — điền trước, dùng suốt

Toàn bộ tài liệu tham chiếu tới đúng sáu giá trị này. Chép ra giấy hoặc mở một file nháp, điền dần:

```text
DOMAIN=                      # ví dụ example.com (domain gốc, KHÔNG có https://)
AWS_REGION=                  # ví dụ ap-southeast-2
AWS_ACCOUNT_ID=              # 12 chữ số
EC2_INSTANCE_ID=             # i-xxxxxxxxxxxxxxxxx
ELASTIC_IP=                  # ví dụ 3.x.x.x
BACKUP_BUCKET=               # ví dụ restaurant-backup-270660777767
```

Lý do phải ghi ra: mỗi giá trị này được dán vào 3–8 chỗ khác nhau (Console, file env, policy JSON, biến GitHub).
Sai một chữ trong ARN instance là SSM trả `AccessDenied` mà thông báo không nói bạn gõ sai chỗ nào.

### 0.2. Thời gian và thứ tự

| Giai đoạn | Mục | Thời gian thực tế | Kết thúc khi |
|---|---|---|---|
| Chuẩn bị và hiểu kiến trúc | 1–2 | 30 phút | Có sổ ghi giá trị, hiểu sơ đồ |
| Dựng hạ tầng AWS | 3–7 | 45 phút | DNS trỏ đúng Elastic IP |
| Chuẩn bị máy chủ | 8 | 20 phút | `docker compose version` chạy được |
| Deploy tay lần đầu | 9–12 | 60 phút | `https://<DOMAIN>` mở được FE, `/health` xanh |
| Backup | 13 | 30 phút | Thấy file `.sql.gz` trong S3 và đã thử restore |
| CI/CD tự động | 14–18 | 60 phút | Merge `main` → tự deploy → web đổi |
| Cứng hóa (tuỳ chọn) | 21 | 60 phút | Alarm và ruleset đã bật |

Làm một mạch khoảng **4–5 giờ**. Chia hai buổi cũng được, nhưng **đừng dừng giữa mục 8 và 12** — lúc đó máy chủ đang
chạy tính tiền mà chưa có gì bảo vệ.

---

## 1. Bạn sắp dựng cái gì, và vì sao chọn cách này

### 1.1. Kết quả cuối cùng

Sau khi làm xong toàn bộ mục 3–18:

- `https://example.com` mở frontend Next.js; `https://api.example.com/health` trả trạng thái backend NestJS.
- PostgreSQL 17 và Redis 7 chạy trong Docker trên **một** máy EC2. Cổng 5432/6379 **không mở** ra Internet.
- Mỗi lần merge vào `main` của một trong hai repo: GitHub Actions kiểm tra mã → nhận quyền AWS tạm thời qua OIDC →
  gửi lệnh qua Systems Manager → EC2 lấy đúng commit đó → build image → deploy → tự kiểm tra health.
- PostgreSQL được dump hằng ngày, đẩy lên S3. S3 là bản sao **nằm ngoài** máy, dùng khi mất ổ đĩa.

```text
Người dùng ── HTTPS ──► Elastic IP ──► EC2 Security Group (chỉ 80/443)
                                       │
                                       └─ Docker network `res-mana`
                                          ├─ caddy    :80/:443   TLS + reverse proxy
                                          ├─ fe       :3000      Next.js standalone
                                          ├─ be       :4000      NestJS
                                          ├─ postgres :5432      volume `pgdata` trên EBS
                                          └─ redis    :6379      volume `redisdata`, bật AOF

GitHub BE ─ Actions/OIDC ─► IAM role ─► SSM Run Command ─► EC2 /opt/res-mana/deploy-be.sh <SHA>
GitHub FE ─ Actions/OIDC ─► IAM role ─► SSM Run Command ─► EC2 /opt/res-mana/deploy-fe.sh <SHA>
EC2 cron 02:30 ─ backup-postgres.sh ─ aws s3 sync ─► S3 bucket (ngoài máy)
```

Đọc sơ đồ này theo ba tầng, sẽ dễ nhớ hơn:

1. **Tầng người dùng:** chỉ một cửa vào duy nhất là Caddy ở cổng 443. Nó tự xin chứng chỉ HTTPS và chia request:
   tên miền gốc về FE, `api.` về BE.
2. **Tầng dữ liệu:** Postgres và Redis nằm trong mạng Docker riêng, chỉ container trong cùng mạng gọi được. Máy ngoài
   không có đường vào, kể cả khi biết mật khẩu.
3. **Tầng triển khai:** pipeline **không** SSH vào máy và **không** giữ access key AWS. Nó chỉ gửi "hãy chạy script
   `/opt/res-mana/deploy-be.sh` với commit SHA này" qua Systems Manager; script trên máy tự kiểm tra SHA có thật
   trong `origin/main` rồi mới build.

### 1.2. Vì sao một EC2, không phải ECS hay S3 static

Ba ràng buộc của dự án quyết định điều này, không phải sở thích:

- **Frontend cần Node runtime, không chỉ file tĩnh.** Repo FE dùng `output: 'standalone'` trong `next.config.mjs`,
  tức có server-side rendering và route handler. Đẩy file lên S3 + CloudFront thì mất phần server. Muốn static thì
  phải viết lại FE.
- **Backend cần WebSocket, Redis và Prisma.** Ở đây WebSocket dùng cho cập nhật realtime (bảng bếp, sơ đồ bàn);
  Lambda/API Gateway không phải chỗ dễ làm việc đó cho người mới.
- **Đã có `docker-compose.yml` chạy được.** Dựng lại trên ECS nghĩa là viết lại cách triển khai từ đầu, trong khi
  mục tiêu là hiểu và vận hành được.

Cái giá phải trả, nói thẳng: **một máy là một điểm chết**. EC2 hỏng, hoặc ổ EBS hỏng, là cả hệ thống ngừng. Backup S3
giúp **dựng lại**, không giúp **chạy tiếp**. Đây là kiến trúc học việc và chạy nội bộ, không phải hệ thống bán hàng
cho chuỗi nhiều chi nhánh.

### 1.3. Từ điển — đọc một lần, hiểu cả tài liệu

| Khái niệm | Nghĩa trong hệ thống này |
|---|---|
| **EC2** | Máy chủ ảo chạy Linux. Bạn chịu trách nhiệm vá hệ điều hành, dung lượng đĩa, sao lưu. |
| **AMI** | Ảnh hệ điều hành dùng để tạo EC2. Ở đây dùng Amazon Linux 2023 (AL2023) — họ RHEL, dùng `dnf` chứ không phải `apt`. |
| **EBS** | Ổ đĩa gắn vào EC2. Volume `pgdata`/`redisdata` của Docker nằm trên ổ này. Volume sống sót qua lần tạo lại container, **chết** cùng EC2 nếu bật Delete on termination. |
| **Security Group** | Tường lửa ở mức EC2. Ở đây chỉ mở 80/443. Không có 22 nghĩa là không ai SSH được từ Internet — kể cả bạn. |
| **Elastic IP** | IPv4 tĩnh, giữ nguyên qua reboot. AWS **tính phí IPv4 kể cả khi đang gắn** vào máy đang chạy. |
| **DNS A record** | Bản ghi ánh xạ `example.com` → Elastic IP. Không có nó thì Caddy không xin được chứng chỉ. |
| **Caddy** | Reverse proxy nhận HTTPS, tự xin và tự gia hạn chứng chỉ Let's Encrypt. Vì nó lo TLS nên **không cần ACM**. |
| **Image / container / volume** | Image là bản đóng gói; container là tiến trình chạy từ image; volume giữ dữ liệu ngoài vòng đời container. Xoá container không mất dữ liệu trong volume; `docker compose down -v` thì mất. |
| **CI / CD** | CI kiểm tra build/lint/test trên máy GitHub. CD đưa commit đã kiểm tra lên máy chủ. |
| **IAM role / OIDC** | OIDC là cách GitHub chứng minh "tôi là repo X, nhánh main" để đổi lấy credential AWS **sống vài chục phút**. Nhờ vậy không phải lưu access key dài hạn trong GitHub. |
| **Instance profile** | Cách gắn một IAM role vào EC2. Phần mềm trên máy (SSM Agent, AWS CLI) tự lấy credential từ đây — không có file key nào trên đĩa. |
| **SSM Run Command** | Dịch vụ gửi lệnh shell tới SSM Agent trên EC2. Pipeline dùng nó thay cho SSH. Quyền này mạnh: ai sửa được workflow trên `main` là chạy được lệnh trên máy. |
| **S3** | Nơi giữ bản `pg_dump` ngoài EC2. Không phải database, không query được — chỉ là chỗ cất file. |
| **Prisma migration / seed** | Migration đổi cấu trúc bảng; seed thêm dữ liệu nền (admin, role, danh mục tài khoản). Phải chạy **trước** khi mở API lần đầu, nếu không API chết với lỗi `P2021` (bảng không tồn tại). |
| **AOF** | Append Only File của Redis: ghi lại từng lệnh ghi xuống đĩa. Bật sẵn trong compose để restart container không mất số tồn kho đã trừ. |

### 1.4. Tiền — biết trước khi bấm Launch

Các khoản **có tính phí** trong kiến trúc này, xếp theo mức độ dễ làm bạn bất ngờ:

1. **EC2 chạy 24/7.** `t3.small` là loại rẻ, nhưng tính theo giờ và không tự dừng. Đây là khoản lớn nhất.
2. **Elastic IP / public IPv4.** AWS tính phí địa chỉ IPv4 công khai kể cả khi máy đang chạy bình thường.
3. **EBS.** Ổ 40 GiB gp3 tính theo GB-tháng. Dung lượng này cần cho build image, nên đừng cắt xuống 8 GiB.
4. **Route 53 hosted zone**, nếu bạn dùng Route 53 thay vì DNS sẵn có (~0,5 USD/tháng/zone, cộng phí query).
5. **S3** dung lượng dump + request. Với DB vài trăm MB thì không đáng kể.
6. **Data transfer** ra Internet, và **CloudWatch custom metric** nếu làm mục 21.4.

Số tiền tuyệt đối thay đổi theo Region và theo thời điểm — **đừng tin một con số trong tài liệu, kể cả tài liệu này**.
Cách lấy số đúng: AWS Console → **Billing and Cost Management → Bills**, xem sau 1–2 ngày chạy thật; và
[AWS Pricing Calculator](https://calculator.aws/) để dự tính trước. Mục 3 làm budget cảnh báo trước khi tạo bất cứ thứ gì.

Với tài khoản Free Plan có credit: credit dùng hết thì Free Plan có thể kết thúc **sớm hơn ngày ghi trên màn hình**, và
các máy đang chạy bắt đầu bị tính tiền thật. Đây là lý do mục 3 không phải bước "làm sau cũng được".

---
## 2. Kiểm tra repo trước khi tạo hạ tầng

**Vì sao:** mọi lệnh trong tài liệu này giả định repo đang ở một trạng thái cụ thể — tên service trong compose, tên
container, cổng, đường dẫn script. Nếu bạn cài một bản khác, các lệnh `deploy-be.sh` sẽ không tìm thấy container
`res-mana-be`. Kiểm tra 5 phút ở đây tiết kiệm một giờ gỡ rối sau.

### 2.1. Năm thứ phải khớp

**Làm** — mở các file sau trên GitHub (hoặc trong bản clone ở máy bạn) và đối chiếu:

| File | Cần thấy | Ảnh hưởng tới đâu |
|---|---|---|
| `docker-compose.yml` (BE) | services `be`, `postgres`, `redis`; `container_name: res-mana-be`, `res-mana-postgres`; network ngoài tên `res-mana` | Mọi lệnh `docker compose` và `docker inspect res-mana-be` trong mục 15 |
| `Dockerfile` (BE) | `HEALTHCHECK ... localhost:4000/health`, `EXPOSE 4000` | Script deploy chờ trạng thái `healthy`; không có healthcheck thì nó chờ mãi rồi báo lỗi |
| `deploy/proxy/Caddyfile` | site `{$DOMAIN}` → `fe:3000`, site `api.{$DOMAIN}` → `be:4000` | Quyết định toàn bộ URL trong env và OAuth |
| `docker-compose.yml` (FE) | service `fe`, `container_name: res-mana-fe`, `NEXT_PUBLIC_*` truyền bằng `build.args` | Đổi API phải build lại FE, không sửa env lúc chạy |
| `package.json` (BE) | script `deploy:prepare:prod` | Bước migrate/seed ở mục 11.3.3 |

Xác nhận nhanh trên máy bạn (nếu đã clone repo):

```bash
# máy bạn
grep -n 'container_name\|external' restaurant-management-system/docker-compose.yml
grep -n 'reverse_proxy\|{\$DOMAIN}' restaurant-management-system/deploy/proxy/Caddyfile
```

**Đúng phải thấy:** `container_name: res-mana-be`, `container_name: res-mana-postgres`, `name: res-mana` + `external: true`,
và hai dòng `reverse_proxy fe:3000` / `reverse_proxy be:4000`.

### 2.2. Chốt một quyết định: domain gốc hay `app.`

**Vì sao:** đây là quyết định **không sửa sau 30 phút được**. `NEXT_PUBLIC_*` được nhúng vào bundle FE lúc build, và
`FRONTEND_URL` quyết định CORS + cookie. Đổi domain về sau nghĩa là sửa 2 file env, build lại FE, và sửa OAuth redirect.

Cấu hình thực tế trong `deploy/proxy/Caddyfile` phục vụ FE ở **domain gốc**:

```caddyfile
{$DOMAIN} {          # example.com   -> FE
	handle /api/* { reverse_proxy fe:3000 }
	handle        { reverse_proxy fe:3000 }
}
api.{$DOMAIN} {      # api.example.com -> BE
	reverse_proxy be:4000
}
```

Nhưng file `.env.production.example` của cả hai repo lại đang ghi `https://app.abc.com`. Hai thứ này **không khớp nhau**.
Chọn một trong hai, đừng để lẫn:

| Phương án | Caddyfile | `FRONTEND_URL` / `NEXT_PUBLIC_URL` | Ghi chú |
|---|---|---|---|
| **A. Domain gốc** (khuyến nghị, ít sửa nhất) | giữ nguyên | `https://example.com` | Chỉ sửa env, không đụng code |
| **B. `app.`** | đổi dòng site đầu thành `app.{$DOMAIN} {` | `https://app.example.com` | Phải tạo thêm A record `app`, và mọi URL trong env đổi theo |

Tài liệu này đi **phương án A** và ghi rõ ở mọi chỗ env cần `https://<DOMAIN>` không có `app.`.

### 2.3. Điều không được làm

- **Không chạy `npm run data:vn` trên hệ thống công khai.** Script này tạo hàng loạt tài khoản với mật khẩu mẫu
  `123456`, gồm cả admin. Seed nền ở mục 11 là chuyện khác.
- **Không commit `.env.production`.** `.gitignore` đã chặn; đừng dùng `git add -f` để vượt qua.
- **Không sửa `.env.production.example`** rồi commit secret vào đó. File mẫu là file mẫu.

---

## 3. Tạo ngân sách cảnh báo trước

**Vì sao:** mọi thứ trong tài liệu này đều tính tiền theo giờ, và lỗi phổ biến nhất của người mới là **quên tắt máy**.
Budget không tự tắt EC2 — nó chỉ gửi email. Nhưng một email lúc 8 giờ sáng rẻ hơn nhiều so với hoá đơn cuối tháng.

### 3.1. Tạo budget

**Làm** — trong AWS Console:

1. Mở [Billing and Cost Management](https://console.aws.amazon.com/costmanagement/).
2. Menu trái → **Budgets** → nút **Create budget**.
3. Chọn **Use a template (simplified)** nếu có, hoặc **Customize (advanced)** → **Cost budget** → **Next**.
4. **Budget name:** `restaurant-lab-monthly`.
5. **Period:** Monthly. **Budget amount:** chọn **Fixed** và nhập số bạn chấp nhận mất trong một tháng (ví dụ `10` USD).
   Đừng nhập 0 — budget 0 kích hoạt cảnh báo ngay từ đồng đầu tiên và bạn sẽ bỏ qua email.
6. **Configure alerts** — thêm hai ngưỡng:
   - **50%** của budget, **Actual** spend.
   - **80%** của budget, **Actual** spend.
   Thêm ngưỡng thứ ba **100% Forecasted** nếu muốn biết trước khi vượt.
7. **Email recipients:** email của bạn. Nếu có nút **Add SNS topic** thì bỏ qua — email trực tiếp là đủ.
8. **Create budget**.

**Đúng phải thấy:** budget xuất hiện trong danh sách, có 2–3 alert. AWS gửi email xác nhận subscription —
**phải bấm xác nhận trong email**, nếu không cảnh báo không bao giờ tới.

**Sai thì sao:**

- Không nhận được email nào → kiểm tra hộp thư spam, và kiểm tra alert có ghi đúng địa chỉ.
- Budget hiện 0 USD nhưng máy đang chạy → bình thường, dữ liệu chi phí trễ vài giờ đến một ngày. Xem số thật ở
  **Billing → Bills**.

### 3.2. Biết chỗ xem tiền thật

**Billing → Bills** cho số theo dịch vụ và theo ngày. Đây là nơi duy nhất trả lời được "hôm nay tôi tiêu bao nhiêu",
budget chỉ là cảnh báo theo ngưỡng. Với tài khoản có credit, xem thêm **Billing → Credits** để biết credit còn bao nhiêu
và dịch vụ nào được trừ vào credit.

---

## 4. Ghi thông số Project và tạo role cho EC2

### 4.1. Lấy Region và Account ID

**Vì sao:** Region là biến gây lỗi nhiều thứ hai sau mật khẩu. EC2 ở Sydney nhưng IAM policy ghi `us-east-1` thì SSM
không bao giờ thấy instance, và thông báo lỗi chỉ nói "instance not found".

**Làm:**

1. Mở [AWS Settings](https://settings.aws.com/) → **Project** → chọn Project của bạn.
2. **Overview → Additional Info**: ghi lại **Region** và **AWS account ID** (12 chữ số).
3. Mở [AWS Console](https://console.aws.amazon.com/), góc trên phải kiểm tra Region đã đúng chưa — **mọi trang Console
   sau đây phải cùng Region này**.

Region thường gặp với tài khoản có địa chỉ liên hệ châu Á là **Sydney (`ap-southeast-2`)**. Không tự chọn Singapore
nếu Project của bạn không cho phép.

**Đúng phải thấy:** sổ ghi giá trị có `AWS_REGION` và `AWS_ACCOUNT_ID` đã điền.

Nếu chưa có Project: AWS Settings → **Create project**, đặt tên `restaurant-management`, tạo xong mở Project rồi làm lại
bước trên. Region được AWS gán sẵn cho Project và không phải lúc nào cũng đổi được.

### 4.2. Tạo IAM role cho EC2

**Vì sao:** role này cho phép **phần mềm trên máy** (SSM Agent, AWS CLI dùng để đẩy backup lên S3) lấy credential tạm
từ AWS. Nhờ nó bạn không cần SSH bằng mật khẩu và không có file access key nào trên máy. Đừng nhầm với role GitHub ở
mục 14 — hai role khác nhau, dùng cho hai việc khác nhau.

**Làm:**

1. Mở [IAM Console](https://console.aws.amazon.com/iam/).
2. Menu trái → **Roles** → **Create role**.
3. **Trusted entity type:** **AWS service**. **Use case:** **EC2** → **Next**.
4. Ở ô tìm kiếm policy, gõ `AmazonSSMManagedInstanceCore` → tick vào → **Next**.
   - Policy này cho SSM Agent đăng ký máy với Systems Manager và nhận lệnh. Đây là toàn bộ quyền cần cho bước này.
5. **Role name:** `restaurant-ec2-role` → **Create role**.

**Đúng phải thấy:** role `restaurant-ec2-role` tồn tại, tab **Permissions** có đúng một policy
`AmazonSSMManagedInstanceCore`.

**Sai thì sao:** nếu bước 4 không tìm ra policy, bạn đang ở sai Region hoặc sai giao diện IAM cũ. Managed policy của AWS
là toàn cầu; không tìm thấy nghĩa là ô tìm kiếm đang lọc theo loại khác — chọn filter **AWS managed** .

Chưa gắn quyền S3 ở đây. Quyền S3 thêm ở mục 13 sau khi biết tên bucket — cố ý, để policy không phải sửa hai lần.

---

## 5. Tạo máy EC2

Đây là mục dài nhất của phần hạ tầng. Làm chậm, đọc **Vì sao** ở các bước có đánh dấu.

### 5.1. Mở màn hình Launch

**Làm:** [EC2 Console](https://console.aws.amazon.com/ec2/) → menu trái **Instances** → nút cam **Launch instances**.

Màn hình Launch instances chia làm các khối từ trên xuống: **Name and tags**, **Application and OS Images**,
**Instance type**, **Key pair**, **Network settings**, **Configure storage**, **Advanced details**. Đi lần lượt.

### 5.2. Điền từng khối

**1. Name and tags** → Name: `restaurant-prod-1`. Tên này chỉ để bạn đọc trong Console; nó không trở thành hostname.

**2. Application and OS Images (Amazon Machine Image)** → chọn **Amazon Linux 2023 AMI**.
- Kiểm tra **Architecture: 64-bit (x86_64)**. Ghi nhớ lựa chọn này: lệnh cài Docker Compose ở mục 8 phải khớp
  (`x86_64`). Chọn ARM/Graviton thì phải dùng file `aarch64`, sai một chữ là binary không chạy.
- Không chọn "Amazon Linux 2" — hết hỗ trợ dài hạn, và hướng dẫn này dùng gói của AL2023.

**3. Instance type** → `t3.small` (2 vCPU, 2 GiB RAM).
- Nếu Console ghi **Free tier eligible** thì loại này được miễn một phần theo chương trình; vẫn tiêu credit.
- **2 GiB RAM là ít.** Docker build NestJS (TypeScript + Prisma) và Next.js cùng lúc sẽ bị hệ điều hành kill tiến trình.
  Đó là lý do mục 8 tạo swap 4 GiB, và mục 16 đặt `concurrency` để hai repo không build cùng lúc.

**4. Key pair** → **Proceed without a key pair**.
- Bạn sẽ vào máy bằng Session Manager (mục 8), không cần SSH key. Muốn SSH sau này thì làm mục 21.1.

**5. Network settings** → **Edit**:
- **VPC:** VPC mặc định (nếu có nhiều, chọn VPC có Internet Gateway).
- **Subnet:** chọn subnet **public** — subnet có route `0.0.0.0/0 → igw-...`. Không chắc thì mở EC2 → **Subnets**,
  xem cột **Route table** trỏ tới bảng có default route đi Internet Gateway.
- **Auto-assign public IP:** **Enable**. Không bật thì máy không ra được Internet, không tải được package, không gọi
  được SSM.
- **Firewall (security groups):** **Create security group**, name `restaurant-prod-sg`.
- **Inbound rules:** chỉ hai dòng — **HTTP / TCP / 80 / `0.0.0.0/0`** và **HTTPS / TCP / 443 / `0.0.0.0/0`**.
- **Không thêm** 22, 3000, 4000, 5432, 6379. Caddy là cửa duy nhất; ba cổng sau chỉ dùng trong mạng Docker.
- **Outbound:** để mặc định (allow all).

**6. Configure storage** → **40 GiB**, type **gp3**, **Encrypted**.
- 40 GiB không phải để chứa dữ liệu mà để **build image**. Mỗi lần build, Docker để lại layer cũ; 8 GiB sẽ đầy ở lần
  build thứ ba, và lỗi hiện ra là `no space left on device` giữa lúc build.
- Ghi lại trạng thái cờ **Delete on termination**: mặc định **bật** cho ổ root. Nghĩa là Terminate instance sẽ **xoá ổ
  và mọi volume `pgdata`**. Đây chính là lý do backup S3 ở mục 13 là bắt buộc, không phải tuỳ chọn.

**7. Advanced details** (mở rộng xuống cuối):
- **IAM instance profile:** chọn `restaurant-ec2-role`. Không có mục này nghĩa là role ở mục 4.2 chưa tạo xong hoặc
  đang ở sai Region.
- Để nguyên các mục khác (User data, Metadata options...). Metadata sẽ cứng hóa ở mục 21.2.

**8. Launch instance.**

### 5.3. Kiểm tra máy đã sống

**Vì sao:** máy "Running" chỉ nghĩa là hypervisor đang chạy máy ảo, chưa nghĩa là hệ điều hành lên được. Hai status
check mới là hệ điều hành và mạng.

**Làm:** EC2 → **Instances** → chọn `restaurant-prod-1` → tab **Status check**. Đợi đến khi cột **Status check** ghi
**3/3 checks passed** (giao diện cũ hiện **2/2**). Mất 1–3 phút.

**Đúng phải thấy:** **Instance state: Running**, **Status check: 3/3 passed**, và cột **Public IPv4 address** có địa chỉ.
Sao chép **Instance ID** vào sổ ghi giá trị.

**Sai thì sao:**

- Kẹt ở `Initializing` quá 5 phút → xem **Actions → Monitor and troubleshoot → Get system log**. Lỗi hay gặp là thiếu
  dung lượng hoặc AMI hỏng; cách nhanh nhất là Terminate và tạo lại.
- `1/3 checks passed` (hoặc `2/2` → `1/2`) → thường là mạng: subnet không có route ra Internet Gateway.
- Không có Public IPv4 → Auto-assign public IP để **Disable** lúc tạo. Sửa bằng cách gắn Elastic IP ở mục 6 —
  Elastic IP gắn vào máy vẫn cho máy địa chỉ công khai.

---

## 6. Gắn Elastic IP

**Vì sao:** Public IPv4 tự gán **đổi mỗi lần stop/start máy**. Nếu DNS trỏ vào địa chỉ tạm đó, một lần reboot là website
chết mà không ai đụng gì vào code. Elastic IP là địa chỉ tĩnh.

**Làm:**

1. EC2 Console → menu trái, mục **Network & Security → Elastic IPs**.
2. **Allocate Elastic IP address** → **Allocate**. (Network border group để mặc định; nếu Console hỏi tag, bỏ qua.)
3. Chọn IP vừa tạo → **Actions → Associate Elastic IP address**.
4. **Resource type:** **Instance**. **Instance:** chọn `restaurant-prod-1`. **Private IP address:** để trống (tự chọn).
5. **Associate**.

**Đúng phải thấy:** dòng Elastic IP có cột **Associated instance** là `restaurant-prod-1`, và tab Instances của máy
hiện **Elastic IP address** thay cho public IP cũ. Ghi địa chỉ này vào sổ (`ELASTIC_IP`).

**Sai thì sao:**

- Nếu trước đó máy đã có public IPv4 tự gán, địa chỉ đó **vẫn còn** và vẫn tính phí. Kiểm tra: EC2 → Instances → cột
  **Public IPv4 address** phải bằng Elastic IP. Nếu khác, release cái cũ bằng cách… không release được trực tiếp —
  public IPv4 tự gán mất khi stop/start. Cách gọn: **Stop** rồi **Start** máy, địa chỉ tạm sẽ đổi và thường về đúng
  Elastic IP.
- Elastic IP tính phí **kể cả khi đang gắn**. Khi dọn lab ở mục 23 phải **Release**, không chỉ Disassociate.

---

## 7. Trỏ domain về Elastic IP

**Vì sao:** Caddy xin chứng chỉ Let's Encrypt bằng cách chứng minh bạn kiểm soát domain. Nó chỉ làm được khi
`example.com` và `api.example.com` đã trỏ đúng máy **và** cổng 80/443 đã thông. Làm DNS trước, đợi lan truyền, rồi mới
bật Caddy ở mục 11.

### 7.1. Phương án A — DNS đang ở nhà đăng ký hoặc Cloudflare (không cần Route 53)

**Vì sao chọn cách này:** chuyển nameserver sang Route 53 mất vài giờ lan truyền và thêm một dịch vụ tính tiền. Nếu
domain đã có DNS chạy được, thêm hai bản ghi A là xong.

**Làm:** mở trang quản lý DNS của nhà đăng ký (hoặc Cloudflare → **DNS → Records**), tạo hai bản ghi:

| Type | Name | Value | TTL | Proxy (Cloudflare) |
|---|---|---|---|---|
| A | `@` (hoặc để trống) | `<ELASTIC_IP>` | 300 | **DNS only** (đám mây xám) |
| A | `api` | `<ELASTIC_IP>` | 300 | **DNS only** (đám mây xám) |

**Cảnh báo Cloudflare:** nếu để đám mây cam (**Proxied**), Cloudflare đứng giữa và Caddy không xin được chứng chỉ theo
cách của nó, đồng thời chứng chỉ sẽ là của Cloudflare. Chọn **DNS only** ở giai đoạn này. Muốn dùng proxy Cloudflare
thì đó là một cấu hình khác, làm sau khi hệ thống đã chạy.

### 7.2. Phương án B — dùng Route 53

**Làm:**

1. [Route 53 Console](https://console.aws.amazon.com/route53/) → **Hosted zones** → **Create hosted zone**.
2. **Domain name:** `example.com`. **Type:** **Public hosted zone** → **Create**.
3. Mở hosted zone, ghi lại 4 dòng **NS** (nameservers).
4. Tại nhà đăng ký domain, thay nameserver bằng đúng 4 dòng đó. Bước này ở ngoài AWS và **mất từ vài chục phút tới 48 giờ**.
5. Trong hosted zone → **Create record** hai lần: **A**, name để trống (root) và name `api`, value `<ELASTIC_IP>`, TTL 300.

**Đúng phải thấy:** chỉ tạo hosted zone mà chưa đổi nameserver thì DNS bên ngoài **vẫn dùng DNS cũ**. Kiểm tra bằng
`nslookup` ở bước sau — nếu nó trả về NS của nhà đăng ký cũ thì bạn chưa đổi.

### 7.3. Kiểm tra DNS đã đúng chưa

**Làm** — chạy trên **máy bạn** (Windows: PowerShell hoặc Git Bash):

```bash
nslookup example.com
nslookup api.example.com
```

Linux/macOS có thể dùng `dig +short example.com`.

**Đúng phải thấy:** cả hai tên trả về **đúng `<ELASTIC_IP>`**, không phải IP của Cloudflare hay IP cũ. Nếu máy bạn
đang cache DNS cũ, thử trên điện thoại dùng 4G.

**Sai thì sao:**

| Hiện tượng | Nguyên nhân | Xử lý |
|---|---|---|
| Trả về `198.41.x.x` hoặc IP lạ | Bản ghi A chưa tạo, hoặc vẫn là parking page của nhà đăng ký | Kiểm tra lại record, xoá record A cũ nếu có |
| Trả về IP của Cloudflare | Record đang **Proxied** | Đổi sang **DNS only** |
| `NXDOMAIN` | Sai tên record (`api.example.com` phải tạo name=`api`, không phải `api.example.com`) | Sửa lại name |
| Trả về IP cũ | TTL chưa hết | Đợi TTL (300s) hoặc thử mạng khác |

**DỪNG.** Không bật Caddy khi DNS chưa đúng. Caddy sẽ thử xin chứng chỉ, thất bại, và Let's Encrypt có giới hạn số lần
thử — thử sai nhiều lần sẽ bị chặn tạm thời, khi đó bạn phải đợi chứ không sửa được bằng cấu hình.

---
## 8. Vào máy lần đầu và cài những gì cần thiết

### 8.1. Mở terminal trên EC2 bằng Session Manager

**Vì sao:** security group không mở cổng 22, nên SSH không vào được — và đó là điều mình muốn. Session Manager mở
terminal **qua SSM Agent** (agent có sẵn trên AMI, dùng role `restaurant-ec2-role` để xác thực với AWS). Không SSH key,
không cổng công khai, và mọi phiên đều ghi vết trong AWS.

**Làm:**

1. EC2 Console → **Instances** → chọn `restaurant-prod-1` (**đang Running**) → nút **Connect** (góc trên phải).
2. Tab **EC2 Instance Connect** → **KHÔNG chọn**. Tab **Session Manager** → chọn ô thứ ba ghi
   *Maximum security / IAM authentication* → nút **Connect** (góc dưới phải).
3. Terminal mở trong trình duyệt, prompt hiện `ssm-user@ip-10-0-x-x:~$`.

**Đúng phải thấy:** một terminal có prompt `ssm-user@...`. Bạn đang là user `ssm-user` (có sudo, không có home thật).

**Sai thì sao:**

- Nút **Connect** mờ hoặc Session Manager báo *instance not connected*:
  - Đúng Region chưa? (lỗi số 1)
  - Instance có role `restaurant-ec2-role`? Xem EC2 → Instance → tab **Security** → **IAM role**.
  - Máy có ra được Internet không? Không có outbound HTTPS thì SSM Agent không đăng ký được.
- Kiểm tra bằng SSM: Systems Manager Console → **Fleet Manager → Managed nodes**. Máy phải xuất hiện ở đó thì
  Session Manager và Run Command mới dùng được.

### 8.2. Cài gói hệ điều hành

**Vì sao từng gói:**

- `docker` — chạy toàn bộ stack.
- `git` — clone hai repo và cho script deploy `git fetch` lấy đúng commit.
- `cronie` — AL2023 **không** có cron mặc định; cần nó để chạy backup 02:30 hằng ngày.
- `nano` — sửa file trên máy. Có thể dùng `vi`, nhưng nano dễ hơn cho người mới.

**Làm** — trên EC2:

```bash
sudo -iu ec2-user
sudo dnf update -y
sudo dnf install -y docker git nano cronie
sudo systemctl enable --now docker
sudo systemctl enable --now crond
sudo usermod -aG docker ec2-user
exit
```

Giải thích hai dòng dễ bỏ qua: `enable --now` vừa bật ngay vừa cho tự khởi động cùng máy (reboot xong Docker tự lên,
container `restart: unless-stopped` tự chạy lại — đây là điều làm hệ thống sống lại sau khi reboot). `usermod -aG docker`
thêm `ec2-user` vào group `docker` để gõ `docker` không cần `sudo` — nhưng group chỉ có hiệu lực ở **phiên mới**.

### 8.3. Mở phiên mới rồi kiểm tra

**Vì sao:** bỏ qua bước này là nguồn gốc của lỗi `permission denied while trying to connect to the Docker daemon socket`,
loại lỗi mà bạn sẽ mất 20 phút mới hiểu vì mọi thứ khác đều đúng.

**Làm:** đóng phiên Session Manager (gõ `exit`, rồi bấm **Terminate session** ở thanh trên), bấm **Connect** lại, rồi:

```bash
sudo -iu ec2-user
docker version
docker ps
aws --version
sudo systemctl status amazon-ssm-agent --no-pager | head -5
```

**Đúng phải thấy:**

- `docker version` in ra cả **Client** và **Server** (có Server nghĩa là daemon chạy và bạn có quyền).
- `docker ps` in bảng rỗng với dòng tiêu đề `CONTAINER ID  IMAGE  ...` — không có lỗi permission.
- `aws --version` → `aws-cli/2.x ...` (AL2023 có AWS CLI v2 sẵn, không cần cài).
- `amazon-ssm-agent` → `Active: active (running)`.

### 8.4. Cài Docker Compose plugin nếu chưa có

**Vì sao:** gói `docker` trên AL2023 có thể không kèm Compose. Lệnh `docker compose` (có dấu cách) là plugin; bản cũ
`docker-compose` (có gạch nối) không dùng trong tài liệu này.

**Làm** — kiểm tra trước:

```bash
docker compose version
```

Nếu in ra `Docker Compose version vX.Y.Z` thì **bỏ qua phần còn lại của mục này**. Nếu báo `docker: 'compose' is not a
docker command`, cài binary chính thức:

```bash
sudo mkdir -p /usr/local/lib/docker/cli-plugins
sudo curl -fL https://github.com/docker/compose/releases/download/v5.8.1/docker-compose-linux-x86_64 \
  -o /usr/local/lib/docker/cli-plugins/docker-compose
sudo chmod +x /usr/local/lib/docker/cli-plugins/docker-compose
docker compose version
```

`v5.8.1` là bản mới nhất tại thời điểm viết (27/11/2026). Kiểm tra bản mới bằng cách mở
[docker/compose releases](https://github.com/docker/compose/releases/latest) — nếu khác, thay số trong URL. **Đừng**
dùng `latest` trong URL tải file, vì nó không tồn tại cho dạng binary trực tiếp.

Nếu máy là ARM (bạn đã chọn Graviton), đổi tên file thành `docker-compose-linux-aarch64`.

Cài thủ công **không tự cập nhật**. Mỗi vài tháng đối chiếu lại theo
[hướng dẫn Docker](https://docs.docker.com/compose/install/linux/).

**Đúng phải thấy:** `docker compose version` in ra `v5.8.1` (hoặc bản bạn chọn).

### 8.5. Tạo swap 4 GiB

**Vì sao:** `t3.small` có 2 GiB RAM. `nest build` (TypeScript + Prisma generate) và `next build` đều có lúc cần hơn 1 GiB
mỗi cái. Hết RAM, nhân Linux chọn một tiến trình để kill — thường là chính tiến trình build, và bạn thấy log
`Killed` không kèm giải thích. Swap chậm hơn RAM nhưng đủ để build xong thay vì chết giữa đường.

**Làm** — chạy một lần, trên EC2, user `ec2-user`:

```bash
sudo fallocate -l 4G /swapfile
sudo chmod 600 /swapfile
sudo mkswap /swapfile
sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
free -h
```

**Đúng phải thấy:** `free -h` có dòng `Swap:` với `4.0Gi` và cột `used` gần 0.

Ba dòng đầu giải thích nhanh: `fallocate` tạo file 4 GiB (nhanh, không ghi đầy đĩa); `chmod 600` để không ai đọc được
nội dung swap (swap chứa cả dữ liệu từ RAM); `mkswap`+`swapon` biến file thành swap đang dùng. Dòng `tee -a /etc/fstab`
là điều làm swap **quay lại sau reboot** — thiếu nó, reboot xong swap biến mất và lần build sau lại bị kill.

---

## 9. Clone hai repo và tạo network chung

### 9.1. Tạo thư mục và clone

**Vì sao dùng `/opt/res-mana`:** các script deploy và cron ở mục 13, 15 đều trỏ vào đường dẫn tuyệt đối này, chạy dưới
user `ec2-user`. Đặt ở `~/` cũng được nhưng phải sửa mọi chỗ — không đáng.

**Làm** — trên EC2, user `ec2-user`:

```bash
sudo mkdir -p /opt/res-mana
sudo chown ec2-user:ec2-user /opt/res-mana
cd /opt/res-mana
git clone https://github.com/BinhNguyen1912/restaurant-management-system.git
git clone https://github.com/BinhNguyen1912/restaurant-management-system-FE.git
ls -la
```

**Đúng phải thấy:** hai thư mục `restaurant-management-system` và `restaurant-management-system-FE`.

Hai repo hiện **public** nên clone bằng HTTPS không cần token. Nếu sau này chuyển sang private, EC2 cần quyền đọc repo
bằng cơ chế riêng (deploy key hoặc GitHub App), và bước `git fetch origin main` trong script deploy ở mục 15 sẽ hỏng với
`Authentication failed` — biết trước để không mất buổi tối.

### 9.2. Tạo Docker network dùng chung

**Vì sao:** ba compose file (BE, FE, proxy) là ba "dự án" Docker riêng. Network `external: true` khai trong cả ba nghĩa
là: **Docker không tạo hộ**, phải tồn tại trước. Nhờ network chung này Caddy gọi được `fe:3000` và `be:4000` bằng tên
container, dù chúng thuộc hai compose khác nhau.

**Làm:**

```bash
docker network create res-mana
docker network ls | grep res-mana
```

**Đúng phải thấy:** một dòng `res-mana   bridge   local`.

**Sai thì sao:** chạy `docker network create` hai lần sẽ báo `network with name res-mana already exists` — vô hại, nghĩa
là đã có. Lỗi thật là **chưa có** network mà đã `docker compose up`, khi đó Compose báo
`network res-mana declared as external, but could not be found`.

---
## 10. Điền file env cho hai repo

Hai file này chứa toàn bộ bí mật của hệ thống. Chúng nằm **trên EC2**, quyền `600`, không commit. Nếu mất nội dung, bạn
phải tạo lại chứ không lấy lại được từ đâu — với `ACCESS_TOKEN_SECRET` thì mất nghĩa là mọi người dùng bị đăng xuất.

### 10.1. Env backend

**Làm** — trên EC2:

```bash
cd /opt/res-mana/restaurant-management-system
cp .env.production.example .env.production
chmod 600 .env.production
nano .env.production
```

Sửa tối thiểu các dòng sau (giữ các dòng khác theo mẫu, điền giá trị thật nếu bạn dùng tính năng tương ứng):

```dotenv
DOMAIN=example.com

POSTGRES_USER=postgres
POSTGRES_PASSWORD=<mật khẩu Postgres>
POSTGRES_DB=ecommerce

Admin_email=admin@example.com
Admin_name=admin
Admin_password=<mật khẩu admin, khác mật khẩu Postgres>
ADMIN_ID=1

FRONTEND_URL=https://example.com

ACCESS_TOKEN_SECRET=<chuỗi ngẫu nhiên 1>
REFRESH_TOKEN_SECRET=<chuỗi ngẫu nhiên 2>

VNPAY_RETURN_URL=https://api.example.com/payment/vnpay/return
```

Tạo hai JWT secret bằng cách chạy **hai lần** trên máy bạn (không chạy trong log GitHub Actions, không chụp màn hình):

```bash
openssl rand -hex 32
openssl rand -hex 32
```

Hai giá trị phải **khác nhau**: dùng lại một secret cho cả access và refresh token làm mất tác dụng của việc tách hai
loại — một token bị lộ sẽ dùng được cho cả hai mục đích.

**Giải thích từng biến, theo mức độ quan trọng:**

| Biến | Bắt buộc | Vì sao |
|---|---|---|
| `DOMAIN` | Có | Caddy đọc biến này để biết tên miền nào phục vụ. Sai → Caddy phục vụ sai tên, HTTPS thất bại. |
| `POSTGRES_PASSWORD` | Có | Được ghép thẳng vào `DATABASE_URL` trong compose. Chứa ký tự đặc biệt là hỏng chuỗi kết nối — xem cảnh báo bên dưới. |
| `POSTGRES_DB` | Có | Script backup mặc định `ecommerce`. Đổi thì phải gọi backup kèm `DB_NAME=ecommerce_moi`. |
| `Admin_email`, `Admin_password` | Có | Tài khoản admin đầu tiên do seed ở mục 11 tạo. Không có nó, bạn không đăng nhập được vào UI để làm gì cả. |
| `FRONTEND_URL` | Có | Backend dùng để kiểm tra CORS và đặt cookie. Sai origin → đăng nhập "thành công" nhưng mọi request sau đó 401. |
| `ACCESS_TOKEN_SECRET`, `REFRESH_TOKEN_SECRET` | Có | Ký JWT. Đổi sau khi đã chạy = mọi người bị đăng xuất. |
| `VNPAY_*`, `RESEND_API_KEY`, `CLOUDINARY_*`, `PAYMENT_API_KEY` | Không | Chỉ cần nếu dùng thanh toán/email/upload. Để nguyên giá trị `xxxx` nghĩa là tính năng đó không chạy, không phải API chết. |
| `LOG_RETENTION_MONTHS` | Không | Số tháng giữ nhật ký; để trống = không dọn. |
| `TWO_FACTOR_ENFORCEMENT` | Không | Đang bị comment. **Bật `on` sau khi FE có màn hình đăng ký 2FA**, nếu bật trước thì mọi ADMIN bị khoá khỏi mọi route trừ `/auth/2fa/setup` và `/auth/logout`. |

**Cảnh báo về mật khẩu có ký tự đặc biệt.** Trong `docker-compose.yml`, chuỗi kết nối được ghép từ biến:

```text
DATABASE_URL: postgresql://${POSTGRES_USER}:${POSTGRES_PASSWORD}@postgres:5432/${POSTGRES_DB}?schema=public
```

Nghĩa là mật khẩu nằm **bên trong một URL**. Mật khẩu chứa `@`, `:`, `/`, `?`, `#` hoặc `$` sẽ làm URL bị cắt sai chỗ, và
API chết với `P1000`/`P1001` dù mật khẩu đúng. Cách an toàn nhất: dùng mật khẩu **chỉ gồm chữ và số**, ví dụ:

```bash
openssl rand -hex 24
```

Không thêm dấu nháy quanh giá trị trong file env, không có khoảng trắng hai bên dấu `=`. Một khoảng trắng thừa sau `=`
trở thành một phần của mật khẩu và lỗi hiện ra ở tận bước đăng nhập.

**Đúng phải thấy:** `nano` lưu file (Ctrl+O, Enter, Ctrl+X) và `ls -l .env.production` hiện `-rw-------`.

### 10.2. Env frontend

**Làm** — trên EC2:

```bash
cd /opt/res-mana/restaurant-management-system-FE
cp .env.production.example .env.production
chmod 600 .env.production
nano .env.production
```

```dotenv
NEXT_PUBLIC_API_ENDPOINT=https://api.example.com
NEXT_PUBLIC_URL=https://example.com
NEXT_PUBLIC_GOOGLE_CLIENT_ID=<client id nếu dùng Google login>
NEXT_PUBLIC_GOOGLE_AUTHORIZED_REDIRECT_URI=https://example.com/auth/login/google
```

**Điểm quan trọng nhất của mục này:** các biến `NEXT_PUBLIC_*` được **nhúng vào bundle lúc `next build`**, không đọc lúc
chạy. Hệ quả thực tế:

- Sửa `.env.production` của FE **không** làm website đổi. Phải build lại image (`docker compose build fe`).
- Giá trị này **ai cũng đọc được** từ trình duyệt. Đây là chỗ đặt URL và client ID công khai, **không** đặt secret.
- `NEXT_PUBLIC_URL` phải khớp site đầu tiên trong Caddyfile. Nếu Caddyfile phục vụ `{$DOMAIN}` mà biến ghi
  `https://app.example.com`, link trong email/OAuth sẽ trỏ tới subdomain không tồn tại.

---

## 11. Triển khai tay lần đầu — từng repo một

**Vì sao làm tay trước khi tự động:** pipeline ở mục 16 chạy đúng những lệnh dưới đây. Nếu chạy tay chưa được, pipeline
cũng không chạy được, và bạn sẽ phải đọc log của cả GitHub Actions lẫn SSM để tìm lỗi ở một nơi lẽ ra chỉ cần một lệnh
trên máy.

**Hai repo là hai đơn vị triển khai độc lập.** Chúng gặp nhau ở đúng hai chỗ: Docker network `res-mana`, và file
`Caddyfile` (nằm trong repo BE, thư mục `deploy/proxy`). Mọi lệnh `docker compose` đọc file trong **thư mục bạn đang
đứng**, nên đứng sai repo là chạy nhầm compose — không có thông báo lỗi, chỉ có hành vi khó hiểu về sau.

### 11.1. Bản đồ: việc nào thuộc repo nào

| Việc | Repo | Thư mục trên EC2 | File compose | Container sinh ra |
|---|---|---|---|---|
| Postgres, Redis, API | BE | `/opt/res-mana/restaurant-management-system` | `docker-compose.yml` | `res-mana-postgres`, `res-mana-redis`, `res-mana-be` |
| Giao diện web | FE | `/opt/res-mana/restaurant-management-system-FE` | `docker-compose.yml` | `res-mana-fe` |
| Caddy (80/443, TLS) | BE | `/opt/res-mana/restaurant-management-system` | `deploy/proxy/docker-compose.yml`, luôn thêm `-f` | `res-mana-proxy` |

Thứ tự dưới đây **không tuỳ ý**, và mỗi dòng ghi rõ hỏng thì hỏng thế nào:

1. **Postgres + Redis** (repo BE) — `be` khai `depends_on` hai service này với điều kiện `service_healthy`. Bật `be`
   trước thì Compose đứng chờ, không báo lỗi rõ ràng.
2. **Migration + seed** (repo BE) — API đọc DB ngay khi khởi động; bảng chưa có thì `P2021` và container restart liên tục.
3. **Permission** (repo BE) — bảng quyền trống thì mọi route có guard trả 403, kể cả ADMIN. Không có triệu chứng nào ở
   tầng hạ tầng, nên đây là bước dễ bị bỏ nhất.
4. **Backend** (repo BE) — phải `healthy` thì Caddy mới có gì để chuyển tiếp.
5. **Frontend** (repo FE) — Caddy gọi `fe:3000`; bật Caddy trước bước này thì 502.
6. **Caddy** (repo BE) — chỉ sau khi DNS ở mục 7.3 đã đúng, vì nó xin chứng chỉ TLS cho domain bạn khai.

Bước 1–4 ở đường ray A (backend), bước 5 ở đường ray B (frontend), bước 6 quay lại repo BE.

### 11.2. Kiểm cú pháp cả ba file compose trước khi bật bất cứ thứ gì

```bash
cd /opt/res-mana/restaurant-management-system
docker compose --env-file .env.production config --quiet

cd /opt/res-mana/restaurant-management-system-FE
docker compose --env-file .env.production config --quiet

cd /opt/res-mana/restaurant-management-system
docker compose --env-file .env.production -f deploy/proxy/docker-compose.yml config --quiet
```

**Vì sao gộp cả ba vào một lượt:** lệnh `config --quiet` không khởi động gì, chỉ đọc compose + env và kiểm cú pháp. Kiểm
hết ngay bây giờ để không phải phát hiện lỗi env ở mục 11.5, sau khi đã build xong hai image mất 10–20 phút.

**Vì sao luôn có `--env-file .env.production`:** mặc định Compose đọc file tên `.env` (không có trong repo). Thiếu cờ
này, `${POSTGRES_PASSWORD}` được thay bằng chuỗi rỗng, Postgres khởi động với mật khẩu rỗng và bạn nhận một chuỗi lỗi khó
hiểu ở bước sau. **Mọi lệnh compose trong tài liệu này đều phải có cờ đó.**

**Đúng phải thấy:** cả ba lệnh không in gì.

**Sai thì sao:** `error while interpolating services.be.environment.DATABASE_URL: required variable POSTGRES_PASSWORD is
missing` → env chưa điền (mục 10.1), hoặc bạn đứng sai thư mục nên compose đang đọc file của repo kia.

### 11.3. Đường ray A — deploy backend, 5 bước

Từ đầu 11.3 đến hết 11.3.5, **chỉ đứng trong thư mục repo BE**. Mỗi khối lệnh dưới đây bắt đầu bằng `cd` để bạn không
phải nhớ mình đang ở đâu.

#### 11.3.1. Bật Postgres và Redis

```bash
cd /opt/res-mana/restaurant-management-system
docker compose --env-file .env.production up -d postgres redis
docker compose --env-file .env.production ps
```

**Đúng phải thấy:** `ps` có `res-mana-postgres` và `res-mana-redis`, cột **STATUS** ghi `Up ... (healthy)`. Mất 10–30
giây để chuyển từ `(health: starting)` sang `(healthy)`.

**Sai thì sao:**

- `(unhealthy)` ở postgres → `docker compose --env-file .env.production logs postgres --tail=50`. Hay gặp nhất là
  `POSTGRES_PASSWORD` rỗng, hoặc volume `pgdata` được tạo từ trước với mật khẩu khác. Trường hợp thứ hai: Postgres chỉ
  áp mật khẩu ở **lần khởi tạo volume đầu tiên**; đổi mật khẩu trong env sau đó không có tác dụng.
- `(unhealthy)` ở redis → `docker compose --env-file .env.production logs redis --tail=50`; thường là image không tải
  được, hoặc volume `redisdata` cũ khoá cổng.

#### 11.3.2. Build image `be`

```bash
cd /opt/res-mana/restaurant-management-system
docker compose --env-file .env.production build be
```

**Vì sao build riêng trước khi up:** đây là chỗ dễ bị kill vì thiếu RAM nhất (`nest build` + Prisma generate). Tách ra
để log lỗi hiện ngay tại đây thay vì lẫn trong lần khởi động container.

Mất khoảng **3–8 phút** trên t3.small. Đừng Ctrl+C giữa đường, kể cả khi có vẻ đứng ở `npm ci`.

**Đúng phải thấy:** dòng cuối `naming to docker.io/library/res-mana-be:latest` hoặc `Built`. Kiểm image đã có bằng
`docker images res-mana-be`.

**Sai thì sao:** `Killed` hoặc `exit code 137` → hết RAM. Kiểm tra `free -h` (swap 4 GiB phải có ở mục 8.5) và `df -h /`
(phải còn vài GiB). Chạy lại sau khi có swap.

#### 11.3.3. Migration và seed

```bash
cd /opt/res-mana/restaurant-management-system
docker compose --env-file .env.production run --rm be npm run deploy:prepare:prod
```

**Lệnh này làm đúng ba việc**, theo thứ tự trong `package.json`:

1. `prisma migrate deploy` — tạo/sửa bảng theo các file migration trong `prisma/migrations`. Chỉ áp migration chưa áp,
   không xoá dữ liệu.
2. `node dist/scripts/ScriptOfSystem/ledger-accounts.seed.js` — tạo danh mục tài khoản kế toán (sổ cái là append-only,
   báo cáo tính lại từ nó).
3. `node dist/scripts/ScriptOfSystem/index.js` — tạo role và tài khoản admin theo `Admin_email`/`Admin_password`.

Nó **không** chạy `create-permissions` — cố ý, vì script đó ghi đè bảng quyền (xem 11.3.4 và mục 15.4).

**Đúng phải thấy:** log Prisma `Applying migration ...`, rồi vài dòng seed, kết thúc không có `Error`. Container tự xoá
(`--rm`).

Mẹo kiểm nhanh ngoài log — chứng minh migration đã vào DB thật:

```bash
docker exec res-mana-postgres psql -U postgres -d ecommerce -c 'select count(*) from "_prisma_migrations";'
```

**Sai thì sao:**

- `Can't reach database server` → postgres chưa `healthy`. Quay lại 11.3.1.
- `P1000: Authentication failed` → mật khẩu trong `DATABASE_URL` không khớp với Postgres. Nếu volume `pgdata` đã tạo từ
  trước với mật khẩu khác, phải dùng đúng mật khẩu cũ hoặc tạo lại volume (tạo lại = **mất dữ liệu**, chỉ làm khi DB còn
  trống).
- `P3009: migrate found failed migrations` → có lần chạy migration hỏng trước đó. Đọc hướng dẫn trong thông báo, và xem
  trạng thái bằng `docker compose --env-file .env.production run --rm be npx prisma migrate status`.

**DỪNG.** Seed lỗi thì đừng bật API. Nó sẽ khởi động, đọc DB rỗng và chết ở chỗ khác với thông báo khó hiểu hơn nhiều.

#### 11.3.4. Cấp permission lần đầu

```bash
cd /opt/res-mana/restaurant-management-system
docker compose --env-file .env.production run --rm be \
  node dist/scripts/ScriptOfSystem/create-permissions.js
```

**Vì sao bước này bắt buộc ở lần deploy đầu:** bảng quyền khởi đầu **trống**. Guard đọc quyền theo route và theo role;
không tìm thấy dòng nào thì từ chối — chính sách là fail closed. Kết quả: bạn đăng nhập được bằng tài khoản admin vừa
seed, rồi mọi màn hình trả 403, không kèm dấu hiệu nào ở tầng hạ tầng (`ps` vẫn `healthy`, `/health` vẫn xanh).

**Vì sao chạy ở đây, trước 11.3.5:** script ghi bảng quyền, còn API giữ bộ quyền trong cache tiến trình. Chạy trước khi
API khởi động thì không phải restart. Nếu bạn chạy nó **sau** khi API đang chạy, phải
`docker compose --env-file .env.production restart be` thì thay đổi mới có hiệu lực (đây chính là lý do mục 15.4 luôn có
lệnh restart).

**Đường dẫn `dist/...` không phải `npm run create-permissions`:** script npm đó dùng `ts-node`, mà image production cài
`npm ci --omit=dev` — không có `ts-node`.

**Đúng phải thấy:** log liệt kê các permission được tạo, kết thúc không có `Error`.

**Sai thì sao:** `Can't reach database server` → chưa xong 11.3.3. Script này cũng cần Redis (nó xoá cache sau khi ghi):
`ECONNREFUSED redis:6379` → Redis chưa lên.

**Cảnh báo:** chạy lại lệnh này sẽ **ghi đè** mọi chỉnh tay bạn đã làm trên bảng quyền trong UI. Trên production, chụp
lại bảng quyền (hoặc dump DB) trước khi chạy.

#### 11.3.5. Bật backend và kiểm health

```bash
cd /opt/res-mana/restaurant-management-system
docker compose --env-file .env.production up -d be
docker compose --env-file .env.production ps
```

**Đúng phải thấy:** `res-mana-be` ở trạng thái `Up ... (healthy)`. Trạng thái này do `HEALTHCHECK` trong `Dockerfile`
gọi `curl localhost:4000/health` mỗi 30 giây; có `start-period` 20 giây nên đừng lo nếu 20 giây đầu còn
`health: starting`.

Kiểm tra không cần Caddy (gọi thẳng trong máy):

```bash
docker exec res-mana-be curl -fsS http://localhost:4000/health && echo
```

**Sai thì sao:** `(unhealthy)` hoặc `Restarting` → `docker compose --env-file .env.production logs be --tail=100`. Ba
nguyên nhân hay gặp, theo thứ tự:

1. `P2021` (bảng không tồn tại) → chưa chạy 11.3.3.
2. `ECONNREFUSED redis:6379` → Redis chưa lên, hoặc bị đẩy ra khỏi network (mục 19.2).
3. Thiếu biến môi trường bắt buộc → log ghi rõ tên biến.

Hết 11.3 là backend xong: `curl` được `/health` trong máy, DB có bảng, có admin, có quyền.

### 11.4. Đường ray B — deploy frontend, 4 bước

Từ đây đến hết 11.4, **đứng trong thư mục repo FE**. Đây là repo khác, compose khác, image khác — sai thư mục là sai
compose.

#### 11.4.1. Đứng đúng thư mục và kiểm env

```bash
cd /opt/res-mana/restaurant-management-system-FE
pwd
docker compose --env-file .env.production config --quiet
```

**Đúng phải thấy:** `pwd` in `/opt/res-mana/restaurant-management-system-FE`, lệnh thứ hai không in gì.

**Vì sao kiểm lại dù đã làm ở 11.2:** bạn vừa đi qua 5 bước của repo BE; `cd` là thứ dễ quên nhất trong cả tài liệu.
`pwd` là một dòng, rẻ hơn nhiều so với việc build nhầm image `be`.

#### 11.4.2. Build image `fe`

```bash
cd /opt/res-mana/restaurant-management-system-FE
docker compose --env-file .env.production build fe
```

**Vì sao FE phải build lại khi đổi biến, còn BE thì không:** biến `NEXT_PUBLIC_*` của Next.js được **nhúng vào bundle
lúc build**, không đọc lúc chạy. Đổi `NEXT_PUBLIC_API_URL` rồi chỉ `up -d fe` là bundle cũ vẫn nằm trong image, và trình
duyệt vẫn gọi địa chỉ cũ. Biến của BE thì đọc lúc chạy, nên chỉ cần recreate container.

Mất khoảng **3–10 phút**, lâu hơn BE một chút.

**Đúng phải thấy:** `naming to docker.io/library/res-mana-fe:latest` hoặc `Built`.

**Sai thì sao:** `next build` báo lỗi TypeScript → lỗi code, không phải lỗi hạ tầng; CI ở GitHub cũng sẽ đỏ như vậy và
không có cách nào sửa trên EC2.

#### 11.4.3. Bật frontend

```bash
cd /opt/res-mana/restaurant-management-system-FE
docker compose --env-file .env.production up -d fe
docker compose --env-file .env.production ps
```

**Đúng phải thấy:** `res-mana-fe` → `Up ... (healthy)`.

**Sai thì sao:** `Restarting` → `docker compose --env-file .env.production logs fe --tail=100`. Hạ tầng hay gặp nhất là
thiếu network `res-mana` (mục 9.2) — container lên nhưng không ai gọi tới được.

#### 11.4.4. Kiểm tra trong máy, chưa cần Caddy

FE **không publish cổng ra host** (cố ý: chỉ proxy được gọi tới). Nên kiểm tra bằng cách gọi từ bên trong container:

```bash
docker inspect res-mana-fe --format '{{.State.Health.Status}}'
docker exec res-mana-fe node -e "fetch('http://127.0.0.1:3000/').then(r=>console.log(r.status))"
```

**Đúng phải thấy:** `healthy`, rồi `200`. Dòng thứ hai dùng đúng lệnh mà `HEALTHCHECK` của image dùng, nên hai kết quả
phải khớp nhau.

Hết 11.4 là cả hai repo đã chạy, nhưng chưa ai từ Internet vào được: cổng 80/443 chưa có gì lắng nghe.

### 11.5. Bật Caddy — quay lại repo BE

Chỉ làm sau khi DNS ở mục 7.3 đã đúng.

```bash
cd /opt/res-mana/restaurant-management-system
docker compose --env-file .env.production -f deploy/proxy/docker-compose.yml \
  config --quiet
docker compose --env-file .env.production -f deploy/proxy/docker-compose.yml up -d
docker compose --env-file .env.production -f deploy/proxy/docker-compose.yml \
  logs --tail=80 caddy
```

**Vì sao `-f deploy/proxy/docker-compose.yml`:** proxy là compose **riêng**, không nằm trong compose gốc. Nó chỉ join
network `res-mana` và gắn file `Caddyfile` (đường dẫn `./Caddyfile` được tính **theo thư mục chứa file compose**, không
theo nơi bạn đang đứng — đây là lý do lệnh chạy từ thư mục repo BE vẫn đúng).

**Đúng phải thấy** trong log Caddy:

```text
caddy | serving initial configuration
caddy | certificate obtained successfully ... example.com
```

Lần đầu xin chứng chỉ mất 10–60 giây. Sau đó:

```bash
curl -fsS https://api.example.com/health && echo
curl -I https://example.com/
```

**Đúng phải thấy:** `curl` đầu trả JSON trạng thái; `curl -I` trả `HTTP/2 200`.

**Sai thì sao:**

| Triệu chứng | Nguyên nhân thường gặp | Kiểm tra |
|---|---|---|
| Caddy log `no such host` | DNS chưa trỏ đúng | `nslookup` lại ở mục 7.3 |
| `tls: cannot obtain certificate` | Cổng 80 không thông từ Internet | Security group có HTTP 80 từ `0.0.0.0/0`? |
| `502 Bad Gateway` | Caddy chạy nhưng `fe`/`be` không có trong network | `docker inspect res-mana-fe --format '{{json .NetworkSettings.Networks}}'` |
| Trang mặc định của Caddy | Biến `DOMAIN` rỗng | `docker exec res-mana-proxy env \| grep DOMAIN` |
| `curl` treo | Security group thiếu 443, hoặc máy đang chặn outbound | `curl -I http://example.com` thử cổng 80 |

### 11.6. Cập nhật về sau: chọn đúng repo trước khi chạy lệnh

Đây là phần bạn sẽ dùng nhiều nhất, và cũng là phần dễ sai nhất: sửa một dòng ở FE rồi chạy lệnh trong repo BE thì
không có gì hỏng, chỉ là bản sửa không lên.

| Bạn vừa sửa | Repo phải deploy | Build lại image? | Chạy migration? |
|---|---|---|---|
| Service/route/guard của BE | BE | có | không |
| `prisma/schema.prisma` + thư mục migration mới | BE | có | **có**, trước khi bật API |
| Trang/component/i18n của FE | FE | có | không |
| `.env.production` của BE | BE | không, chỉ recreate | không |
| `NEXT_PUBLIC_*` trong `.env.production` của FE | FE | **có** — giá trị nhúng lúc build | không |
| `Caddyfile` hoặc `deploy/proxy/docker-compose.yml` | BE, kèm `-f deploy/proxy/...` | không, chỉ recreate proxy | không |
| Thư viện mới trong `package.json` | repo tương ứng | có | không |

#### 11.6.1. Deploy lại backend, không qua CI

```bash
cd /opt/res-mana/restaurant-management-system
git pull --ff-only
docker compose --env-file .env.production build be
./deploy/backup/backup-postgres.sh                 # bỏ qua nếu lần này không có migration
docker compose --env-file .env.production run --rm be npm run deploy:prepare:prod
docker compose --env-file .env.production up -d be
docker compose --env-file .env.production ps
```

**Vì sao build trước khi dừng:** container `be` cũ vẫn phục vụ trong suốt thời gian build. Chỉ khi `up -d be` thì
container mới được tạo và cái cũ bị thay — thời gian gián đoạn còn vài giây, không phải 5 phút.

**Vì sao backup đứng trước migration:** migration là thao tác không lùi được bằng `git revert`. Có bản dump thì lùi được
bằng restore (mục 20.2). Không có migration mới thì bỏ qua bước này.

**Vì sao không chạy `docker compose up -d` trần:** lệnh đó recreate **mọi** service trong file, kể cả Postgres và Redis.
Chúng sẽ xuống và lên lại (dữ liệu vẫn còn trong volume, nhưng API mất kết nối vài giây). Chỉ định tên service.

#### 11.6.2. Deploy lại frontend, không qua CI

```bash
cd /opt/res-mana/restaurant-management-system-FE
git pull --ff-only
docker compose --env-file .env.production build fe
docker compose --env-file .env.production up -d fe
docker compose --env-file .env.production ps
```

Sửa xong trên trình duyệt mà vẫn thấy giao diện cũ: `Ctrl+Shift+R` trước, rồi mới kết luận là deploy hỏng. Next.js phục
vụ asset có hash trong tên, nhưng tab đang mở vẫn giữ bundle cũ.

#### 11.6.3. Deploy đúng một commit cụ thể (khi cần lùi bản)

```bash
cd /opt/res-mana/restaurant-management-system        # hoặc thư mục repo FE
git fetch origin
git checkout --detach <sha-40-ký-tự>
docker compose --env-file .env.production build <be|fe>
docker compose --env-file .env.production up -d <be|fe>
```

Quay lại bản mới nhất:

```bash
git checkout main
git pull --ff-only
```

`--detach` để bạn không tạo nhánh mới chỉ vì một lần lùi bản. Sau khi `checkout main`, chạy lại đúng hai lệnh build/up ở
trên thì mới thật sự quay về bản mới — `checkout` một mình chỉ đổi mã nguồn trên đĩa, image đang chạy vẫn là bản cũ.

### 11.7. Năm câu kiểm tra sau mỗi lần deploy

Chạy đủ năm dòng, đừng dừng ở dòng đầu:

```bash
cd /opt/res-mana/restaurant-management-system
docker compose --env-file .env.production ps
curl -fsS https://api.example.com/health && echo
docker inspect res-mana-be --format '{{.Created}}'          # thời điểm image được tạo
curl -fsS -o /dev/null -w '%{http_code}\n' https://example.com/
docker compose --env-file .env.production logs be --tail=20
```

**Đọc kết quả thế nào:**

- `ps`: `be`, `postgres`, `redis` đều `(healthy)`. Thiếu `postgres` trong danh sách nghĩa là nó đang ở compose khác —
  sai thư mục.
- `/health`: JSON trạng thái, không phải HTML của trang lỗi.
- `.Created` của image: phải gần thời điểm bạn vừa build. Nếu vẫn là giờ của lần trước, bước `build` đã không chạy hoặc
  bạn build ở repo khác.
- Mã HTTP của FE: `200`.
- 20 dòng log cuối: không có `Error`, không có chuỗi reconnect Redis lặp lại.

---

## 12. Kiểm tra ứng dụng thật (đừng dừng ở `/health`)

**Vì sao:** `curl /health` chỉ chứng minh tiến trình Node còn sống và trả được một chuỗi. Nó không chứng minh được DB đọc
được, Redis ghi được, cookie đặt đúng, hay WebSocket nối được. Đây là bốn thứ hay hỏng nhất, và đều hỏng **sau** khi
`/health` đã xanh.

### 12.1. Checklist bốn bước

Làm trên **máy bạn**, bằng trình duyệt mở `https://example.com`:

1. **Đăng nhập** bằng `Admin_email` / `Admin_password` trong `.env.production`.
   → Đăng nhập được nghĩa là: FE build đúng `NEXT_PUBLIC_API_ENDPOINT`, CORS đúng `FRONTEND_URL`, DB có user, JWT ký được.
2. **Mở một màn hình danh sách** (bàn, món, hoặc đơn).
   → Có dữ liệu nghĩa là API đọc Postgres được qua Prisma với `DATABASE_URL` đúng.
3. **Làm một thao tác ghi** (tạo/sửa một bản ghi rồi lưu). Rồi tải lại trang.
   → Dữ liệu còn đó nghĩa là ghi được (không phải chỉ cache).
4. **Mở hai tab** trên cùng một màn hình realtime (bảng bếp/sơ đồ bàn), thao tác ở tab này, xem tab kia.
   → Tab kia tự đổi nghĩa là WebSocket qua Caddy hoạt động. Đây là thứ dễ hỏng nhất khi đặt sau reverse proxy.

Kiểm tra ghi bằng DB, không cần tin vào UI:

```bash
# trên EC2
docker exec res-mana-postgres psql -U postgres -d ecommerce -c \
  "select count(*) from \"TableNode\";"
```

Và với Redis (tồn kho sống ở đây):

```bash
docker exec res-mana-redis redis-cli --scan --pattern 'ingredient:*' | head -5
```

**Đúng phải thấy:** `psql` trả số đếm, `redis-cli` liệt kê vài key `ingredient:<id>`. Nếu Redis rỗng, tồn kho chưa
được nạp — xem mục 20.3 (reconcile).

### 12.2. Ba thứ không kiểm tra được ở bước này

Ghi lại để không tự lừa mình: thanh toán thật, gửi email thật, và upload ảnh thật đều cần key của dịch vụ ngoài. Nếu bạn
để `xxxx` trong env thì các tính năng đó **không chạy**, và điều đó không có nghĩa hệ thống deploy sai.

---
## 13. Sao lưu PostgreSQL lên S3

**Vì sao phải làm ngay sau khi hệ thống chạy, chứ không phải "tuần sau":** volume `pgdata` nằm trên EBS của đúng một
máy. Cờ **Delete on termination** mặc định đang bật, nghĩa là một cú Terminate (hoặc một lỗi console) xoá luôn ổ và mọi
dữ liệu bán hàng. Chưa có backup nghĩa là chưa có hệ thống.

Redis thì **không cần backup**: tồn kho thật vẫn nằm trong `Ingredient.stock` ở Postgres, Redis chỉ giữ bản đang dùng để
trừ nhanh. Mất Redis thì dựng lại từ DB (mục 20.3). Đây là lý do repo chỉ có script backup Postgres.

### 13.1. Tạo bucket

**Làm** — [S3 Console](https://console.aws.amazon.com/s3/) → **Create bucket**:

1. **Bucket type:** **General purpose**.
2. **Bucket name:** duy nhất trên toàn AWS (mọi tài khoản), ví dụ `restaurant-backup-270660777767`. Chỉ chữ thường, số,
   dấu gạch nối. Ghi vào sổ (`BACKUP_BUCKET`).
3. **AWS Region:** **cùng Region với EC2**. Khác Region vẫn chạy được nhưng chậm và phát sinh phí transfer.
4. **Block all public access:** **ON** (mặc định). Giữ nguyên.
5. **Bucket Versioning:** tuỳ chọn. Bật thì chống ghi đè nhầm, nhưng bản cũ vẫn tính phí dung lượng.
6. **Default encryption:** **Server-side encryption with Amazon S3 managed keys (SSE-S3)** — mặc định, miễn phí.
7. **Create bucket**.
8. (Nên làm) Mở bucket → tab **Management** → **Create lifecycle rule**. Name `expire-old-backups`, phạm vi **Apply to all
   objects**, action **Expire current versions of objects** sau `400` ngày. Nếu đã bật Versioning, thêm
   **Permanently delete noncurrent versions** sau 30 ngày.

**Đúng phải thấy:** bucket xuất hiện trong danh sách, cột **Access** ghi `Bucket and objects not public`.

### 13.2. Cấp quyền S3 cho role EC2

**Vì sao phải viết policy riêng thay vì gắn `AmazonS3FullAccess`:** quyền tối thiểu. Role này chạy trên máy phục vụ
website công khai; gắn full access nghĩa là một lỗ hổng ở app có thể xoá sạch mọi bucket của tài khoản. Policy dưới đây
chỉ cho **đọc/ghi trong đúng prefix `postgres/`** của đúng một bucket.

**Làm:**

1. [IAM Console](https://console.aws.amazon.com/iam/) → **Roles** → mở `restaurant-ec2-role`.
2. **Add permissions** → **Create inline policy**.
3. Tab **JSON** → dán (thay tên bucket):

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "ListBackupPrefix",
      "Effect": "Allow",
      "Action": ["s3:ListBucket"],
      "Resource": "arn:aws:s3:::restaurant-backup-270660777767",
      "Condition": {"StringLike": {"s3:prefix": ["postgres", "postgres/*"]}}
    },
    {
      "Sid": "ReadWriteBackupObjects",
      "Effect": "Allow",
      "Action": ["s3:PutObject", "s3:GetObject"],
      "Resource": "arn:aws:s3:::restaurant-backup-270660777767/postgres/*"
    }
  ]
}
```

4. **Next** → **Policy name:** `restaurant-s3-backup` → **Create policy**.

Đọc policy này theo ba dòng quan trọng: `ListBucket` cần cho `aws s3 sync` (nó phải liệt kê đích để biết file nào đã có);
`PutObject` để tải lên, `GetObject` để tải về khi restore; và `Condition` trên `s3:prefix` chặn việc liệt kê ra ngoài
thư mục `postgres/`.

**Đúng phải thấy:** role có hai policy: `AmazonSSMManagedInstanceCore` và `restaurant-s3-backup`.

**Sai thì sao:** nếu bạn đổi tên bucket mà quên đổi trong policy, `aws s3 ls` sẽ trả `AccessDenied` — chứ không phải
`NoSuchBucket`. Thông báo đánh lừa: lỗi tên bucket thường hiện thành lỗi quyền.

### 13.3. Script đẩy backup lên S3

**Vì sao cần script bọc ngoài:** `deploy/backup/backup-postgres.sh` của repo chỉ ghi file vào `./backups/` trên EC2. Script
bọc này chạy nó rồi đồng bộ phần đuôi `.sql.gz` lên S3. Hai việc tách rời để có thể chạy backup local mà không cần S3.

**Làm** — trên EC2, user `ec2-user`, **đổi tên bucket trong script**:

```bash
cat > /opt/res-mana/backup-to-s3.sh <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
cd /opt/res-mana/restaurant-management-system
bash ./deploy/backup/backup-postgres.sh
aws s3 sync ./backups/ s3://restaurant-backup-270660777767/postgres/ \
  --exclude "*" --include "*.sql.gz"
EOF
chmod 700 /opt/res-mana/backup-to-s3.sh
```

Chạy thử ngay:

```bash
/opt/res-mana/backup-to-s3.sh
aws s3 ls s3://restaurant-backup-270660777767/postgres/
```

**Đúng phải thấy:** dòng log `Xong: /opt/res-mana/restaurant-management-system/backups/ecommerce-YYYYMMDD-HHMMSS.sql.gz (12M)`
và `aws s3 ls` liệt kê đúng file đó.

**Sai thì sao:**

| Lỗi | Nguyên nhân | Xử lý |
|---|---|---|
| `pg_dump: error: connection to server ... failed` | Container `res-mana-postgres` không chạy | `docker ps` |
| `database "ecommerce" does not exist` | Bạn đã đổi `POSTGRES_DB` | Chạy `DB_NAME=tên_mới ./deploy/backup/backup-postgres.sh` |
| `Unable to locate credentials` | Script chạy bằng user không có quyền lấy role, hoặc chạy bằng `sudo` mất biến môi trường | Chạy đúng user `ec2-user`, kiểm tra `aws sts get-caller-identity` |
| `AccessDenied` | Tên bucket/prefix trong policy khác trong script | Đối chiếu lại 13.2 |
| Script chạy nhưng `backups/` rỗng | Script dump lỗi và **cố ý xoá** file tạm thay vì để lại file hỏng | Đọc log phía trên dòng `Xong` |

Chi tiết đáng biết trong script gốc: nó ghi ra `.part` rồi mới đổi tên, kiểm tra `gzip -t` và kiểm tra nội dung có chuỗi
`PostgreSQL database dump` trước khi công nhận. Một file `.sql.gz` tồn tại trong `backups/` nghĩa là nó **đã được kiểm tra
tính toàn vẹn** — đó là lý do đừng tự tay copy file vào thư mục này.

### 13.4. Đặt lịch hằng ngày

**Làm:**

```bash
crontab -e
```

Thêm hai dòng (giữ đúng `CRON_TZ`):

```cron
CRON_TZ=Asia/Ho_Chi_Minh
30 2 * * * /opt/res-mana/backup-to-s3.sh >> /opt/res-mana/backup.log 2>&1
```

Lưu và thoát (`Ctrl+O`, `Enter`, `Ctrl+X`). Kiểm tra:

```bash
crontab -l
sudo systemctl is-active crond
date
```

**Vì sao `CRON_TZ`:** máy ảo mặc định chạy UTC. Không có dòng này, `30 2` là 2 giờ sáng UTC = **9 giờ sáng giờ Việt Nam**,
đúng lúc quán đông khách — dump chạy giữa giờ cao điểm. `CRON_TZ` được Cronie hỗ trợ và áp cho riêng các dòng bên dưới.

**Đúng phải thấy:** `crontab -l` in lại hai dòng; `crond` là `active`; `date` cho biết máy đang ở múi giờ nào.

**Sai thì sao:** hôm sau vào xem `tail -n 50 /opt/res-mana/backup.log` và `aws s3 ls` xem có file mới. Không có file mới
thì nguyên nhân thường là: `crond` không chạy, script thiếu quyền thực thi, hoặc user `ec2-user` không đọc được file env
(kiểm tra `ls -l .env.production` phải là chủ sở hữu `ec2-user`).

### 13.5. Thử restore — bước không được bỏ

**Vì sao:** một bản backup chưa từng restore là một giả định, không phải một bản backup. Bạn cần biết quy trình này chạy
được **trước** ngày cần nó. Làm trên **DB khác**, không đụng `ecommerce`.

**Làm** — trên EC2:

```bash
cd /opt/res-mana/restaurant-management-system

# 1. tạo DB rỗng để thử
docker exec res-mana-postgres createdb -U postgres ecommerce_restore

# 2. restore vào DB đó
DB_NAME=ecommerce_restore ./deploy/backup/restore-postgres.sh \
  ./backups/ecommerce-YYYYMMDD-HHMMSS.sql.gz

# 3. kiểm tra có dữ liệu thật
docker exec res-mana-postgres psql -U postgres -d ecommerce_restore -c \
  'select count(*) from "TableNode";'
docker exec res-mana-postgres psql -U postgres -d ecommerce_restore -c \
  'select count(*) from "_prisma_migrations";'

# 4. dọn
docker exec res-mana-postgres dropdb -U postgres ecommerce_restore
```

**Đúng phải thấy:** script in `Đã dump trạng thái hiện tại trước khi phục hồi: /tmp/pre-restore-...`, hỏi bạn gõ tên
database, rồi restore xong. Hai lệnh `psql` trả số dương.

Ba điều cần biết về script restore:

- File dump tạo bằng `pg_dump --clean` nghĩa là **nó DROP các object hiện có** trong DB đích. Đó là lý do script bắt bạn
  gõ đúng tên database để xác nhận.
- Trước khi ghi đè, nó tự dump trạng thái hiện tại ra `/tmp/pre-restore-<db>-<timestamp>.sql.gz`. Nếu restore sai, file
  này là đường lùi — nhưng `/tmp` có thể bị xoá khi reboot, nên chép ra ngoài nếu quan trọng.
- Sau khi restore production thật (mục 20.2), Redis phải được dựng lại từ DB, nếu không tồn kho sẽ lệch.

---
## 14. Cho GitHub Actions quyền vào AWS bằng OIDC

**Vì sao không dùng access key:** cách cũ là tạo IAM user, sinh `AWS_ACCESS_KEY_ID`/`AWS_SECRET_ACCESS_KEY` rồi dán vào
GitHub Secrets. Hai vấn đề: key đó **không hết hạn** (lộ là dùng được đến khi bạn phát hiện), và nó thường được cấp quyền
rộng vì không ai muốn sửa policy mỗi lần. OIDC đảo lại: GitHub ký một token nói "đây là repo X, nhánh main", AWS đổi token
đó thành credential sống **vài chục phút**, và trust policy giới hạn đúng repo/nhánh.

### 14.1. Tạo identity provider

**Làm:** [IAM Console](https://console.aws.amazon.com/iam/) → **Identity providers** → **Add provider**:

- **Provider type:** **OpenID Connect**
- **Provider URL:** `https://token.actions.githubusercontent.com` (bấm **Get thumbprint** nếu có nút đó)
- **Audience:** `sts.amazonaws.com`
- **Add provider**

**Đúng phải thấy:** danh sách provider có `token.actions.githubusercontent.com`. Một tài khoản AWS chỉ cần **một** provider
dùng chung cho mọi repo — đừng tạo cái thứ hai.

### 14.2. Tạo policy chỉ cho gửi lệnh tới đúng một EC2

**Vì sao chặt:** `ssm:SendCommand` không có giới hạn nghĩa là workflow có thể chạy **bất kỳ** lệnh shell trên **bất kỳ**
máy nào trong tài khoản. Policy này khóa cả hai chiều: đúng document `AWS-RunShellScript`, đúng một instance ARN.

**Làm:** IAM → **Policies** → **Create policy** → tab **JSON** → dán (thay Region, Account ID, instance ID):

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "RunApprovedDocumentOnOneInstance",
      "Effect": "Allow",
      "Action": "ssm:SendCommand",
      "Resource": [
        "arn:aws:ssm:ap-southeast-2::document/AWS-RunShellScript",
        "arn:aws:ec2:ap-southeast-2:270660777767:instance/i-xxxxxxxxxxxxxxxxx"
      ]
    },
    {
      "Sid": "ReadCommandResult",
      "Effect": "Allow",
      "Action": "ssm:GetCommandInvocation",
      "Resource": "*"
    }
  ]
}
```

→ **Next** → **Policy name:** `restaurant-github-ssm-deploy` → **Create policy**.

Hai chỗ dễ sai: ARN document **không có** Account ID (nó là `::document/...`), còn ARN instance thì **có** Account ID. Và
`GetCommandInvocation` buộc phải để `*` vì ARN của một lần chạy lệnh chỉ sinh ra sau khi gửi lệnh — không biết trước được.

### 14.3. Tạo hai role, một cho mỗi repo

**Vì sao hai role:** để nhìn log AWS là biết repo nào đã triển khai. Cả hai cùng quyền, cùng trỏ một EC2.

**Làm:** IAM → **Roles** → **Create role**:

1. **Trusted entity type:** **Web identity**.
2. **Identity provider:** `token.actions.githubusercontent.com`.
3. **Audience:** `sts.amazonaws.com`.
4. **Next** → gắn policy `restaurant-github-ssm-deploy` → **Next**.
5. **Role name:** `restaurant-be-deploy-role` → **Create role**.
6. Làm lại từ đầu cho role thứ hai, tên `restaurant-fe-deploy-role`.

Rồi sửa trust policy cho **từng** role. Mở role → tab **Trust relationships** → **Edit trust policy** → thay bằng (role
BE):

```json
{
  "Version": "2012-10-17",
  "Statement": [{
    "Effect": "Allow",
    "Principal": {
      "Federated": "arn:aws:iam::270660777767:oidc-provider/token.actions.githubusercontent.com"
    },
    "Action": "sts:AssumeRoleWithWebIdentity",
    "Condition": {
      "StringEquals": {
        "token.actions.githubusercontent.com:aud": "sts.amazonaws.com",
        "token.actions.githubusercontent.com:sub": "repo:BinhNguyen1912/restaurant-management-system:ref:refs/heads/main"
      }
    }
  }]
}
```

Role FE dùng cùng JSON, chỉ đổi phần sau `repo:` thành `BinhNguyen1912/restaurant-management-system-FE:ref:refs/heads/main`.

Dòng quan trọng nhất là `sub`: nó ràng buộc role với **đúng repo, đúng nhánh `main`**. Không dùng wildcard `repo:*` — làm
vậy là mọi repo bạn sở hữu đều mang được role này.

**GitHub đổi định dạng `sub` trong 2026.** Repo tạo sau 15/07/2026 (hoặc repo bật tuỳ chọn `sub` bất biến) có thêm ID
vào `sub`. Nếu bạn gặp `Not authorized to perform sts:AssumeRoleWithWebIdentity` dù mọi thứ có vẻ đúng, kiểm tra định
dạng thực tế rồi đổi `sub` sang:

```text
BE: repo:BinhNguyen1912@158125522/restaurant-management-system@1131483085:ref:refs/heads/main
FE: repo:BinhNguyen1912@158125522/restaurant-management-system-FE@1131485914:ref:refs/heads/main
```

Cách xem định dạng thật của repo bạn: GitHub repo → **Settings → Actions → General → OIDC** (nếu có mục này), hoặc đọc
token trong log job. Các số ID trên lấy từ chính hai repo này tại thời điểm viết — nếu bạn fork sang tài khoản khác thì
phải lấy lại.

### 14.4. Điền biến cho từng repo trên GitHub

**Vì sao là "Variables" không phải "Secrets":** bốn giá trị này chỉ là định danh (Region, account ID, instance ID, ARN
role), không phải mật khẩu. Để ở Variables thì đọc được trong log, tiện gỡ rối. Bí mật thật vẫn nằm trong
`.env.production` trên EC2.

**Làm** — với **từng** repo: **Settings → Secrets and variables → Actions → tab Variables → New repository variable**:

| Variable | Repo BE | Repo FE |
|---|---|---|
| `AWS_REGION` | `ap-southeast-2` | cùng Region |
| `AWS_ACCOUNT_ID` | 12 chữ số | cùng account |
| `EC2_INSTANCE_ID` | `i-...` | cùng EC2 |
| `AWS_DEPLOY_ROLE_ARN` | ARN của `restaurant-be-deploy-role` | ARN của `restaurant-fe-deploy-role` |

ARN lấy ở IAM → role → trang **Summary**, dạng `arn:aws:iam::270660777767:role/restaurant-be-deploy-role`.

**Đúng phải thấy:** mỗi repo có đúng 4 variable. Gõ sai tên (ví dụ `AWS_INSTANCE_ID`) thì workflow chạy tới bước assume
role rồi đỏ với lỗi khó hiểu, vì `${vars.KHONG_TON_TAI}` biến thành chuỗi rỗng.

---

## 15. Hai script deploy trên EC2

**Vì sao cần script trên máy:** GitHub Actions chỉ gửi **một chuỗi commit SHA**. Mọi thứ nguy hiểm — fetch, kiểm tra SHA,
build, backup, migrate, health check — nằm trong script cố định trên EC2. Nhờ vậy PR không thể chạy lệnh shell tuỳ ý; nó
chỉ có thể yêu cầu "triển khai commit này", và commit đó phải nằm trong `origin/main`.

**Hai script này làm đúng các bước của mục 11, chỉ khác là tự động:** `deploy-be.sh` = 11.6.1 (build → backup → migrate →
up → health), `deploy-fe.sh` = 11.6.2. Đọc mục 11 trước khi đọc hai script dưới đây thì mỗi dòng trong script sẽ ứng với
một việc bạn đã từng làm bằng tay.

### 15.1. Kiểm tra `flock`

```bash
command -v flock || sudo dnf install -y util-linux
```

**Vì sao cần:** cả hai script dùng chung file lock `/opt/res-mana/.deploy.lock`. GitHub `concurrency` chỉ xếp hàng **trong
một repo**; nó không biết repo kia đang deploy. Không có `flock`, hai lần build cùng lúc trên 2 GiB RAM là chắc chắn
một cái bị kill.

### 15.2. Script backend

**Làm** — trên EC2, user `ec2-user`:

```bash
cat > /opt/res-mana/deploy-be.sh <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
exec 9>/opt/res-mana/.deploy.lock
flock -n 9 || { echo "Deploy BE/FE khac dang chay; thu lai sau"; exit 1; }
SHA="${1:?Can truyen commit SHA}"
[[ "$SHA" =~ ^[0-9a-f]{40}$ ]] || { echo "SHA khong hop le"; exit 2; }
cd /opt/res-mana/restaurant-management-system
git fetch origin main
git cat-file -e "$SHA^{commit}"
git merge-base --is-ancestor "$SHA" origin/main || {
  echo "Commit khong nam trong origin/main"; exit 2;
}
git checkout --detach "$SHA"

# Build truoc khi dung BE; backup S3 truoc migration.
docker compose --env-file .env.production build be
/opt/res-mana/backup-to-s3.sh
docker compose --env-file .env.production up -d postgres redis
docker compose --env-file .env.production stop be

# Migration loi thi thu khoi dong lai container cu, chua recreate.
if ! docker compose --env-file .env.production run --rm be npx prisma migrate deploy; then
  docker compose --env-file .env.production start be || true
  echo "Migration loi; da thu khoi dong lai BE cu"
  exit 1
fi
docker compose --env-file .env.production up -d be

for i in $(seq 1 30); do
  status="$(docker inspect --format '{{.State.Health.Status}}' res-mana-be 2>/dev/null || true)"
  if [ "$status" = healthy ]; then
    echo "BE healthy at $SHA"
    exit 0
  fi
  sleep 5
done
docker logs --tail 100 res-mana-be
echo "BE khong healthy"
exit 1
EOF
chmod 700 /opt/res-mana/deploy-be.sh
```

**Đọc từng khối, vì đây là thứ bảo vệ production của bạn:**

| Dòng | Nó chặn điều gì |
|---|---|
| `set -euo pipefail` | Lệnh nào lỗi là dừng ngay, không chạy tiếp với trạng thái nửa vời. |
| `exec 9>...lock` + `flock -n 9` | Hai deploy chồng nhau. `-n` = không chờ, thoát ngay để CI báo lỗi và bạn chạy lại. |
| `[[ "$SHA" =~ ^[0-9a-f]{40}$ ]]` | Tham số rác, hoặc ai đó cố truyền chuỗi lệnh thay vì SHA. |
| `git merge-base --is-ancestor` | Deploy một commit **không thuộc `main`** (ví dụ commit của PR chưa merge). Đây là hàng rào chống "deploy code chưa review". |
| `git checkout --detach` | Checkout đúng SHA mà không tạo nhánh, để `git pull` sau này không phàn nàn. |
| `build be` **trước** `stop be` | Build hỏng thì API cũ vẫn đang chạy phục vụ khách. Nếu stop trước rồi build hỏng, bạn có downtime vô ích. |
| `backup-to-s3.sh` trước migrate | Migration sai là mất dữ liệu; bản dump này là đường lùi. |
| `if ! migrate ...; then start be` | Migration lỗi thì khởi động lại container **cũ** (chưa recreate), website sống tiếp bằng mã cũ. |
| `npx prisma migrate deploy` | `prisma` là **dependency production** trong image này (xem `Dockerfile`), nên `npx` dùng binary có sẵn, không tải mạng. |
| Vòng `for i in $(seq 1 30)` | Chờ tối đa 150 giây cho tới khi healthcheck xanh. Hết thời gian thì in 100 dòng log rồi thoát 1 — để CI đỏ, chứ không im lặng coi như xong. |

**Đúng phải thấy khi chạy tay:**

```bash
/opt/res-mana/deploy-be.sh "$(git -C /opt/res-mana/restaurant-management-system rev-parse origin/main)"
```

kết thúc bằng `BE healthy at <sha>`.

### 15.3. Script frontend

**Làm:**

```bash
cat > /opt/res-mana/deploy-fe.sh <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
exec 9>/opt/res-mana/.deploy.lock
flock -n 9 || { echo "Deploy BE/FE khac dang chay; thu lai sau"; exit 1; }
SHA="${1:?Can truyen commit SHA}"
[[ "$SHA" =~ ^[0-9a-f]{40}$ ]] || { echo "SHA khong hop le"; exit 2; }
cd /opt/res-mana/restaurant-management-system-FE
git fetch origin main
git cat-file -e "$SHA^{commit}"
git merge-base --is-ancestor "$SHA" origin/main || {
  echo "Commit khong nam trong origin/main"; exit 2;
}
git checkout --detach "$SHA"
docker compose --env-file .env.production build fe
docker compose --env-file .env.production up -d fe

for i in $(seq 1 30); do
  status="$(docker inspect --format '{{.State.Health.Status}}' res-mana-fe 2>/dev/null || true)"
  if [ "$status" = healthy ]; then
    echo "FE healthy at $SHA"
    exit 0
  fi
  sleep 5
done
docker logs --tail 100 res-mana-fe
echo "FE khong healthy"
exit 1
EOF
chmod 700 /opt/res-mana/deploy-fe.sh
```

Script FE đơn giản hơn vì FE không có migration và không có dữ liệu. Nó **không** chạy backup — không cần.

**Đúng phải thấy:** chạy tay tương tự script BE, kết thúc `FE healthy at <sha>`.

### 15.4. Việc riêng: cập nhật permissions

**Vì sao tách ra khỏi deploy:** `create-permissions` ghi đè bảng quyền theo danh sách route trong mã. Nếu chạy sau mỗi
commit, mọi thay đổi quyền bạn đã chỉnh trên UI sẽ bị xoá âm thầm. Vì vậy `deploy:prepare:prod` **cố ý không gọi** nó.

Chỉ chạy khi bạn vừa thêm route mới và thấy log BE cảnh báo route chưa có permission, hoặc người dùng báo 403 ở một chức
năng mới:

```bash
cd /opt/res-mana/restaurant-management-system
docker compose --env-file .env.production run --rm be \
  node dist/scripts/ScriptOfSystem/create-permissions.js
docker compose --env-file .env.production restart be
```

**Đường dẫn `dist/...` không phải `npm run create-permissions`:** script npm đó dùng `ts-node`, mà image production cài
`npm ci --omit=dev` — không có `ts-node`. Dùng đường dẫn `dist` đã biên dịch, đúng như trên.

**Đúng phải thấy:** log liệt kê các permission được tạo/cập nhật. **Trước khi chạy trên production**, ghi lại ảnh chụp
bảng quyền hiện tại (hoặc dump DB) để biết mình vừa thay đổi cái gì.

### 15.5. Nếu thay Caddyfile hoặc proxy compose

Hai file đó nằm trong compose **riêng**, script deploy BE không đụng tới. Khi sửa, áp dụng bằng tay:

```bash
cd /opt/res-mana/restaurant-management-system
docker compose --env-file .env.production -f deploy/proxy/docker-compose.yml \
  up -d --force-recreate caddy
```

**Vì sao `--force-recreate`:** `Caddyfile` được mount vào container; Caddy đọc lúc khởi động. Chỉ `up -d` sẽ không tạo lại
container nếu image và cấu hình compose không đổi, nên file mới không được nạp.

---
## 16. Gắn CD vào CI backend

**Vì sao gắn vào workflow có sẵn:** repo BE đã có `.github/workflows/ci.yml` (job `Typecheck + unit test` và `Build`) và
`e2e.yml` (job `E2E (Postgres + Redis)`, chạy trên PR vào `main` và chạy tay). Tạo workflow thứ hai chạy trùng nghĩa là mỗi
push chạy hai lần kiểm tra giống nhau, tốn thời gian và làm log rối.

Hai cách sửa — chọn một:

- **Cách A (khuyến nghị): sửa trên máy, mở PR.** Chính việc sửa workflow cũng đi qua review. Cần `git` trên máy bạn.
- **Cách B: sửa trực tiếp trên web GitHub.** Nhanh hơn, nhưng commit thẳng vào nhánh bạn chọn. Nếu `main` đã có branch
  protection (mục 21.3) thì GitHub tự tạo nhánh và PR cho bạn.

### 16.1. Sửa phần đầu `ci.yml`

**Làm** — mở `.github/workflows/ci.yml`, sau dòng `name: CI` thêm:

```yaml
permissions:
  contents: read
```

Và trong khối `on:`, thêm `workflow_dispatch:` cùng cấp với `push:` để có nút **Run workflow** trên UI. Phần đầu file sau
khi sửa:

```yaml
name: CI
permissions:
  contents: read
on:
  pull_request:
    branches: [main]
  push:
    branches: [main]
  workflow_dispatch:
```

**Vì sao phải khai `permissions`:** mặc định `GITHUB_TOKEN` của workflow có quyền rộng. Khai `contents: read` ở cấp
workflow nghĩa là job nào không tự xin thêm thì chỉ đọc được repo. Job deploy sẽ tự xin thêm `id-token: write` — đúng
quyền nó cần, không hơn.

### 16.2. Thêm job deploy ở cuối file

**Làm** — thêm khối sau ở **cuối file**, cùng cấp với `typecheck-and-unit:` và `build:` (thụt đúng **hai dấu cách** dưới
`jobs:`):

```yaml
  deploy:
    name: Deploy backend to EC2
    if: (github.event_name == 'push' || github.event_name == 'workflow_dispatch') && github.ref == 'refs/heads/main'
    needs: [typecheck-and-unit, build]
    runs-on: ubuntu-latest
    concurrency:
      group: restaurant-be-production
      cancel-in-progress: false
    permissions:
      contents: read
      id-token: write
    steps:
      - name: Assume AWS role using OIDC
        uses: aws-actions/configure-aws-credentials@v6.3.2
        with:
          aws-region: ${{ vars.AWS_REGION }}
          role-to-assume: ${{ vars.AWS_DEPLOY_ROLE_ARN }}
          allowed-account-ids: ${{ vars.AWS_ACCOUNT_ID }}
      - name: Deploy tested commit with SSM
        env:
          INSTANCE_ID: ${{ vars.EC2_INSTANCE_ID }}
        run: |
          set -euo pipefail
          PARAMS="$(printf '{"commands":["sudo -H -u ec2-user /opt/res-mana/deploy-be.sh %s"]}' "$GITHUB_SHA")"
          CMD_ID="$(aws ssm send-command \
            --instance-ids "$INSTANCE_ID" \
            --document-name AWS-RunShellScript \
            --parameters "$PARAMS" \
            --comment "Deploy restaurant backend" \
            --query 'Command.CommandId' --output text)"
          echo "SSM command: $CMD_ID"
          STATUS=Pending
          for attempt in $(seq 1 120); do
            STATUS="$(aws ssm get-command-invocation \
              --command-id "$CMD_ID" --instance-id "$INSTANCE_ID" \
              --query Status --output text 2>/dev/null || true)"
            case "$STATUS" in
              Success) break ;;
              Failed|Cancelled|TimedOut|Undeliverable|Terminated) break ;;
            esac
            sleep 10
          done
          aws ssm get-command-invocation \
            --command-id "$CMD_ID" --instance-id "$INSTANCE_ID" \
            --query '[Status,StandardOutputContent,StandardErrorContent]' --output text
          test "$STATUS" = Success
```

`v6.3.2` là bản mới nhất của `configure-aws-credentials` tại thời điểm viết (30/11/2026); xem
[releases](https://github.com/aws-actions/configure-aws-credentials/releases) để biết bản mới hơn. Ghim theo **tag cụ thể**
chứ đừng dùng `@main` — nhánh đó có thể đổi hành vi mà bạn không biết.

### 16.3. Đọc job deploy để hiểu nó làm gì

| Thành phần | Tác dụng |
|---|---|
| `if:` | Chỉ deploy khi là **push** hoặc chạy tay, trên `main`. Đây là điều chặn PR chưa merge có thể deploy. Không có nó, mở PR từ fork là gọi được SSM. |
| `needs: [typecheck-and-unit, build]` | Cả hai job CI phải xanh. Đỏ CI thì deploy không chạy, không chỉ "chạy rồi báo lỗi". |
| `concurrency: group: restaurant-be-production` | Hai lần deploy BE không chạy chồng. `cancel-in-progress: false` nghĩa là xếp hàng chứ không huỷ lần đang chạy — huỷ giữa lúc migrate là thứ bạn không muốn. |
| `id-token: write` | Cho phép job lấy OIDC token. Thiếu dòng này → lỗi `Credentials could not be loaded`. |
| `allowed-account-ids` | Chặn trường hợp role ARN bị sửa sang tài khoản khác. |
| `printf ... %s "$GITHUB_SHA"` | Chèn SHA vào lệnh gọi script. Chỉ **một** tham số, không có chỗ cho shell injection. |
| Vòng `for attempt in $(seq 1 120)` | Hỏi trạng thái lệnh mỗi 10 giây, tối đa 20 phút. Hết thì in stdout/stderr và `test "$STATUS" = Success` làm job đỏ. |

**Đúng phải thấy** sau khi merge: tab **Actions** → workflow **CI** → lần chạy mới có ba job
`Typecheck + unit test`, `Build`, `Deploy backend to EC2`, cả ba dấu tích xanh.

---

## 17. Gắn CD vào CI frontend

Repo FE đã có `.github/workflows/ci.yml` với một job `typecheck-and-build`. FE **không có** `npm test`, nên đừng thêm lệnh
test giả — CI hiện kiểm tra TypeScript và Next build, thế là đủ cho repo này.

**Làm:** giống mục 16.1 (thêm `permissions: contents: read` và `workflow_dispatch:`), rồi thêm ở cuối file:

```yaml
  deploy:
    name: Deploy frontend to EC2
    if: (github.event_name == 'push' || github.event_name == 'workflow_dispatch') && github.ref == 'refs/heads/main'
    needs: [typecheck-and-build]
    runs-on: ubuntu-latest
    concurrency:
      group: restaurant-fe-production
      cancel-in-progress: false
    permissions:
      contents: read
      id-token: write
    steps:
      - name: Assume AWS role using OIDC
        uses: aws-actions/configure-aws-credentials@v6.3.2
        with:
          aws-region: ${{ vars.AWS_REGION }}
          role-to-assume: ${{ vars.AWS_DEPLOY_ROLE_ARN }}
          allowed-account-ids: ${{ vars.AWS_ACCOUNT_ID }}
      - name: Deploy tested commit with SSM
        env:
          INSTANCE_ID: ${{ vars.EC2_INSTANCE_ID }}
        run: |
          set -euo pipefail
          PARAMS="$(printf '{"commands":["sudo -H -u ec2-user /opt/res-mana/deploy-fe.sh %s"]}' "$GITHUB_SHA")"
          CMD_ID="$(aws ssm send-command \
            --instance-ids "$INSTANCE_ID" \
            --document-name AWS-RunShellScript \
            --parameters "$PARAMS" \
            --comment "Deploy restaurant frontend" \
            --query 'Command.CommandId' --output text)"
          echo "SSM command: $CMD_ID"
          STATUS=Pending
          for attempt in $(seq 1 120); do
            STATUS="$(aws ssm get-command-invocation \
              --command-id "$CMD_ID" --instance-id "$INSTANCE_ID" \
              --query Status --output text 2>/dev/null || true)"
            case "$STATUS" in
              Success) break ;;
              Failed|Cancelled|TimedOut|Undeliverable|Terminated) break ;;
            esac
            sleep 10
          done
          aws ssm get-command-invocation \
            --command-id "$CMD_ID" --instance-id "$INSTANCE_ID" \
            --query '[Status,StandardOutputContent,StandardErrorContent]' --output text
          test "$STATUS" = Success
```

**Vì sao FE và BE dùng hai nhóm `concurrency` khác nhau:** đây là xếp hàng **theo repo**. Hai repo vẫn có thể deploy cùng
lúc nếu bạn merge hai PR sát nhau — và đó là lý do script trên EC2 có `flock`: nó mới là thứ thật sự chặn hai build chồng
nhau trên cùng một máy.

**Đúng phải thấy:** PR vào FE chạy `Typecheck + build`; merge vào `main` thì thêm job `Deploy frontend to EC2`.

---

## 18. Chạy thử toàn tuyến và đọc log ở ba nơi

**Vì sao phải làm mục này dù mọi thứ đã "xanh":** ba job xanh chỉ chứng minh từng mảnh chạy được. Chỉ một lần merge thật
mới chứng minh chuỗi *merge → SSM → script → build → health → website đổi* thông suốt. Đây cũng là thứ bạn cần biết cách
đọc khi (không phải nếu) có sự cố.

### 18.1. Bài thử FE — thay đổi nhìn thấy được

**Làm:**

```bash
# máy bạn
cd restaurant-management-system-FE
git switch -c test/deploy-smoke origin/main
grep -n "title:" src/app/layout.tsx
```

Bạn sẽ thấy dòng `title:` với giá trị ``B'Restaurant``. Đổi thành ``B'Restaurant (deploy test)`` — đây là tiêu đề tab trình duyệt,
không đi qua hệ thống dịch (chuỗi trên giao diện lấy từ `src/i18n/messages.ts` theo khoá, nên sửa literal trong JSX có thể
không hiện ra, còn metadata thì hiện ngay). Commit, push, mở PR, chờ `Typecheck + build` xanh, **merge**.

**Đúng phải thấy, theo thứ tự:**

1. Tab **Actions** → job `Deploy frontend to EC2` chạy, xanh sau khoảng 3–10 phút.
2. Trong log job, dòng `SSM command: <uuid>` và cuối cùng là `FE healthy at <sha>`.
3. Mở `https://example.com` (Ctrl+Shift+R để bỏ cache) → **tiêu đề tab trình duyệt** đổi thành `B'Restaurant (deploy test)`.

### 18.2. Bài thử BE — không cần sửa code

Merge một thay đổi bất kỳ vào `main` của repo BE (ví dụ sửa một dòng trong `docs/`). Deploy job chạy bất kể nội dung
commit. Đây là cách an toàn để thử pipeline mà không đụng nghiệp vụ.

**Đúng phải thấy:** log SSM kết thúc `BE healthy at <sha>`, và `docker inspect` trên EC2 cho thời điểm container được tạo
mới.

### 18.3. Ba nơi đọc log, và nơi nào trả lời câu gì

| Nơi | Đọc ở đâu | Trả lời câu hỏi |
|---|---|---|
| **GitHub Actions** | repo → **Actions** → chọn lần chạy → job | CI có xanh không? Role có assume được không? SSM trả về status gì? |
| **AWS Systems Manager** | Console → **Run Command → Command history** → lọc theo comment `Deploy restaurant backend` | Lệnh đã tới máy chưa (`Delivered`)? Script chạy ra sao? stdout/stderr đầy đủ. |
| **Trên EC2** | xem khối lệnh bên dưới | Container thật sự làm gì? Log ứng dụng nói gì? |

```bash
# trên EC2
sudo -iu ec2-user
cd /opt/res-mana/restaurant-management-system
docker compose --env-file .env.production ps
docker compose --env-file .env.production logs --tail=100 be
git rev-parse HEAD

cd /opt/res-mana/restaurant-management-system-FE
docker compose --env-file .env.production ps
docker compose --env-file .env.production logs --tail=100 fe
git rev-parse HEAD

docker inspect --format '{{.State.Health.Status}}' res-mana-be
docker inspect --format '{{.State.Health.Status}}' res-mana-fe
curl -fsS https://api.example.com/health && echo
curl -I https://example.com/
```

**Đúng phải thấy:** `git rev-parse HEAD` trên EC2 **bằng** SHA mà GitHub Actions đã deploy. Đây là phép so sánh quan
trọng nhất trong cả tài liệu: nếu hai SHA khác nhau, máy đang chạy một bản khác với bản bạn tưởng.

### 18.4. Nếu job đỏ

Đọc **lệnh đầu tiên bị lỗi**, không đọc lệnh cuối. Ba nhóm lỗi theo vị trí:

- Đỏ ở `typecheck-and-unit` hoặc `build` → lỗi code. Deploy không chạy. Sửa code, không sửa hạ tầng.
- Đỏ ở `Assume AWS role using OIDC` → `sub` trong trust policy sai định dạng (mục 14.3), hoặc thiếu `id-token: write`, hoặc
  biến `AWS_DEPLOY_ROLE_ARN` rỗng.
- Đỏ ở `Deploy tested commit with SSM` → lệnh đã gửi nhưng script trả lỗi. Lấy `SSM command: <uuid>` trong log, mở
  **Run Command → Command history**, tìm đúng uuid đó, đọc output. Nguyên nhân thường nằm ở script (mục 19).

Không bấm **Re-run** nhiều lần khi lệnh cũ còn đang build. Hai lần chạy chồng nhau trên máy 2 GiB là cách nhanh nhất để
có một lần build bị kill và một file lock bị giữ.

---
## 19. Khi có lỗi: chẩn đoán theo tầng

Nguyên tắc: **luôn bắt đầu từ tầng thấp nhất còn nghi ngờ được**. Kiểm tra máy → Docker → container → network →
ứng dụng → proxy → DNS → browser. Nhảy thẳng lên tầng cao (ví dụ sửa Caddy) khi tầng dưới hỏng chỉ làm mất thời gian.

### 19.1. Bốn lệnh chẩn đoán dùng nhiều nhất

```bash
# trên EC2 — trạng thái mọi thứ một lần
docker ps --format 'table {{.Names}}\t{{.Status}}\t{{.Image}}'
docker network inspect res-mana --format '{{range .Containers}}{{.Name}} {{end}}'
df -h / && free -h
docker compose --env-file /opt/res-mana/restaurant-management-system/.env.production \
  --project-directory /opt/res-mana/restaurant-management-system ps
```

`docker network inspect` là lệnh ít người biết nhưng trả lời đúng câu hỏi "tại sao Caddy trả 502": nó liệt kê **container
nào thật sự đang ở trong network**. Container chết hoặc được tạo lại bởi compose khác sẽ vắng mặt ở đây.

### 19.2. Bảng chẩn đoán chi tiết

| Triệu chứng | Kiểm tra (theo thứ tự) | Nguyên nhân và cách sửa |
|---|---|---|
| Nút **Connect** không mở được terminal | 1) Đúng Region? 2) `aws ssm describe-instance-information` từ máy có quyền, hoặc Systems Manager → **Fleet Manager** 3) EC2 → Instance → tab Security → IAM role | Máy không phải managed node. Thường là thiếu `AmazonSSMManagedInstanceCore`, hoặc instance không có outbound HTTPS (thiếu route/không có public IP) |
| `permission denied ... docker.sock` | `id` xem có group `docker` chưa | `usermod` đã chạy nhưng **phiên chưa mở lại**. Thoát và Connect lại |
| `network res-mana declared as external, but could not be found` | `docker network ls` | Chạy `docker network create res-mana` (mục 9.2) |
| `docker: 'compose' is not a docker command` | `docker compose version` | Cài plugin ở mục 8.4. Phân biệt với `docker-compose` (bản cũ, cú pháp khác) |
| Caddy trả **502 Bad Gateway** | 1) `docker network inspect res-mana` 2) `docker inspect res-mana-be --format '{{.State.Health.Status}}'` 3) `docker logs res-mana-fe --tail=30` | Một trong hai container chết hoặc không ở trong network. `docker compose up -d` lại đúng repo |
| Caddy log `no such host` / `cannot obtain certificate` | `nslookup <DOMAIN>` trên máy bạn; `docker exec res-mana-proxy env` | DNS chưa trỏ đúng (mục 7.3), hoặc record đang Proxied qua Cloudflare |
| Caddy phục vụ trang mặc định | `docker exec res-mana-proxy env \| grep DOMAIN` | Biến `DOMAIN` rỗng → thiếu `--env-file .env.production` khi chạy compose proxy |
| FE mở được nhưng API lỗi CORS / cookie không lưu | 1) `docker compose logs be \| grep -i cors` 2) env `FRONTEND_URL` 3) DevTools → Network → xem request đi tới host nào | `FRONTEND_URL` phải **trùng origin** của FE, gồm cả `https://` và không có `/` cuối |
| Đổi env FE mà web không đổi | Không có gì để kiểm tra — đây là hành vi đúng | `NEXT_PUBLIC_*` nhúng lúc build. `docker compose build fe` rồi `up -d fe` |
| BE `Restarting` liên tục, log `P2021` | `docker compose logs be --tail=50` | Bảng chưa tạo. Chạy `deploy:prepare:prod` (mục 11.3.3) |
| BE log `P1000` / `P1001` | `docker exec res-mana-be env \| grep DATABASE_URL` | Sai mật khẩu/URL. Nhớ: Postgres chỉ áp mật khẩu ở **lần tạo volume đầu tiên** |
| Log BE: `Redis client error` rồi API chết lúc khởi động | `docker compose ps redis`, `docker compose logs redis` | Cố ý: API **dừng** nếu Redis không kết nối được lúc khởi động (bán hàng trừ tồn trên số không biết là nguy hiểm hơn dừng). Khởi động Redis rồi bật lại BE |
| Redis rớt **giữa** lúc chạy, request treo rồi 5xx | `docker compose ps redis` | Hành vi đã thiết kế: client chờ reconnect tối đa 10 giây rồi trả lỗi thay vì treo vô hạn. Redis lên lại thì API tự phục hồi, không cần restart |
| Route mới trả **403** | `docker compose logs be \| grep -i permission` | Permission chưa có cho route mới → chạy `create-permissions.js` (mục 15.4), sau khi đánh giá tác động. Nếu là lần deploy đầu tiên thì đúng ra phải làm ở mục 11.3.4 |
| `AssumeRoleWithWebIdentity` bị từ chối | 1) Trust policy `sub` 2) `id-token: write` 3) ARN role trong biến repo | Sai định dạng `sub` (mục 14.3), hoặc deploy từ nhánh không phải `main` |
| SSM `AccessDenied` | Đọc `details` trong lỗi AWS CLI | Policy thiếu **một trong hai** ARN (document và instance), hoặc sau `GetCommandInvocation` |
| SSM status `Pending` mãi / `Undeliverable` | Systems Manager → **Fleet Manager → Managed nodes** | Máy offline với SSM: sai Region, sai instance ID, hoặc agent chết (`sudo systemctl restart amazon-ssm-agent`) |
| SSM `Failed` với output trống | Xem `StandardErrorContent` trong Run Command | Hay gặp: `flock` đang bị giữ (deploy khác đang chạy) → chờ rồi chạy lại |
| Docker build `Killed` / `exit 137` | `free -h`, `df -h /`, `docker system df` | Hết RAM (kiểm tra swap mục 8.5) hoặc hết đĩa. Dọn image cũ: `docker image prune -f` — **không** dùng `--volumes` |
| `no space left on device` | `df -h /`, `du -sh /var/lib/docker` | Xoá build cache: `docker builder prune -f`; tăng dung lượng EBS nếu lặp lại |
| S3 `AccessDenied` khi backup | 1) `aws sts get-caller-identity` 2) tên bucket trong script vs policy | Lệch tên bucket/prefix. Lỗi quyền mới hiện ra chứ không phải lỗi tên |
| `flock: command not found` | `command -v flock` | `sudo dnf install -y util-linux` (mục 15.1) |
| Deploy xong nhưng web vẫn bản cũ | So SHA: `git -C /opt/res-mana/... rev-parse HEAD` với SHA trong log | Browser cache (Ctrl+Shift+R), hoặc Caddy đang trỏ container cũ — `docker compose up -d` ở đúng thư mục |

### 19.3. Một mẹo đọc log

Khi log dài và khó hiểu, lọc theo **thời điểm**: `docker logs --since 10m res-mana-be`. Hoặc theo **một từ khoá**:
`docker compose logs be | grep -iE 'error|prisma|redis' | tail -30`. Với Prisma, lỗi luôn có mã `Pxxxx` — tìm mã đó trên
[tài liệu Prisma](https://www.prisma.io/docs/orm/reference/error-reference) là ra nguyên nhân chính xác, nhanh hơn đọc log.

---

## 20. Rollback và phục hồi

### 20.1. Rollback code

**Cách đúng: revert trên `main`.** Tạo PR revert commit hỏng, merge, để pipeline tự deploy bản đã revert. Lịch sử rõ
ràng, và lần deploy đó đi qua đúng các bước kiểm tra như mọi lần khác.

```bash
# máy bạn
git switch -c revert/hotfix origin/main
git revert --no-edit <SHA_HONG>
git push -u origin revert/hotfix
# mở PR, chờ CI, merge
```

**Cách khẩn cấp: chạy script với SHA cũ.** Script chấp nhận bất kỳ commit nào là tổ tiên của `origin/main`, nên bản cũ
dùng được:

```bash
# trên EC2
sudo -iu ec2-user
/opt/res-mana/deploy-be.sh <SHA_CU>
/opt/res-mana/deploy-fe.sh <SHA_CU>
```

**Giới hạn quan trọng: rollback code không rollback database.** Prisma migration chỉ chạy một chiều trên production. Nếu
bản mới thêm bảng/cột rồi bạn quay lại mã cũ, mã cũ vẫn chạy được (nó không biết cột mới). Nhưng nếu bản mới **xoá** cột
hoặc đổi kiểu dữ liệu, mã cũ sẽ lỗi. Vì vậy:

- Migration nên **tương thích ngược** (thêm cột nullable trước, xoá cột ở lần deploy sau).
- Trước mọi thay đổi schema có rủi ro: dump DB ra ngoài (`/opt/res-mana/backup-to-s3.sh`) và ghi lại SHA hiện tại.

### 20.2. Restore PostgreSQL

Chỉ làm khi đã xác định DB hiện tại hỏng và đã xem xét dữ liệu phát sinh kể từ bản backup.

**Làm** — trên EC2:

```bash
cd /opt/res-mana/restaurant-management-system

# 1. tải bản backup cần dùng
aws s3 cp \
  s3://restaurant-backup-270660777767/postgres/ecommerce-YYYYMMDD-HHMMSS.sql.gz \
  ./backups/

# 2. dừng API để không ai ghi vào DB trong lúc restore
docker compose --env-file .env.production stop be

# 3. restore (script hỏi lại tên DB, tự dump trạng thái hiện tại trước)
./deploy/backup/restore-postgres.sh ./backups/ecommerce-YYYYMMDD-HHMMSS.sql.gz

# 4. bật lại API
docker compose --env-file .env.production start be
docker compose --env-file .env.production ps
```

**Đúng phải thấy:** dòng `Đã dump trạng thái hiện tại trước khi phục hồi: /tmp/pre-restore-...`, restore xong không lỗi,
`res-mana-be` trở lại `healthy`.

### 20.3. Sau restore: dựng lại Redis — bước hay bị bỏ

**Vì sao:** DB đã quay về quá khứ, còn Redis vẫn giữ số tồn kho của hiện tại. Hai bên lệch nhau nghĩa là bán hàng sẽ trừ
sai tồn. Đây là bước mà tài liệu cũ ghi mơ hồ ("nạp lại cache/reconcile") và là chỗ dễ mất dữ liệu nhất trong toàn bộ quy
trình.

**Làm** — chạy script đối chiếu ở chế độ **báo cáo** trước:

```bash
cd /opt/res-mana/restaurant-management-system
docker compose --env-file .env.production run --rm be \
  node dist/scripts/ScriptOfSystem/reconcile-inventory.js
```

Script so `Ingredient.stock` (Postgres) với hash `ingredient:<id>` (Redis) và in ra danh sách lệch: có trong DB mà thiếu
trong Redis, và các dòng lệch số.

Chỉ khi đã xác nhận **DB là bản đúng** (đây là điều bạn vừa quyết định khi restore), ghi đè Redis bằng DB:

```bash
docker compose --env-file .env.production run --rm be \
  node dist/scripts/ScriptOfSystem/reconcile-inventory.js --fix
docker compose --env-file .env.production restart be
```

**Cảnh báo:** `--fix` lấy **DB làm chuẩn** và ghi đè Redis. Nếu thực tế Redis mới là bên đúng (ví dụ job đồng bộ DB bị
lỗi, còn Redis phản ánh số đã bán thật), chạy `--fix` là **xoá mất số đã trừ**. Đây là lý do phải chạy không cờ trước và
đọc kết quả.

### 20.4. Những gì kiến trúc này chưa giải quyết

Nói rõ để không tự tin quá mức:

- **Một điểm chết.** EC2 hoặc EBS hỏng là hệ thống ngừng. S3 giúp dựng lại (RTO tính bằng giờ, không phải phút), không
  giúp chạy tiếp. Muốn HA: Postgres → RDS Multi-AZ, Redis → ElastiCache, app → nhiều EC2 sau ALB hoặc ECS.
- **Downtime khi deploy BE.** Script dừng BE để migrate: cửa sổ khoảng vài chục giây đến vài phút. Chấp nhận được với
  quán nhỏ, không chấp nhận với hệ thống cam kết uptime.
- **Build trên máy production.** Đơn giản nhưng ăn RAM/CPU và làm chậm máy trong lúc bán hàng. Bước nâng cấp là build ở
  GitHub Actions rồi push ECR (mục 21.5).
- **Bí mật nằm trên đĩa EC2** trong một file `chmod 600`. Nâng cấp: SSM Parameter Store SecureString hoặc Secrets Manager.
- **Giám sát còn thô.** Không có ai gọi bạn lúc 2 giờ sáng khi API chết, trừ khi bạn làm mục 21.4.

---
## 21. Cứng hóa và giám sát (làm sau khi hệ thống đã chạy ổn)

Bốn mục dưới đây áp dụng được cho đúng EC2 hiện tại. Làm sau khi website chạy, đã có backup, và bạn không còn đang gỡ lỗi
deploy.

### 21.1. SSH từ máy cá nhân, khi thật sự cần

**Khi nào cần:** SSM Session Manager đủ cho hầu hết việc. SSH cần khi bạn muốn dùng `scp`/`rsync`, hoặc môi trường mạng
chặn SSM.

**Vì sao không chỉ bấm "Connect" là xong:** lúc tạo EC2 bạn chọn **không có key pair**. Tạo key pair trong Console **sau
khi** máy đã chạy không tự gắn public key vào máy cũ. Phải tự thêm vào `authorized_keys`.

**Làm — trên máy bạn** (Git Bash trên Windows, Terminal trên macOS/Linux):

```bash
mkdir -p ~/.ssh
ssh-keygen -t ed25519 -f ~/.ssh/restaurant-ec2 -C restaurant-ec2
cat ~/.ssh/restaurant-ec2.pub
```

`ssh-keygen` tạo hai file, đừng nhầm: `restaurant-ec2` là **private key** (không gửi cho ai, không commit),
`restaurant-ec2.pub` là **public key** (chép lên EC2 được). Sao chép **nguyên một dòng** mà `cat` in ra.

**Làm — trên EC2 qua SSM:**

```bash
sudo install -d -m 700 -o ec2-user -g ec2-user /home/ec2-user/.ssh
sudo -iu ec2-user nano /home/ec2-user/.ssh/authorized_keys
```

Dán public key vào một dòng mới. Trong nano: `Ctrl+O`, `Enter`, `Ctrl+X`. Rồi:

```bash
sudo chown ec2-user:ec2-user /home/ec2-user/.ssh/authorized_keys
sudo chmod 600 /home/ec2-user/.ssh/authorized_keys
sudo systemctl is-active sshd
```

**Làm — mở cổng 22 cho đúng IP của bạn:** EC2 Console → **Security Groups** → chọn group của máy → **Edit inbound
rules** → **Add rule** → Type **SSH**, Source **My IP** → **Save rules**.

`My IP` biến thành một địa chỉ `/32`, tức **chỉ mạng Internet hiện tại của bạn** vào được. Đổi Wi-Fi hoặc bật VPN là phải
sửa rule. Không bao giờ chọn `Anywhere (0.0.0.0/0)` cho cổng 22 — đó là cách nhanh nhất để có máy bị dò quét trong vài giờ.

**Làm — kết nối:**

```bash
ssh -i ~/.ssh/restaurant-ec2 ec2-user@<ELASTIC_IP>
```

Xong việc thì **xoá rule 22**, giữ SSM làm đường chính.

| Lỗi | Nghĩa là | Sửa |
|---|---|---|
| `Permission denied (publickey)` | Public key không khớp hoặc sai quyền file | Kiểm tra nội dung `authorized_keys`, `chmod 600`, `chmod 700 ~/.ssh` |
| `Connection timed out` | Không tới được cổng 22 | Rule SSH có đúng IP hiện tại? `sshd` chạy? Đúng Elastic IP? |

**SSH qua SSM (không cần mở cổng 22):** máy bạn cần AWS CLI + Session Manager plugin + quyền `ssm:StartSession`. Trên EC2
vẫn cần SSH server và public key như trên. Thêm vào `~/.ssh/config`:

```sshconfig
Host restaurant-ec2-ssm
  HostName i-xxxxxxxxxxxxxxxxx
  User ec2-user
  IdentityFile ~/.ssh/restaurant-ec2
  ProxyCommand sh -c "aws ssm start-session --target %h --document-name AWS-StartSSHSession --parameters 'portNumber=%p' --region ap-southeast-2"
```

Rồi `ssh restaurant-ec2-ssm`. Kiểm tra danh tính AWS CLI trước bằng `aws sts get-caller-identity` — **không dùng access key
của root account**. Lưu ý: nội dung phiên SSH qua SSM **không** được Session Manager ghi log (payload đã mã hoá), nên bạn
mất một phần khả năng kiểm toán so với phiên SSM thường.

### 21.2. Cứng hóa EC2, IAM và metadata

1. **Bắt buộc IMDSv2.** EC2 → **Actions → Instance settings → Modify instance metadata options** → **Instance metadata
   service: Enable**, **IMDSv2: Required** → **Save**.
   *Vì sao:* IMDS là endpoint nội bộ để phần mềm trên máy lấy credential tạm của instance role. IMDSv1 không cần token,
   nên một lỗ SSRF trong app là đủ để đọc credential. V2 buộc có token phiên.
   *Kiểm tra trước khi đổi:* metric `MetadataNoToken` phải bằng 0. Nếu đang có traffic V1, một app cũ sẽ hỏng ngay.
   *Với container:* hop limit 1 có thể làm container không lấy được credential — giữ giá trị hiện tại, đừng đổi theo cảm tính.
2. **Quyền tối thiểu.** `restaurant-ec2-role` chỉ cần `AmazonSSMManagedInstanceCore` + policy S3 ở mục 13.2 (+
   `CloudWatchAgentServerPolicy` nếu làm 21.4). Hai role GitHub chỉ cần policy SSM ở mục 14.2. Không gắn
   `AdministratorAccess` cho bất kỳ role nào, và không đặt access key vào `.env.production`.
3. **Security group.** Inbound công khai chỉ 80/443. Kiểm tra lại sau mỗi lần sửa: EC2 → **Security Groups → Inbound
   rules**. Cổng 3000/4000/5432/6379 **không nên xuất hiện** trong bất kỳ rule nào.
4. **Vá hệ điều hành.** Mỗi tháng, hoặc khi có cảnh báo bảo mật: vào SSM, `sudo dnf update -y`, rồi kiểm tra
   `sudo systemctl status docker --no-pager` và `docker ps`. Nếu kernel cần reboot: `sudo reboot` ngoài giờ bán hàng, đợi
   status checks xanh, rồi kiểm tra lại HTTPS. `restart: unless-stopped` trong compose làm container tự lên cùng Docker,
   nhưng vẫn phải xác nhận bằng `docker inspect ... Health.Status`.

### 21.3. Bảo vệ nhánh `main`

**Vì sao quan trọng hơn vẻ ngoài của nó:** workflow trên `main` gửi được lệnh shell quyền cao tới EC2 qua SSM. Nghĩa là
**quyền ghi vào `main` tương đương quyền quản trị production**. Nếu ai đó sửa được workflow trên `main`, họ chạy được
`deploy-be.sh` hoặc bất cứ gì document cho phép.

**Làm — trên từng repo:** GitHub → **Settings → Rules → Rulesets → New ruleset → New branch ruleset** (giao diện cũ:
**Settings → Branches → Add rule**):

- **Target branches:** `main`.
- **Require a pull request before merging**: bật.
- **Require status checks to pass**: bật, chọn các check đã từng chạy xanh ít nhất một lần:
  - BE: `Typecheck + unit test`, `Build`, `E2E (Postgres + Redis)`.
  - FE: `Typecheck + build`.
- **Block force pushes**, **Restrict deletions**.
- **Require approvals**: chỉ bật nếu có người thứ hai review. Làm một mình mà bật sẽ tự khoá mình.

**Đúng phải thấy:** đẩy thử một commit trực tiếp lên `main` sẽ bị từ chối. Tên check trong UI phải khớp **tên job thật**
(`name:` trong YAML), không phải tên file workflow — đây là chỗ hay chọn nhầm rồi tưởng đã bảo vệ.

### 21.4. Log, giám sát, cảnh báo

**Log container và chống đầy đĩa.** Cấu hình log rotation **trước** khi có container production, vì cài đặt mặc định chỉ
áp cho container tạo mới:

```bash
sudo test ! -e /etc/docker/daemon.json && sudo tee /etc/docker/daemon.json >/dev/null <<'JSON'
{
  "log-driver": "json-file",
  "log-opts": {"max-size": "10m", "max-file": "3"}
}
JSON
sudo systemctl restart docker
docker info --format '{{.LoggingDriver}}'
```

`test ! -e` **cố ý** không ghi đè nếu file đã tồn tại. Nếu đã có `/etc/docker/daemon.json`, mở bằng
`sudo nano /etc/docker/daemon.json` và gộp hai khóa `log-driver`/`log-opts` vào JSON hiện có — ghi đè cả file có thể xoá
cấu hình khác mà bạn đã đặt. Sau khi restart Docker, tạo lại container để áp dụng: `docker compose up -d --force-recreate`
cho từng service vào lúc thuận tiện.

Ba lệnh đọc log hằng ngày:

```bash
docker logs --tail=100 res-mana-be
docker logs --tail=100 res-mana-fe
docker logs --tail=100 res-mana-proxy
```

**Cảnh báo CPU bằng CloudWatch.** CloudWatch (đúng Region) → **Alarms → Create alarm → Select metric → EC2 →
Per-Instance Metrics** → chọn `CPUUtilization` của instance → **Select metric**. Statistic **Average**, Period
**5 minutes**, condition **Greater than 80**, evaluation **2 out of 2**. Ở **Notification**, tạo SNS topic với email của
bạn, **rồi bấm xác nhận trong email** — không xác nhận thì alarm im lặng mãi. Đây là cảnh báo, **không tự sửa lỗi**.

**Đĩa và RAM:** EC2 metric mặc định **không** biết `df -h` bên trong máy. Muốn cảnh báo dung lượng đĩa thật, cài
CloudWatch Agent:

```bash
# 1. IAM: gắn policy CloudWatchAgentServerPolicy vào restaurant-ec2-role (làm trên Console trước)
sudo dnf install -y amazon-cloudwatch-agent
cat <<'JSON' | sudo tee /opt/aws/amazon-cloudwatch-agent/etc/restaurant-metrics.json >/dev/null
{
  "agent": {"metrics_collection_interval": 60},
  "metrics": {
    "namespace": "CWAgent",
    "append_dimensions": {"InstanceId": "${aws:InstanceId}"},
    "metrics_collected": {
      "disk": {"measurement": ["used_percent"], "resources": ["/"], "drop_device": true},
      "mem": {"measurement": ["mem_used_percent"]}
    }
  }
}
JSON
sudo /opt/aws/amazon-cloudwatch-agent/bin/amazon-cloudwatch-agent-ctl \
  -a fetch-config -m ec2 -s \
  -c file:/opt/aws/amazon-cloudwatch-agent/etc/restaurant-metrics.json
sudo systemctl is-active amazon-cloudwatch-agent
```

Sau đó vào CloudWatch → **Metrics → All metrics → CWAgent**, tìm `disk_used_percent` và `mem_used_percent`. Thấy dữ liệu
rồi mới tạo alarm: `disk_used_percent` của mount `/` > 80% trong 2/2 kỳ 5 phút, gửi cùng SNS topic ở trên.

Custom metric **có thể tính phí** — theo dõi Billing. Và chỉ ghi "giám sát CloudWatch disk/RAM" vào CV **sau khi** đã
thấy dữ liệu và đã thử cho alarm kêu.

**Ứng dụng:** muốn biết website chết trước cả khách, dùng CloudWatch Synthetics (canary gọi `/health` mỗi 5 phút) hoặc một
dịch vụ check ngoài. Ở giai đoạn đầu, mỗi tuần tự chạy:

```bash
df -h /
free -h
docker system df
docker ps
aws s3 ls s3://<BACKUP_BUCKET>/postgres/ | tail -3
```

Nhớ: các lệnh trên **chưa** gửi container log lên CloudWatch Logs. Đừng viết trong CV là đã tập trung log nếu chưa làm.

### 21.5. Khi chuyển sang ECR (bước nâng cấp, không bắt buộc)

Hiện image được build **trên EC2**. Khi có traffic thật hoặc build chậm, chuyển sang: GitHub Actions build → push Amazon
ECR với tag = commit SHA → EC2 pull → `docker compose up -d`. Đường đi:

1. ECR Console (đúng Region) → **Create repository** hai lần: `restaurant-be`, `restaurant-fe`. Bật **Scan on push** và
   đặt lifecycle policy xoá image cũ.
2. Role GitHub cần quyền push vào **đúng repository**; role EC2 cần quyền pull. Giữ OIDC, không tạo IAM user.
3. Đổi `image: res-mana-be:latest` / `res-mana-fe:latest` trong hai compose thành `${BE_IMAGE}`/`${FE_IMAGE}` trỏ URI ECR, và
   **bỏ `build:`** để EC2 không build nữa. Mọi lệnh compose phải truyền hai biến đó.
4. Workflow: sau CI xanh → login ECR → build từ `$GITHUB_SHA` → push tag SHA → SSM gửi SHA. Script EC2: login ECR → pull
   tag → backup → migrate → `up -d` → health.
5. Thử bằng FE trước. Xác nhận `docker inspect res-mana-fe --format '{{.Image}}'` trỏ đúng image vừa pull. BE chuyển sau,
   vì BE có migration và dữ liệu thật.

Muốn quản lý bí mật tốt hơn: chuyển `.env.production` sang **SSM Parameter Store SecureString** hoặc **Secrets Manager**,
cấp role EC2 quyền đọc đúng tham số, tải secret lúc deploy và **không in ra log**. Đây là việc riêng vì mã hiện đọc biến
môi trường từ compose; đổi cơ chế nghĩa là thêm bước ghi file env trước khi `up -d`.

---

## 22. Checklist tự đánh giá và viết CV trung thực

Chỉ đánh dấu khi bạn **đã tự làm và đã kiểm chứng**, không phải đã đọc:

- [ ] Tôi giải thích được EC2, AMI, EBS, Security Group, public IP/Elastic IP, DNS A record.
- [ ] Tôi vào EC2 bằng SSM mà không mở cổng 22; phân biệt được instance role và role GitHub OIDC.
- [ ] Tôi chạy được NestJS + Next.js + PostgreSQL + Redis + Caddy bằng Docker Compose; DB/Redis không public.
- [ ] Tôi hiểu volume `pgdata`, Redis AOF, Caddy HTTPS, và vì sao FE Next.js cần Node runtime.
- [ ] Tôi chạy được Prisma migration/seed lần đầu; biết khi nào phải cập nhật permission.
- [ ] PR chạy CI; merge `main` của **từng repo** tự deploy đúng commit và health xanh.
- [ ] Tôi tải được `pg_dump` từ S3 và **đã** restore thử trên DB khác; biết RPO/RTO và giới hạn một EC2.
- [ ] Tôi xem được chi phí thật ở Billing và đã xử lý ít nhất một lỗi deploy từ log/SSM.
- [ ] Nếu làm mục 21: tôi đã thử SSH, đã bật IMDSv2, đã bật ruleset, và đã thử cho alarm kêu — không chỉ đọc.

**Mẫu CV (chỉ giữ phần bạn thật sự đã chạy):**

> Triển khai hệ thống quản lý nhà hàng gồm Next.js, NestJS, PostgreSQL và Redis trên AWS EC2 bằng Docker Compose và
> Caddy; cấu hình HTTPS, DNS, IAM OIDC và GitHub Actions CI/CD qua AWS Systems Manager; sao lưu PostgreSQL định kỳ lên S3
> và kiểm tra health sau mỗi lần deploy.

Ba cụm từ nên tránh vì người phỏng vấn sẽ hỏi tiếp: "high availability" (bạn có một máy), "zero-downtime" (BE có downtime
khi migrate), "log tập trung trên CloudWatch" (bạn chưa gửi container log lên đó).

---

## 23. Dọn tài nguyên khi kết thúc

**Thứ tự quan trọng** — xoá sai thứ tự là mất dữ liệu hoặc để lại tài nguyên vẫn tính tiền.

1. **Tải bản backup cần giữ** khỏi S3 về máy bạn trước khi xoá bất cứ thứ gì.
2. EC2 → **Instances** → chọn `restaurant-prod-1` → **Instance state → Terminate**. Kiểm tra cờ **Delete on termination**
   của ổ EBS: bật thì ổ và volume `pgdata` bị xoá cùng.
3. EC2 → **Elastic IPs** → chọn IP → **Actions → Release Elastic IP address**. *Release*, không phải chỉ Disassociate —
   IP không gắn mà chưa release vẫn bị tính phí.
4. DNS → xoá hai bản ghi A (ở nhà đăng ký hoặc Route 53). Đừng để bản ghi trỏ vào IP đã release — dangling record.
5. S3 → xoá object rồi xoá bucket nếu không cần giữ.
6. IAM → xoá `restaurant-be-deploy-role`, `restaurant-fe-deploy-role`, policy
   `restaurant-github-ssm-deploy`, policy inline `restaurant-s3-backup`, role `restaurant-ec2-role`, và OIDC provider —
   **chỉ khi** không còn pipeline nào dùng.
7. Mở **Billing → Bills** vài ngày sau để chắc không còn tài nguyên nào tính tiền (EBS mồ côi và Elastic IP là hai thứ hay
   bị bỏ sót nhất).

---

## 24. Phụ lục

### 24.1. Sổ giá trị — bảng điền

| Giá trị | Của bạn | Dùng ở đâu |
|---|---|---|
| `DOMAIN` | | `.env.production` (BE), Caddyfile, DNS, OAuth |
| `AWS_REGION` | | Console, policy ARN, biến repo, `~/.ssh/config` |
| `AWS_ACCOUNT_ID` | | Policy ARN, trust policy, biến repo |
| `EC2_INSTANCE_ID` | | Policy SSM, biến repo, `~/.ssh/config` |
| `ELASTIC_IP` | | DNS A record, lệnh `ssh` |
| `BACKUP_BUCKET` | | Script backup, policy S3, lệnh restore |
| ARN role BE | | Biến `AWS_DEPLOY_ROLE_ARN` repo BE |
| ARN role FE | | Biến `AWS_DEPLOY_ROLE_ARN` repo FE |

### 24.2. Bảng cổng — cái gì mở, cái gì không

| Cổng | Dịch vụ | Mở ra Internet? | Ai gọi được |
|---|---|---|---|
| 80 | Caddy (redirect sang 443) | Có | Cả thế giới |
| 443 | Caddy | Có | Cả thế giới |
| 3000 | FE Next.js | **Không** | Chỉ container trong network `res-mana` |
| 4000 | BE NestJS | **Không** | Chỉ container trong network `res-mana` |
| 5432 | PostgreSQL | **Không** | Chỉ container trong network `res-mana` |
| 6379 | Redis | **Không** | Chỉ container trong network `res-mana` |
| 22 | SSH | **Không** (mặc định) | Chỉ khi bạn mở cho `My IP`, và nên xoá sau khi dùng |

### 24.3. Cheat sheet lệnh

```bash
# ===== trên máy bạn =====
nslookup example.com                          # DNS trỏ đúng chưa
ssh -i ~/.ssh/restaurant-ec2 ec2-user@<EIP>   # SSH (nếu đã mở cổng 22)

# ===== trên EC2, user ec2-user, thư mục /opt/res-mana =====
cd /opt/res-mana/restaurant-management-system
docker compose --env-file .env.production ps                 # trạng thái BE stack
docker compose --env-file .env.production logs --tail=100 be  # log BE
docker compose --env-file .env.production restart be          # restart BE

cd /opt/res-mana/restaurant-management-system-FE
docker compose --env-file .env.production ps                 # trạng thái FE
docker compose --env-file .env.production build fe           # build lại FE (bắt buộc sau khi đổi NEXT_PUBLIC_*)
docker compose --env-file .env.production up -d fe

# proxy
cd /opt/res-mana/restaurant-management-system
docker compose --env-file .env.production -f deploy/proxy/docker-compose.yml logs --tail=80 caddy

# deploy tay bằng SHA cụ thể
/opt/res-mana/deploy-be.sh <SHA>
/opt/res-mana/deploy-fe.sh <SHA>

# backup + kiểm tra
/opt/res-mana/backup-to-s3.sh
aws s3 ls s3://<BACKUP_BUCKET>/postgres/ | tail -5

# đối chiếu tồn kho DB <-> Redis
docker compose --env-file .env.production run --rm be \
  node dist/scripts/ScriptOfSystem/reconcile-inventory.js

# health
docker inspect --format '{{.State.Health.Status}}' res-mana-be res-mana-fe
curl -fsS https://api.<DOMAIN>/health && echo
```

### 24.4. Câu hỏi hay gặp

**Có cần ACM (AWS Certificate Manager) không?** Không. Caddy tự xin và tự gia hạn chứng chỉ Let's Encrypt. ACM hữu ích khi
bạn dùng ALB/CloudFront; ở kiến trúc này nó là thêm một thứ phải quản lý.

**Có cần Route 53 không?** Không bắt buộc. Nếu domain đang có DNS ở nhà đăng ký hoặc Cloudflare, thêm hai bản ghi A là đủ
và không tốn phí hosted zone.

**Tại sao không mở cổng 4000 rồi gọi thẳng API?** Vì bạn sẽ phải làm HTTPS cho nó bằng tay, phải mở cổng ra Internet, và
mất khả năng đặt hai dịch vụ sau một tên miền. Caddy làm ba việc đó trong 12 dòng cấu hình.

**`docker compose down` có mất dữ liệu không?** Không. Nó xoá container và network, volume `pgdata`/`redisdata` vẫn còn.
`docker compose down -v` mới xoá volume — **đó là lệnh xoá database**.

**Vì sao `ps` ghi `(healthy)` mà API vẫn lỗi?** Healthcheck chỉ gọi `/health`. Nó không kiểm tra nghiệp vụ, không kiểm tra
quyền, không kiểm tra Redis có đúng dữ liệu. Xem mục 12.

**Sửa env BE có cần build lại không?** Không. BE đọc biến lúc chạy: `docker compose up -d be` là đủ để nạp biến mới. FE thì
ngược lại — xem mục 10.2.

**Đổi domain thì phải làm gì?** Theo thứ tự: sửa DNS → sửa `DOMAIN` trong env BE → sửa `FRONTEND_URL` → sửa
`NEXT_PUBLIC_API_ENDPOINT` và `NEXT_PUBLIC_URL` → **build lại FE** → tạo lại Caddy
(`up -d --force-recreate caddy`) → sửa OAuth redirect URI ở Google Console.

**Làm sao biết máy đang chạy commit nào?** `git -C /opt/res-mana/restaurant-management-system rev-parse HEAD`. Script deploy
checkout detached tại đúng SHA, nên lệnh này trả lời chính xác.

### 24.5. Lịch một ngày (nếu muốn làm gọn)

| Giờ | Việc | Mục |
|---|---|---|
| 08:00 | Budget, Project region, IAM role, EC2, EIP | 3–6 |
| 08:40 | DNS, chờ lan truyền (làm việc khác trong lúc chờ) | 7 |
| 09:00 | SSM, Docker, Compose, swap | 8 |
| 09:20 | Clone, network, hai file env | 9–10 |
| 09:45 | Deploy tay: postgres/redis → migrate → BE → FE → Caddy | 11 |
| 10:45 | Kiểm tra ứng dụng thật (đăng nhập, ghi, realtime) | 12 |
| 11:15 | Bucket S3, policy, script backup, cron, thử restore | 13 |
| 13:00 | OIDC, policy, hai role, biến repo | 14 |
| 13:45 | Hai script deploy, chạy tay từng cái | 15 |
| 14:30 | Hai workflow, PR, merge | 16–17 |
| 15:30 | Bài thử end-to-end, đọc log ba nơi | 18 |
| 16:15 | Ruleset, log rotation, alarm CPU | 21 |
