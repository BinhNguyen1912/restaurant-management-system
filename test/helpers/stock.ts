import { INestApplication } from '@nestjs/common'
import { PrismaService } from '../../src/shared/service/prisma.service'
import { RedisService } from '../../src/shared/service/redis.service'

/**
 * Dọn đường cho suite có TẠO ĐƠN: nạp tồn kho lớn và mở mọi SKU.
 *
 * Vì sao cần: việc trừ kho khi bán đọc **Redis**, không đọc Postgres. Một suite chạy trước có thể
 * đã ăn hết tồn hoặc đánh SKU thành `OUT_OF_STOCK`, và trên CI (Redis trắng, mỗi lần một DB mới)
 * điều đó xảy ra thường xuyên hơn trên máy dev — nơi các lần chạy trước đã để lại tồn dư. Hệ quả
 * bên ngoài rất dễ đọc sai: mọi request tạo đơn trả 400 "Không thể tạo đơn hàng do thiếu nguyên
 * liệu", trông như lỗi code của tính năng đang test.
 *
 * Cách dùng: gọi trong `beforeAll` sau khi có `app`, và `await restore()` trong `afterAll` để trả
 * Redis về đúng trạng thái trước khi suite chạy (không để suite này làm bẩn suite sau).
 */
export async function topUpStockForOrders(app: INestApplication) {
  const prisma = app.get(PrismaService)
  const redis = app.get(RedisService)

  const hashBackup = new Map<string, Record<string, string>>()
  const skuStatusBackup = new Map<number, string>()

  const ingredients = await prisma.ingredient.findMany({
    where: { deletedAt: null },
    select: { id: true, stock: true, unitId: true, name: true, minStock: true },
  })
  for (const ingredient of ingredients) {
    const key = `ingredient:${ingredient.id}`
    const hash = ((await redis.getHash<string>(key)) ?? {}) as Record<string, string>
    // {} = hash mới do lần nạp này tạo -> lúc trả lại thì xoá hẳn, không để rác
    if (!hashBackup.has(key)) hashBackup.set(key, hash)
    await redis.setHash(key, {
      stock: 1_000_000,
      minStock: Number(hash.minStock ?? ingredient.minStock ?? 0),
      unitId: hash.unitId ?? ingredient.unitId,
      name: hash.name ?? ingredient.name,
    })
  }

  const skus = await prisma.sKU.findMany({ where: { deletedAt: null }, select: { id: true, status: true } })
  for (const sku of skus) {
    skuStatusBackup.set(sku.id, sku.status)
    if (sku.status !== 'AVAILABLE') {
      await prisma.sKU.update({ where: { id: sku.id }, data: { status: 'AVAILABLE' } })
    }
  }

  const restore = async () => {
    for (const [key, hash] of hashBackup) {
      if (Object.keys(hash).length === 0) await redis.del(key)
      else await redis.setHash(key, hash)
    }
    for (const [id, status] of skuStatusBackup) {
      await prisma.sKU.update({ where: { id }, data: { status: status as never } })
    }
  }

  return { restore }
}
