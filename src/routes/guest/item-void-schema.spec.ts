import { guestOrderItemSchema } from '@/routes/guest/guest.model'
import { OrderItemSchema } from '@/routes/orders/orders.model'

/**
 * Dòng món đã huỷ vẫn nằm trong đơn (để đối soát), nên schema TRẢ VỀ phải mang cờ `voidedAt`.
 *
 * `ZodSerializerDto` lọc bỏ mọi khoá không khai báo trong schema, và đây là loại lỗi không có
 * triệu chứng ở BE: API vẫn 200, đơn vẫn đúng tiền, chỉ có FE và màn hình của khách cộng tiền
 * món đã huỷ vì không biết dòng nào bị huỷ.
 */
const row = {
  id: 1,
  createdAt: new Date('2026-11-28T10:00:00.000Z'),
  productName: 'Phở bò',
  skuValue: 'Lớn',
  skuId: 1,
  orderId: 1,
  image: '',
  productId: 1,
  productTranslations: [],
  quantity: 2,
  skuPrice: 20000,
  voidedAt: new Date('2026-11-28T10:05:00.000Z'),
  voidedById: 5,
  voidReason: 'khách đổi ý',
}

describe('schema dòng món giữ cờ huỷ món', () => {
  it('đơn của khách (guestOrderItemSchema) giữ voidedAt + lý do', () => {
    const parsed = guestOrderItemSchema.parse(row)
    expect(parsed.voidedAt).toBeInstanceOf(Date)
    expect(parsed.voidReason).toBe('khách đổi ý')
  })

  it('danh sách đơn của quản lý (OrderItemSchema) giữ voidedAt + người huỷ', () => {
    const parsed = OrderItemSchema.parse({ ...row, createdAt: row.createdAt.toISOString() })
    expect(parsed.voidedAt).toBeInstanceOf(Date)
    expect(parsed.voidedById).toBe(5)
    expect(parsed.voidReason).toBe('khách đổi ý')
  })

  it('dòng chưa huỷ vẫn qua được (voidedAt null)', () => {
    const parsed = guestOrderItemSchema.parse({ ...row, voidedAt: null, voidReason: null })
    expect(parsed.voidedAt).toBeNull()
  })
})
