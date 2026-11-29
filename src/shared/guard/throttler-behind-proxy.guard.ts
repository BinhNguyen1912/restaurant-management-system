import { ThrottlerGuard } from '@nestjs/throttler'
import { Injectable } from '@nestjs/common'
import { REQUEST_USER_KEY } from '@/shared/constants/auth.constant'
import { AccessTokenPayload } from '@/shared/types/jwt.types'

/**
 * Khoá đếm request cho throttler.
 *
 * IP một mình là sai đơn vị đếm: nhiều người dùng chung một IP (phòng kế toán, NAT của nhà mạng)
 * thì cùng ăn một xô 40 request/phút — quán đông là 429 hàng loạt dù mỗi người gọi rất ít, trong
 * khi kẻ tấn công chỉ cần đổi IP là có xô mới.
 *
 * Đã đăng nhập ⇒ đếm theo **người**. `AuthenticationGuard` chạy trước guard này và đã gắn
 * `request.user` từ access token, nên đây là người gọi thật chứ không phải giá trị client tự khai.
 * Chưa đăng nhập (đăng nhập, quên mật khẩu, trang khách) ⇒ không còn gì khác để bám, vẫn theo IP.
 */
export function throttleTracker(req: Record<string, any>): string {
  const user = req[REQUEST_USER_KEY] as AccessTokenPayload | undefined
  if (user?.userId != null) {
    return `user:${user.userId}`
  }
  const ip = req.ips?.length ? req.ips[0] : req.ip
  return `ip:${ip}`
}

@Injectable()
export class ThrottlerBehindProxyGuard extends ThrottlerGuard {
  protected async getTracker(req: Record<string, any>): Promise<string> {
    return throttleTracker(req)
  }
}
