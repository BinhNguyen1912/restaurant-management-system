-- Sổ cái: khoá CẢ NỘI DUNG của bút toán, không chỉ trạng thái (prod-readiness §M2 #5).
--
-- Migration 20261127000000 đã dựng trigger append-only. Nhưng `ledger_entry_guard` ở đó chỉ kiểm
-- trạng thái: một bút toán DRAFT vẫn `UPDATE` được `branchId`, `refType`, `refId`, khoá idempotency
-- hay `requestHash` trước khi POSTED. Với dữ liệu tiền, đó là đường ghi sai hoàn toàn hợp lệ ở tầng
-- DB: bút toán của chi nhánh A bị gắn sang chi nhánh B, hoặc cùng một eventKey bị trỏ sang đơn khác
-- rồi mới POSTED — báo cáo sai mà không có bút toán đảo nào để giải trình.
--
-- Từ nay chỉ đúng một bước đi được: DRAFT -> POSTED (kèm `postedAt`). Mọi cột định danh bất động.
--
-- Ngoại lệ có kiểm soát vẫn giữ nguyên như migration gốc: `SET LOCAL app.allow_ledger_delete = 'on'`
-- trong transaction của script dọn dữ liệu / test. Production không đặt cờ này.

CREATE OR REPLACE FUNCTION "ledger_entry_guard"() RETURNS trigger AS $$
BEGIN
  IF current_setting('app.allow_ledger_delete', true) = 'on' THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;

  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'append-only: "LedgerEntry" không được xoá'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;

  IF OLD."status" = 'POSTED' THEN
    RAISE EXCEPTION 'append-only: bút toán đã POSTED không được sửa'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;

  IF NEW."status" <> 'POSTED' OR NEW."postedAt" IS NULL THEN
    RAISE EXCEPTION 'LedgerEntry chỉ được chuyển DRAFT -> POSTED'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;

  IF NEW."id" <> OLD."id"
     OR NEW."branchId" <> OLD."branchId"
     OR NEW."refType" <> OLD."refType"
     OR NEW."refId" <> OLD."refId"
     OR NEW."idempotencyKey" <> OLD."idempotencyKey"
     OR NEW."requestHash" <> OLD."requestHash"
     OR NEW."currency" <> OLD."currency"
     OR NEW."occurredAt" <> OLD."occurredAt"
     OR NEW."reversalOfId" IS DISTINCT FROM OLD."reversalOfId" THEN
    RAISE EXCEPTION 'append-only: bút toán chỉ được chuyển DRAFT -> POSTED, không đổi nội dung'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
