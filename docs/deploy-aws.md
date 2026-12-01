# Deploy 2 repo lên AWS

Hướng dẫn này đưa `restaurant-management-system` (BE) và `restaurant-management-system-FE` lên AWS
**bằng đúng những artifact đã có trong repo**: `Dockerfile` của từng repo, `docker-compose.yml` của
từng repo, `deploy/proxy/` (Caddy) và `deploy/backup/`. Không viết lại hạ tầng, không chuyển sang
Kubernetes/ECS ở bước này.

Đọc `docs/deploy.md` trước file này: nó giải thích *vì sao* từng bước tồn tại. File này chỉ trả lời
"trên AWS thì bấm/ chạy cái gì".

---

## 0. Chọn đường đi

| | A. Một EC2 chạy docker compose (**khuyến nghị hôm nay**) | B. Managed (RDS + ECS + ALB) |
|---|---|---|
| Khớp artifact hiện có | 100% — compose + Caddy + backup script dùng nguyên | phải viết lại compose thành task definition, thêm ECR |
| Chi phí/tháng | ~20–33 USD | ~90–150 USD |
| Thời gian dựng | 1–2 giờ | 1–3 ngày |
| Điểm yếu | Postgres và Redis cùng sống trên 1 ổ đĩa của 1 máy | nhiều mảnh, nhưng có PITR + failover |

Chọn **A**. Mục 12 nói khi nào và đổi cái gì để lên B.

Ba biến cần bạn tự điền trong suốt file:

```bash
DOMAIN=abc.com            # tên miền bạn đã mua (bất kỳ nhà đăng ký nào)
REGION=ap-southeast-1     # Singapore: gần VN nhất
```

---

## 1. Trước khi tạo gì: khoá tài khoản lại (15 phút)

Làm trước, vì đây là những thứ đắt nhất khi bỏ sót.

1. **Không dùng root cho công việc hằng ngày.** IAM → Users → tạo `resmana-admin`, bật MFA, gán quyền
   admin. Đăng xuất root, từ giờ dùng user này.
2. **Billing → Budgets → tạo budget 50 USD**, cảnh báo ở 50% và 100%. Tài khoản mới bị quét và bị
   tạo tài nguyên lạ là chuyện có thật; budget là thứ duy nhất báo cho bạn biết.
3. Region: chọn `ap-southeast-1`. Mọi thứ dưới đây tạo trong region này.

---

## 2. Tên miền

Cần 2 tên:

- `app.$DOMAIN` → giao diện
- `api.$DOMAIN` → API

Cách đơn giản nhất: Route 53 → Hosted zone cho `$DOMAIN`, rồi trỏ nameserver của nhà đăng ký về 4
NS mà Route 53 cấp. Sau đó thêm 2 bản ghi **A** (mục 4, sau khi có Elastic IP).

TLS không cần làm gì: Caddy trong `deploy/proxy` tự xin Let's Encrypt. Điều kiện là **DNS phải đúng
trước khi start proxy** — Let's Encrypt xác thực qua cổng 80.

---

## 3. EC2

EC2 → Launch instance:

| Mục | Giá trị | Vì sao |
|---|---|---|
| AMI | Ubuntu Server 24.04 LTS (**arm64**) | rẻ hơn x86, mọi image dùng trong compose đều có bản arm64 |
| Instance type | `t4g.small` (2 vCPU / 2 GB) | đủ chạy; xem ghi chú build bên dưới |
| Storage | EBS gp3 **40 GB** | image Docker 2 repo + Postgres sống ở đây |
| Security group | xem bên dưới | |
| Elastic IP | gắn sau khi tạo | IP không đổi khi reboot |

**Ghi chú build:** `next build` + `nest build` cần hơn 2 GB RAM. Bật swap ngay sau khi SSH vào (mục 4),
hoặc chọn `t4g.medium` (4 GB, ~+15 USD/tháng) nếu bạn thấy build bị `Killed`.

### Security group `resmana-web`

| Port | Source | Ghi chú |
|---|---|---|
| 443 | 0.0.0.0/0 | HTTPS |
| 80 | 0.0.0.0/0 | Let's Encrypt + redirect |
| 22 | **IP nhà bạn/32** | hoặc bỏ hẳn, dùng SSM ở dưới |

**Không bao giờ mở 5432 hay 6379.** Postgres/Redis trong compose cố tình không publish port; mở ra
là bị quét trong vài giờ.

### IAM role cho instance (thay cho access key)

Tạo role `resmana-ec2` với 2 policy, gắn vào instance:

- `AmazonSSMManagedInstanceCore` — cho phép vào máy bằng Session Manager, khỏi mở cổng 22.
- Policy tự tạo cho phép `s3:PutObject/ListBucket` trên bucket backup (mục 8).

Có role này thì `aws s3 cp` trên máy chạy được mà **không cần lưu access key** ở đâu cả.

### Vào máy

```bash
# chọn 1 trong 2
ssh -i ~/.ssh/resmana.pem ubuntu@<Elastic-IP>
aws ssm start-session --target i-xxxxxxxx        # nếu đã gắn role SSM, không cần mở cổng 22
```

---

## 4. Cài đặt trên máy (chép nguyên khối)

```bash
# 1. Gói cần thiết: docker + compose plugin + awscli
sudo apt update
sudo apt install -y docker.io docker-compose-v2 awscli git
sudo systemctl enable --now docker
sudo usermod -aG docker ubuntu        # logout/login lại để có hiệu lực

# 2. Swap 2 GB — để `next build` không bị OOM trên máy 2 GB
sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile
sudo mkswap /swapfile && sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab

# 3. Kiểm tra
docker compose version && free -h

# 4. Lấy code (private repo -> dùng deploy key, không dùng mật khẩu GitHub)
ssh-keygen -t ed25519 -C "ec2-resmana" -N "" -f ~/.ssh/id_resmana
cat ~/.ssh/id_resmana.pub     # dán vào Settings -> Deploy keys của TỪNG repo (read-only)
mkdir -p ~/res-mana && cd ~/res-mana
GIT_SSH_COMMAND='ssh -i ~/.ssh/id_resmana' git clone git@github.com:<ban>/restaurant-management-system.git
GIT_SSH_COMMAND='ssh -i ~/.ssh/id_resmana' git clone git@github.com:<ban>/restaurant-management-system-FE.git

# 5. Network dùng chung: CẢ 3 compose đều khai báo network này là `external`
docker network create res-mana
```

> Bước 5 là bẫy số một. `docker-compose.yml` của BE và FE đều ghi `external: true` cho network
> `res-mana`, nên nếu chưa `create` thì `up` báo lỗi ngay.

---

## 5. Secrets: `.env.production`

Không commit. Không nhét vào image. Trên máy chủ, mỗi repo một file, quyền `600`.

```bash
cd ~/res-mana/restaurant-management-system
cp .env.production.example .env.production
nano .env.production
chmod 600 .env.production
```

Giá trị bắt buộc phải đổi (đừng để nguyên mẫu):

```bash
DOMAIN=abc.com
POSTGRES_PASSWORD=$(openssl rand -hex 24)       # sinh rồi dán vào
Admin_email=admin@abc.com
Admin_password=<mật khẩu mạnh, đây là tài khoản quản trị thật>
ACCESS_TOKEN_SECRET=$(openssl rand -hex 32)
REFRESH_TOKEN_SECRET=$(openssl rand -hex 32)
FRONTEND_URL=https://app.abc.com                # CORS: sai cái này thì FE gọi API bị chặn
VNPAY_RETURN_URL=https://api.abc.com/payment/vnpay/return
TZ=Asia/Ho_Chi_Minh
LOG_RETENTION_MONTHS=12
```

Để **trống** `TWO_FACTOR_ENFORCEMENT` ở lần deploy đầu. Bật nó khi FE đã có màn hình enrolment,
không thì bạn tự khoá đường vào của chính mình (env example đã ghi rõ).

Dịch vụ ngoài cần điền: `RESEND_API_KEY`, `CLOUDINARY_*`, `VNPAY_*`. Thiếu chúng thì app vẫn chạy,
chỉ mất email/ảnh/thanh toán online.

---

## 6. Lần đầu: BE

```bash
cd ~/res-mana/restaurant-management-system

# build image + chạy (postgres, redis, be)
docker compose --env-file .env.production up -d --build

# chờ healthy
docker compose --env-file .env.production ps
```

Khi cả ba service `healthy`, chạy phần **một lần mỗi deploy**:

```bash
# 1. Migrate + danh mục tài khoản + seed role/admin
docker compose --env-file .env.production run --rm be npm run deploy:prepare:prod

# 2. BẮT BUỘC khi bộ route đổi: cấp quyền cho các module mới
docker compose --env-file .env.production run --rm be \
  node dist/scripts/ScriptOfSystem/create-permissions.js
```

Bước 2 không nằm trong `deploy:prepare:prod`. Bản phát hành này thêm 6 module
(`CAMPAIGNS`, `KITCHEN`, `PURCHASE_ORDER`, `STOCKTAKE`, `SUPPLIER`, `ORDERS`), nên **bỏ bước 2 thì
sáu màn mới trả 403 cho mọi vai trò kể cả ADMIN**, còn các màn cũ vẫn chạy — rất dễ bị chẩn đoán
nhầm thành lỗi FE. `docs/deploy.md` có cùng cảnh báo này.

Kiểm tra nhanh, chưa cần domain:

```bash
docker exec res-mana-be curl -fsS http://localhost:4000/health && echo OK
docker exec res-mana-be date      # phải ra giờ VN (+07), không phải UTC
```

Lệnh `date` không phải chuyện phụ: nếu container chạy UTC, báo cáo và sổ quỹ lệch ngày trong 7 giờ
đầu ngày. `TZ` đã có sẵn trong `Dockerfile` và `docker-compose.yml` — đừng xoá.

---

## 7. Lần đầu: FE

```bash
cd ~/res-mana/restaurant-management-system-FE
cp .env.production.example .env.production
nano .env.production      # NEXT_PUBLIC_API_ENDPOINT=https://api.abc.com, NEXT_PUBLIC_URL=https://app.abc.com
chmod 600 .env.production

docker compose --env-file .env.production up -d --build
```

`NEXT_PUBLIC_*` là **build-time**: nó được nhúng vào bundle lúc `next build`, không đọc lúc chạy.
Đổi domain API mà không `--build` lại thì FE vẫn gọi domain cũ — lỗi này không hiện trong log server,
chỉ hiện ở console trình duyệt.

Nếu dùng Google OAuth, thêm `https://app.$DOMAIN/auth/login/google` vào Authorized redirect URIs.

---

## 8. Caddy: bật HTTPS

```bash
cd ~/res-mana/restaurant-management-system/deploy/proxy
DOMAIN=abc.com sudo -E docker compose up -d
docker logs -f res-mana-proxy          # xem Caddy xin chứng chỉ
```

Caddyfile đã định tuyến sẵn: `app.$DOMAIN` → `fe:3000`, `api.$DOMAIN` → `be:4000`, và `/api/*` vẫn
về FE vì FE có route handler riêng.

Kiểm tra từ máy bạn:

```bash
curl -I https://app.abc.com
curl -fsS https://api.abc.com/health && echo OK
```

Nếu Caddy không xin được chứng chỉ: DNS chưa trỏ đúng, hoặc cổng 80 bị chặn trong security group.

---

## 9. Backup — đừng bỏ bước này

Trong repo đã có `deploy/backup/backup-postgres.sh` (pg_dump + giữ 14 bản ngày / 8 tuần / 12 tháng).

```bash
# chạy tay thử một lần
cd ~/res-mana/restaurant-management-system && ./deploy/backup/backup-postgres.sh

# cron: 02:30 hằng ngày, sau giờ đóng quán
crontab -e
30 2 * * * cd /home/ubuntu/res-mana/restaurant-management-system && ./deploy/backup/backup-postgres.sh >> backups/backup.log 2>&1 && aws s3 sync backups/ s3://resmana-backup-$DOMAIN/postgres/ --delete
```

Tạo bucket S3 `resmana-backup-$DOMAIN`: bật **Versioning**, lifecycle chuyển sang STANDARD_IA sau 30
ngày, xoá sau 180 ngày. Script không tự đẩy lên S3 — phần `aws s3 sync` ở cron là của bạn.

Thêm một lớp nữa, rẻ và cứu được cả ổ hỏng: EC2 → Lifecycle Manager (DLM) → policy snapshot hằng
ngày cho volume, giữ 7 bản.

**Redis:** tồn kho đang dùng nằm trong Redis (`--appendonly yes`). Mất Redis thì dựng lại từ
`Ingredient.stock` trong Postgres:

```bash
docker compose --env-file .env.production run --rm be \
  node dist/scripts/ScriptOfSystem/reconcile-inventory.js --fix
```

`--fix` mới là phần dựng lại: nó lấy `Ingredient.stock` làm chuẩn rồi **ghi đè** Redis. Bỏ `--fix`
thì script chỉ in ra chỗ lệch rồi thoát — dễ tưởng là đã khôi phục xong.

Hãy chạy thử `./deploy/backup/restore-postgres.sh` trên một máy/DB trắng **một lần** trước khi cần
đến nó thật. Backup chưa từng restore thử thì chưa phải là backup.

---

## 10. Checklist nghiệm thu (làm thật, đừng đoán)

- [ ] `curl -fsS https://api.$DOMAIN/health` → 200
- [ ] `docker exec res-mana-be date` → giờ VN
- [ ] Đăng nhập được bằng tài khoản admin vừa đặt
- [ ] Mở một màn thuộc module mới (ví dụ **Chiến dịch** hoặc **Bếp**) → **không** 403 (chứng minh bước `create-permissions` đã chạy)
- [ ] Tạo 1 đơn, thêm món, in phiếu tính tiền
- [ ] `docker compose ps` ở cả 3 stack (be, fe, proxy) đều `healthy`/`running`
- [ ] `crontab -l` có dòng backup; `ls backups/` có file `.sql.gz` sau lần chạy đầu
- [ ] Đăng xuất, đăng nhập lại sau 2 phút (kiểm refresh token)

---

## 11. Chi phí (≈, region ap-southeast-1)

| Mục | ≈ USD/tháng |
|---|---|
| EC2 `t4g.small` chạy 24/7 | 12–15 |
| EBS gp3 40 GB | 3.2 |
| Elastic IP (gắn vào instance đang chạy) | 0 |
| S3 backup (< 5 GB) | < 1 |
| Route 53 hosted zone + truy vấn | 0.5–1 |
| EBS snapshot (7 bản) | 1–2 |
| **Tổng** | **~20–23** |

Dùng `t4g.medium` thì cộng thêm ~15. Giá thay đổi theo thời điểm — đối chiếu lại trang Pricing trước
khi hứa với ai.

---

## 12. Khi nào nâng cấp lên managed

Điểm yếu thật của đường A không phải CPU mà là **Postgres, Redis và app cùng nằm trên một ổ**: mất
instance là mất cả ba cùng lúc, và snapshot chỉ cứu tới lần snapshot cuối.

Nâng cấp theo thứ tự này, mỗi bước độc lập:

1. **Postgres → RDS** (`db.t4g.micro`, single-AZ). Được PITR từng phút. Đổi `DATABASE_URL` là xong.
   Đây là bước đáng làm sớm nhất khi có khách thật.
2. **Image → ECR + GitHub Actions**: build ở CI (đã có sẵn workflow) rồi `docker pull`, thay vì build
   trên máy chủ. Build trên `t4g.small` là lý do phổ biến nhất khiến deploy chậm và hết RAM.
3. **Redis → ElastiCache** — hoặc chuyển tồn kho khả dụng về Postgres và coi Redis là cache thuần
   (khi đó mất Redis chỉ là chậm, không phải lệch số).
4. **ECS Fargate + ALB** khi cần nhiều instance hoặc zero-downtime deploy. Lúc đó Caddy được thay bằng
   ALB + ACM.

---

## 13. Bẫy đã trả giá

| Bẫy | Triệu chứng | Cách tránh |
|---|---|---|
| Quên `create-permissions` | 6 màn mới trả 403 cho mọi vai trò | chạy bước 2 ở mục 6 mỗi khi bộ route đổi |
| Thiếu `docker network create res-mana` | `network res-mana declared as external, but could not be found` | mục 4 bước 5 |
| Đổi domain mà không rebuild FE | FE gọi domain cũ, console báo lỗi CORS | `NEXT_PUBLIC_*` là build-time |
| Container chạy UTC | báo cáo/sổ quỹ lệch ngày trong 7 giờ đầu ngày | giữ `TZ=Asia/Ho_Chi_Minh` ở tầng container |
| Mở 5432/6379 ra Internet | DB bị quét và xoá trong vài giờ | không publish port, chỉ network nội bộ |
| Bật `TWO_FACTOR_ENFORCEMENT` sớm | tự khoá toàn bộ ADMIN khỏi hệ thống | chỉ bật sau khi FE có màn enrolment |
| Root access key nằm trong `.env` hay repo | mất tài khoản AWS | IAM role cho instance, deploy key cho git |
| Backup chưa restore thử | tưởng có backup, thật ra file hỏng | chạy `restore-postgres.sh` một lần trên DB trắng |
