import { throttleTracker } from '@/shared/guard/throttler-behind-proxy.guard'

/**
 * Khoá đếm request của throttler. Chỗ dễ sai là gộp nhiều người vào một xô: mỗi người một xô thì
 * giới hạn mới có nghĩa, còn một xô chung theo IP thì quán đông bị 429 oan.
 */
describe('throttleTracker', () => {
  it('đã đăng nhập thì đếm theo người, không theo IP', () => {
    expect(throttleTracker({ user: { userId: 7 }, ip: '203.0.113.5', ips: ['203.0.113.5'] })).toBe(
      'user:7',
    )
  })

  it('ba nhân viên chung một IP văn phòng có ba xô riêng', () => {
    const ip = '203.0.113.5'
    const keys = [11, 12, 13].map((userId) => throttleTracker({ user: { userId }, ip, ips: [ip] }))

    expect(new Set(keys).size).toBe(3)
  })

  it('userId = 0 vẫn tính là người đã đăng nhập, không rơi về IP vì falsy', () => {
    expect(throttleTracker({ user: { userId: 0 }, ip: '203.0.113.5', ips: ['203.0.113.5'] })).toBe(
      'user:0',
    )
  })

  it('chưa đăng nhập thì đếm theo IP thật của client, không phải IP proxy', () => {
    // `trust proxy` = 1 ⇒ `ips[0]` là client, `ip` là proxy.
    expect(throttleTracker({ ip: '10.0.0.1', ips: ['203.0.113.9', '10.0.0.1'] })).toBe(
      'ip:203.0.113.9',
    )
  })

  it('không qua proxy thì lấy `req.ip`', () => {
    expect(throttleTracker({ ip: '198.51.100.4', ips: [] })).toBe('ip:198.51.100.4')
  })

  it('request dựng tay thiếu `ips` không làm ném lỗi', () => {
    expect(throttleTracker({ ip: '198.51.100.7' })).toBe('ip:198.51.100.7')
  })
})
