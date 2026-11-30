import { ConflictException, NotFoundException } from '@nestjs/common'

/**
 * Danh sách người nhận đã đổi kể từ lúc xem trước.
 *
 * Vì sao là 409 chứ không "gửi theo danh sách mới": người dùng đã nhìn thấy một con số và bấm gửi
 * dựa trên con số đó. Gửi cho một danh sách khác — khách vừa rút đồng ý, hoặc vừa đủ điều kiện vào
 * phân khúc — là làm một việc khác với việc đã được duyệt. Lần gửi này KHÔNG ghi gì cả.
 */
export const SegmentChangedException = new ConflictException({
  message: 'Error.SegmentChangedSincePreview',
  path: 'expectedCount',
})

export const CampaignNotFoundException = new NotFoundException({
  message: 'Error.CampaignNotFound',
  path: 'id',
})
