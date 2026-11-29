-- Nhật ký cho danh mục tài khoản kế toán (prod-readiness §M2 #6).
--
-- Vì sao: `type` quyết định chiều số dư tự nhiên và cách lên báo cáo của MỌI dòng đã ghi. Đổi loại
-- của một tài khoản đã có bút toán là viết lại lịch sử bằng một câu UPDATE — đúng thứ mà Luật Kế
-- toán 88/2015 (Điều 41: không tẩy xoá, không sửa chữa sổ) cấm. Từ nay API chặn việc đó (tài khoản
-- đã có bút toán chỉ đổi được `name`), và mỗi thay đổi danh mục để lại một dòng `AuditLog` để giải
-- trình được ai đổi, từ gì sang gì.
ALTER TYPE "public"."AuditAction" ADD VALUE IF NOT EXISTS 'LEDGER_ACCOUNT_CREATED';
ALTER TYPE "public"."AuditAction" ADD VALUE IF NOT EXISTS 'LEDGER_ACCOUNT_UPDATED';
ALTER TYPE "public"."AuditAction" ADD VALUE IF NOT EXISTS 'LEDGER_ACCOUNT_DELETED';

ALTER TYPE "public"."AuditEntityType" ADD VALUE IF NOT EXISTS 'LEDGER_ACCOUNT';
