import { BadRequestException } from '@nestjs/common'
import { TableStatus } from '@prisma/client'

/**
 * Bàn có HAI trường nói về cùng một chuyện: `status` và `openedAt`.
 *
 * `status = OCCUPIED` nghĩa là "đang có khách", và `openedAt` là phiên mở bàn (khách quét QR chỉ
 * được khi trường này có giá trị). Ghi lệch một trong hai tạo ra trạng thái nửa vời mà không có
 * đường nào thoát: khách bị `Error.TableNotOpened`, nhân viên không mở lại được (open đòi
 * `openedAt` null) cũng không đóng được (close đòi `openedAt` có), còn trang Bàn ăn hiện "Chưa mở"
 * vì nó đọc `openedAt` chứ không đọc `status`.
 *
 * Hàm này giữ bất biến đó ở chỗ GHI, thay vì đi sửa dữ liệu đã lệch bằng tay mỗi lần.
 */
export function assertOpenSessionConsistent(change: { status?: TableStatus | null; openedAt?: Date | null }): void {
  // Lần cập nhật không gửi `status` thì không đụng tới phiên bàn — cho qua.
  if (change.status === undefined) return

  /**
   * Đặt `OCCUPIED` qua đường SỬA BÀN (đổi tên, kéo sơ đồ) không tạo phiên mở.
   *
   * `PUT /table-node/:id` không có trường `openedAt`: phiên bàn chỉ được tạo bởi
   * `POST /table-node/:id/open`. Vì vậy mọi lần gửi `status = OCCUPIED` ở đây đều là ghi trạng
   * thái "có khách" mà KHÔNG có phiên — đúng kiểu dữ liệu làm khách quét QR bị
   * `Error.TableNotOpened`. Muốn mở bàn thì dùng nút Mở bàn.
   */
  if (change.status === TableStatus.OCCUPIED) {
    throw new BadRequestException('Error.TableSessionInconsistent')
  }

  // Bỏ `OCCUPIED` (về AVAILABLE/HIDE/...) mà còn phiên mở: caller phải đóng phiên trước.
  if (change.openedAt) {
    throw new BadRequestException('Error.TableSessionInconsistent')
  }
}
