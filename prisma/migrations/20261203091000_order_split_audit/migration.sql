-- Nhật ký kiểm toán cho tách hoá đơn (ticket #05, F4).
--
-- Mỗi phần tách là một lần tiền vào thật, nên phải biết ai tách, chia mấy phần, ai thu phần nào —
-- cùng chuẩn với gộp đơn / chuyển bàn.
ALTER TYPE "AuditAction" ADD VALUE IF NOT EXISTS 'ORDER_SPLIT_CREATED';
ALTER TYPE "AuditAction" ADD VALUE IF NOT EXISTS 'ORDER_SPLIT_PART_PAID';
ALTER TYPE "AuditAction" ADD VALUE IF NOT EXISTS 'ORDER_SPLIT_COMPLETED';
ALTER TYPE "AuditEntityType" ADD VALUE IF NOT EXISTS 'ORDER_SPLIT';
