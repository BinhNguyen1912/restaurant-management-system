/**
 * Script Lua của Redis, nhúng THẲNG vào bundle.
 *
 * Vì sao không đọc từ file: `nest-cli.json` khai `assets` để copy `src/scripts/lua/*.lua` vào
 * `dist`, nhưng bước copy đó phụ thuộc bản build và Docker layer cache. Deploy ngày 07/12 fail đúng
 * vì lý do này — log container:
 *
 *   Error: Không tìm thấy thư mục script Lua. Đã thử: /app/dist/scripts/lua | /app/src/scripts/lua
 *
 * Image vẫn có `dist/main.js` nhưng thiếu thư mục `lua`, nên API chết ngay lúc khởi động và mọi
 * request 502. Copy asset là bước dễ vỡ: nó không nằm trong type checking, không có test nào phủ, và
 * chỉ lộ ra trên production.
 *
 * Nhúng vào TS thì script đi cùng `main.js` — không còn file rời để quên, không còn đường dẫn để sai,
 * và `tsc`/`next build` không liên quan. Đổi script = sửa file này = có diff rõ ràng trong review.
 */

/**
 * Trừ tồn kho khi tạo đơn — TẤT CẢ HOẶC KHÔNG GÌ (ticket #17).
 *
 * Bản cũ trừ ngay trong lúc kiểm: nguyên liệu A trừ xong, nguyên liệu B thiếu → đơn bị từ chối
 * nhưng A đã mất. Script chạy 2 lượt:
 *   Lượt 1: gom nhu cầu của MỌI nguyên liệu (cùng nguyên liệu ở nhiều món thì CỘNG DỒN) và kiểm đủ.
 *   Lượt 2: chỉ khi KHÔNG có lỗi nào mới ghi tồn kho.
 * Trả `deducted` (đã trừ bao nhiêu mỗi nguyên liệu) để job đồng bộ DB hoàn tác ĐÚNG số.
 *
 * ARGV[1]: JSON `[{"skuId":1,"quantity":2}, ...]`
 */
export const DEDUCT_STOCK_LUA = `
local json = cjson.decode(ARGV[1])
local errors = {}
local lowStock = {}
local updated = {}
local deducted = {}

local needs = {}      -- ingredientId -> tổng số cần
local meta = {}       -- ingredientId -> {stock, minStock, unitId, key}
local firstSkuItem = {} -- ingredientId -> skuItem gây ra lỗi (để báo đúng món cho người dùng)

local function read_json(key)
  local data = redis.call("GET", key)
  if not data then
    return nil
  end
  return cjson.decode(data)
end

local function read_hash(key)
  local flat = redis.call("HGETALL", key)
  if next(flat) == nil then
    return nil
  end
  local hash = {}
  for i = 1, #flat, 2 do
    hash[flat[i]] = flat[i + 1]
  end
  return hash
end

-- ---------- LƯỢT 1: gom nhu cầu + kiểm tra ----------
for _, skuItem in ipairs(json) do
  local skuId = tostring(skuItem.skuId)
  local quantity = tonumber(skuItem.quantity)
  local recipe = read_json("recipe:" .. skuId)

  if not recipe then
    table.insert(errors, { skuId = skuId, message = "Recipe not found" })
  else
    for _, ing in ipairs(recipe) do
      local ingKey = "ingredient:" .. ing.ingredientId
      local ingHash = read_hash(ingKey)

      if ingHash == nil then
        table.insert(errors, { skuId = skuId, message = "Ingredient missing: " .. ing.ingredientId })
      else
        local stock = tonumber(ingHash["stock"]) or 0
        local minStock = tonumber(ingHash["minStock"]) or 0
        local unitId = ingHash["unitId"]
        local needQty = tonumber(ing.quantity) * quantity

        if unitId ~= ing.unitId then
          local factor = redis.call("GET", "unit:conv:" .. ing.unitId .. ":" .. unitId)
          if not factor then
            table.insert(errors, { skuId = skuId, message = "Conversion missing " .. ing.unitId .. "→" .. unitId })
            needQty = nil
          else
            needQty = needQty * tonumber(factor)
          end
        end

        if needQty ~= nil then
          local id = tostring(ing.ingredientId)
          needs[id] = (needs[id] or 0) + needQty
          meta[id] = { stock = stock, minStock = minStock, unitId = unitId, key = ingKey }
          if firstSkuItem[id] == nil then
            firstSkuItem[id] = skuItem
          end
        end
      end
    end
  end
end

-- kiểm đủ/không đủ trên TỔNG nhu cầu (không phải từng món riêng lẻ)
if #errors == 0 then
  for id, need in pairs(needs) do
    if meta[id].stock < need then
      table.insert(errors, {
        skuId = tostring(firstSkuItem[id].skuId),
        message = "Not enough stock for ingredient " .. id,
        NotEnough = 'true',
        skuItem = firstSkuItem[id],
      })
    end
  end
end

-- có bất kỳ lỗi nào -> KHÔNG ghi gì cả
if #errors > 0 then
  return cjson.encode({ errors = errors, updated = {}, lowStock = {}, deducted = {} })
end

-- ---------- LƯỢT 2: ghi tồn kho ----------
for id, need in pairs(needs) do
  local info = meta[id]
  local newStock = info.stock - need
  redis.call("HSET", info.key, "stock", newStock)

  table.insert(updated, { ingredientId = tonumber(id), newStock = newStock })
  table.insert(deducted, { ingredientId = tonumber(id), quantity = need })

  if newStock < info.minStock then
    redis.call("PUBLISH", "stock:low", id)
    table.insert(lowStock, { ingredientId = tonumber(id), newStock = newStock, minStock = info.minStock })
  end
end

return cjson.encode({ errors = {}, updated = updated, lowStock = lowStock, deducted = deducted })
`

/**
 * Hoàn tác tồn kho khi job đồng bộ DB thất bại (ticket #17).
 *
 * Hợp đồng: ARGV[1] = JSON `[{"ingredientId":1,"quantity":5}, ...]` — CỘNG LẠI đúng số đã trừ.
 * Bản cũ tính `previousStock = newStock + (newStock - currentStock)`; sai công thức nên hoàn tác
 * càng nhiều lần tồn kho càng lệch.
 */
export const REVERT_STOCK_LUA = `
local json = cjson.decode(ARGV[1])
local updated = {}

for _, item in ipairs(json) do
  local ingKey = "ingredient:" .. item.ingredientId
  local currentStock = tonumber(redis.call("HGET", ingKey, "stock")) or 0
  local quantity = tonumber(item.quantity) or 0
  local restored = currentStock + quantity
  redis.call("HSET", ingKey, "stock", restored)
  table.insert(updated, { ingredientId = item.ingredientId, restoredTo = restored })
end

return cjson.encode({ success = true, updated = updated })
`
