-- Đặt bàn công khai (khách vãng lai, không có tài khoản).
--
-- `Reservation.userId` phải cho phép NULL: khách tự đặt từ website công khai chưa có tài khoản nào
-- để gắn vào, mà cột này là FK NOT NULL tới User. Mọi lượt do nhân viên hoặc khách đã đăng nhập tạo
-- vẫn có userId như trước — không có dữ liệu cũ nào bị đổi.
--
-- ON DELETE SET NULL thay cho NO ACTION mặc định: nếu một tài khoản bị xoá cứng thì lượt đặt bàn của
-- họ phải sống tiếp như một lượt khách vãng lai, không chặn việc xoá tài khoản và cũng không mất
-- lịch sử đặt bàn. (Luồng xoá hiện tại là xoá mềm nên hành vi này chỉ là lưới an toàn.)
ALTER TABLE "Reservation" ALTER COLUMN "userId" DROP NOT NULL;

ALTER TABLE "Reservation" DROP CONSTRAINT "Reservation_userId_fkey";

ALTER TABLE "Reservation"
  ADD CONSTRAINT "Reservation_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

-- Truy vấn của màn hình lượt đặt công khai đọc theo (chi nhánh, thời điểm tạo).
CREATE INDEX "Reservation_branchId_createdAt_idx" ON "Reservation"("branchId", "createdAt");
