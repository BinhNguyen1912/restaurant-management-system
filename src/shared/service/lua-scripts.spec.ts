import { DEDUCT_STOCK_LUA, REVERT_STOCK_LUA } from '@/shared/constants/lua-scripts'

/**
 * Script Lua phải nằm TRONG bundle, không phải file rời trong `dist`.
 *
 * Lỗi production 07/12: image thiếu `/app/dist/scripts/lua`, API chết ngay khi khởi động và mọi
 * request trả 502. Nguyên nhân là bước copy asset của `nest-cli.json` phụ thuộc bản build/Docker
 * layer cache — không type check nào phủ được. Test này khoá lại: script là hằng số TS nên nếu ai
 * xoá nhầm hoặc rỗng hoá, build đỏ ngay.
 */
describe('Lua scripts nhúng trong bundle', () => {
  it('có nội dung thật, không rỗng', () => {
    expect(DEDUCT_STOCK_LUA.length).toBeGreaterThan(1500)
    expect(REVERT_STOCK_LUA.length).toBeGreaterThan(200)
  })

  it('deduct giữ nguyên các bất biến nghiệp vụ', () => {
    // Hai lượt: kiểm đủ rồi mới ghi (ticket #17) — trừ một phần rồi báo lỗi là mất hàng.
    expect(DEDUCT_STOCK_LUA).toContain('LƯỢT 1')
    expect(DEDUCT_STOCK_LUA).toContain('LƯỢT 2')
    // Cộng dồn nhu cầu cùng nguyên liệu ở nhiều món.
    expect(DEDUCT_STOCK_LUA).toMatch(/needs\[id\] = \(needs\[id\] or 0\) \+ needQty/)
    // Đổi đơn vị qua bảng quy đổi.
    expect(DEDUCT_STOCK_LUA).toContain('unit:conv:')
    // Báo thiếu hàng để service trả lỗi nghiệp vụ, và hoàn tác được đúng số đã trừ.
    expect(DEDUCT_STOCK_LUA).toContain('NotEnough')
    expect(DEDUCT_STOCK_LUA).toContain('deducted')
    // Cảnh báo tồn thấp.
    expect(DEDUCT_STOCK_LUA).toContain('stock:low')
  })

  it('revert CỘNG LẠI đúng số đã trừ, không tính lại chênh lệch', () => {
    expect(REVERT_STOCK_LUA).toContain('currentStock + quantity')
    // Công thức sai cũ phải không còn.
    expect(REVERT_STOCK_LUA).not.toContain('newStock - currentStock')
  })

  it('không còn dấu hiệu đọc file từ đĩa trong redis service', () => {
    // Đọc mã nguồn để chặn việc quay lại `fs.readFileSync` cho script Lua.
    const source = require('fs').readFileSync(
      require('path').resolve(__dirname, 'redis.service.ts'),
      'utf8',
    ) as string
    expect(source).not.toMatch(/readFileSync\(.*lua/i)
    expect(source).not.toMatch(/scripts['"], ['"]lua/)
    expect(source).toContain('DEDUCT_STOCK_LUA')
  })
})
