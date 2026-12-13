-- Bút toán nhập kho: Nợ INVENTORY / Có SUPPLIER_PAYABLE.
--
-- Trước migration này, nhập hàng (nhập lẻ và nhận theo đơn mua) chỉ tăng Ingredient.stock và tạo
-- StockReceipt — không có bút toán. Trong khi đó bán hàng ghi giá vốn Nợ COGS / Có INVENTORY.
-- Nghĩa là INVENTORY chỉ nhận vế Có và âm dần: nhập 100 triệu hàng thì sổ kho ghi âm 100 triệu,
-- và bảng cân đối không bao giờ khớp với tiền thật đã trả nhà cung cấp.
ALTER TYPE "LedgerRefType" ADD VALUE IF NOT EXISTS 'ORDER_INVENTORY_RECEIPT';
