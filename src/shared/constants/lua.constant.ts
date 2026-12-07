/**
 * TÊN script Lua dùng làm khoá trong `RedisService.luaScripts`.
 *
 * Bản thân mã Lua KHÔNG còn nằm ở file `.lua` rời — nó được nhúng trong `lua-scripts.ts`. Hai hằng
 * ở đây chỉ giữ vai trò khoá tra cứu (và giữ nguyên API cho các chỗ đang dùng).
 *
 * Ngày 07/12 image production thiếu `/app/dist/scripts/lua` nên API chết lúc khởi động; nhúng mã vào
 * bundle loại bỏ hẳn kiểu lỗi "quên copy asset".
 */
export const deduct_stock = 'deduct-stock.lua'
export const revert_stock = 'revert-stock.lua'
