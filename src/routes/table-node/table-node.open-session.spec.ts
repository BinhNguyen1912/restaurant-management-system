import { BadRequestException } from '@nestjs/common'
import { TableStatus } from '@prisma/client'

import { assertOpenSessionConsistent } from './table-node.open-session'

/**
 * Bàn có HAI trường nói về cùng một chuyện: `status` và `openedAt`.
 *
 * Nếu chỉ một trong hai được ghi, DB có bàn `OCCUPIED` mà `openedAt` null: khách quét QR bị
 * `Error.TableNotOpened`, nhân viên không mở lại được (open đòi `openedAt` null) cũng không đóng
 * được (close đòi `openedAt` có), còn trang Bàn ăn lại hiện "Chưa mở" vì đọc `openedAt`.
 */
describe('assertOpenSessionConsistent', () => {
  it('từ chối đặt OCCUPIED qua đường sửa bàn — phiên chỉ do nút Mở bàn tạo', () => {
    // Đường sửa bàn không có `openedAt`, nên mọi status=OCCUPIED ở đây đều là "có khách mà
    // không có phiên" — chính kiểu dữ liệu làm khách quét QR bị Error.TableNotOpened.
    expect(() => assertOpenSessionConsistent({ status: TableStatus.OCCUPIED })).toThrow(BadRequestException)
    expect(() => assertOpenSessionConsistent({ status: TableStatus.OCCUPIED, openedAt: null })).toThrow(
      BadRequestException,
    )
  })

  it('từ chối phiên mở còn sót khi bỏ OCCUPIED', () => {
    expect(() => assertOpenSessionConsistent({ status: TableStatus.AVAILABLE, openedAt: new Date() })).toThrow(
      BadRequestException,
    )
  })

  it('cho đặt AVAILABLE không kèm phiên mở', () => {
    expect(() => assertOpenSessionConsistent({ status: TableStatus.AVAILABLE, openedAt: null })).not.toThrow()
  })

  it('bỏ qua khi lần cập nhật không đụng tới hai trường này', () => {
    expect(() => assertOpenSessionConsistent({ status: undefined, openedAt: undefined })).not.toThrow()
    expect(() => assertOpenSessionConsistent({ status: undefined })).not.toThrow()
  })
})
