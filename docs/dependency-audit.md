# Rà lỗ hổng dependency (BE) — 29/11/2026

Đo bằng `npm audit --omit=dev`, tức chỉ tính thứ thật sự nằm trong image production: Dockerfile
runtime chạy `npm ci --omit=dev` (dòng 31), nên dev-dependency **không** vào image. Con số `npm audit`
không cờ là con số của máy dev, không phải của production.

| Phạm vi | Trước | Sau |
|---|---|---|
| Toàn bộ (kể cả dev) | 56 lỗ hổng · 1 critical · 29 high | 36 · 1 critical · 15 high |
| **Production** (`--omit=dev`) | 34 · 0 critical · **21 high** | **14 · 0 critical · 7 high** |

Không còn lỗ hổng `critical` nào trong đường chạy production.

## 1. Đã xử lý

### Gỡ hẳn dependency thay vì override

`src/job/reminder-cron.service.ts` là chỗ duy nhất còn import `@nestjs/bull` (`InjectQueue`) và
`bull` (`Queue`), trong khi mọi queue khác của dự án dùng `@nestjs/bullmq`. Nó vẫn chạy vì token
inject của hai gói là cùng một chuỗi `BullQueue_<tên>` — nhưng object thật là `bullmq.Queue` lại
được khai kiểu `bull.Queue`, hai API khác nhau. Đổi import sang `@nestjs/bullmq` + `bullmq`, gỡ
`@nestjs/bull` và `bull` khỏi `dependencies`.

Đây cũng là lỗ hổng duy nhất **không có bản vá** (`fixAvailable: false`) trong cây production —
gỡ là cách duy nhất. Đi kèm: `uuid@8` mà `bull` kéo vào cũng biến mất.

### Nâng trong tầm caret (không đổi API)

`zod` 4.1.12 → 4.6.7 · `axios` 1.13.2 → 1.21.1 · `lodash` 4.17.21 → 4.18.1 · `moment` 2.30.1 → 2.31.0

### Override transitive bị ghim exact

Nest 10 ghim cứng `express@4.21.2`, `body-parser@1.20.3`, `multer@1.4.4-lts.1`, nên `npm update`
không chạm tới được. `overrides` trong `package.json` là đường duy nhất mà không phải nâng Nest major:

| Gói | Trước | Sau | Ghi chú |
|---|---|---|---|
| `express` | 4.21.2 | 4.22.3 | cùng major |
| `path-to-regexp` (chỉ dưới `express`) | 0.1.12 | 0.1.13 | override lồng, **không** đụng `path-to-regexp@3` của `@nestjs/core` |
| `body-parser` | 1.20.3 | 1.20.9 | cùng major |
| `qs` | 6.13.0 | 6.17.1 | cùng major |
| `multer` | 1.4.4-lts.1 | 2.5.0 | **major** — xem mục 1.4 |
| `form-data` · `follow-redirects` · `defu` · `fflate` | — | 4.0.6 · 1.16.3 · 6.1.7 · 0.8.3 | patch |
| `ws` · `engine.io` · `socket.io-parser` · `socket.io-adapter` | — | 8.23.1 · 6.6.13 · 4.2.7 · 2.5.9 | patch của socket.io, cùng major |
| `jws` | 4.0.0 | 4.0.1 | `googleapis` dùng |

`overrides` không có chỗ ghi lý do, nên bảng này là lý do. **Nâng major xong thì bỏ override** —
để nguyên là chặn bản vá tương lai.

### multer 1 → 2: đây là chỗ dễ vỡ nhất, đã kiểm bằng chạy thật

Bộ e2e **không có test upload nào** (`grep "attach(" test/*.ts` → rỗng), nên "142 e2e xanh" không
chứng minh được gì cho `multer`. Đã dựng một probe tạm (không commit) cầm đúng `MediaController`
của repo + `MediaConfigService` thật, và chạy 5 ca: hai ảnh vào `memoryStorage`, `fileFilter` ném
`422 Error.InvalidMimeType`, ảnh 6MB bị `assertEvidenceSize` chặn, route ảnh menu nhận file, route
ảnh menu chặn mime lạ. **5/5 pass** với multer 2.5.0.

Đường upload vẫn chưa có test thường trực trong repo — nên thêm e2e cho `/media/upload` là việc
đáng làm ở lần chạm module media tới.

## 2. Còn lại trong production (14) — và vì sao chưa vá

### Chờ nâng major (không phải bản vá lặt vặt)

| Gói | Cần | Đường chạm |
|---|---|---|
| `prisma`, `@prisma/config`, `deepmerge-ts`, `effect` (4 high) | Prisma 7 | chỉ khi chạy Prisma CLI / load `prisma.config` — **không** nằm trong request path |
| `@nestjs/common`, `@nestjs/core`, `@nestjs/platform-express`, `@nestjs/platform-socket.io`, `@nestjs/websockets` (5 moderate) | Nest 12 | chính là `express` 5 + `body-parser` 2 + `file-type` 21 |

Nâng Nest 10 → 12 là đổi `express` 4 → 5 (đổi hành vi routing/middleware), không phải một bản vá.
Nên làm thành một đợt riêng, có e2e chạy trước/sau để so. Prisma 7 tương tự.

### Không chạm được từ bên ngoài

| Gói | Vì sao không khai thác được |
|---|---|
| `glob`, `minimatch`, `brace-expansion` (3 high) | lỗi nằm ở pattern do người gọi truyền vào; pattern trong repo là hằng số trong code, không có request nào đi tới chúng. Riêng `glob` high là lỗi của **CLI** `glob -c`, dự án không gọi CLI đó |
| `file-type` (moderate) | advisory nằm ở `ParseFilePipe`/`FileTypeValidator`; repo không dùng cả hai (kiểm mime bằng `fileFilter` của multer) |
| `uuid` (moderate) | advisory là `v3/v5/v6` khi truyền `buf`; repo chỉ gọi `v4()` không tham số |

### Dev-only, không vào image

`handlebars` (**critical**), `js-yaml`, `serialize-javascript`, `flatted`, `tmp`, `picomatch`,
`browserslist`, `@nestjs/cli` — tất cả nằm trong devDependency và bị `npm ci --omit=dev` loại khỏi
image runtime. Vẫn nên xử lý khi tiện: chúng chạy trên máy dev và trong CI.

## 3. Đo lại

```bash
npm audit --omit=dev            # 14 lỗ hổng, 0 critical, 7 high
npm audit --audit-level=high    # còn high: xem mục 2
npm ls multer express qs        # xác nhận override có hiệu lực
```

Kiểm chứng kèm theo đợt này: `tsc --noEmit` sạch, `eslint src` sạch, `npm test` 429/429,
`npm run test:e2e -- --runInBand` 142/142, `npm run build` exit 0.
