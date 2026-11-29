-- VAT theo TỪNG MÓN.
--
-- Trước đây VAT là một mức của cả đơn (`Branch.taxRate`, snapshot vào `Order.taxRate`). Nhưng luật
-- VN đánh thuế theo LOẠI HÀNG: đồ ăn 8%, rượu/bia 10% — một đơn gọi bia và món ăn chịu hai mức,
-- và hoá đơn phải thể hiện đúng mức của từng dòng. Một mức cho cả đơn nghĩa là quán bia hoặc thu
-- thiếu thuế (khai 8% cho bia) hoặc thu thừa (khai 10% cho cơm).
--
-- `Product.taxRate` NULL = theo chi nhánh; không backfill: đơn cũ và món cũ giữ đúng hành vi cũ.
ALTER TABLE "Product" ADD COLUMN "taxRate" DECIMAL(5, 2);

-- Snapshot mức thuế lên DÒNG MÓN, cùng lý do `Order.taxRate` đã snapshot: đổi mức thuế của món
-- sau này không được làm đơn đã báo giá cho khách (và hoá đơn đã in) sai đi.
-- NULL = dòng của đơn cũ, tính theo `Order.taxRate` như trước.
ALTER TABLE "ProductSKUSnapshot" ADD COLUMN "taxRate" DECIMAL(5, 2);

-- Phiếu in phải thể hiện thuế theo TỪNG MỨC (bia 10%, đồ ăn 8%) chứ không chỉ một con số tổng.
-- Chụp lại lúc cấp phiếu như `itemsSnapshot`: đổi mức thuế của món về sau không làm phiếu đã in
-- sai đi. Phiếu cũ mặc định `[]` — FE quay về cách hiện một mức như trước.
ALTER TABLE "Invoice" ADD COLUMN "taxLines" JSONB NOT NULL DEFAULT '[]';
