import { CreateProductBodySchema, UpdateProductBodySchema } from './product.model'

/**
 * `virtualPrice` là giá GẠCH NGANG; màn khách so `virtualPrice > basePrice` để quyết định vẽ nhãn
 * "đang giảm giá". Vì vậy nó phải là một mức giá có thật và không thấp hơn giá đang bán.
 *
 * Lỗi thật đã xảy ra: `catalog.seed.ts` ghi Chè ba màu / Cà phê sữa đá với `basePrice: 25000` và
 * `virtualPrice: 30000`, trong khi mọi SKU của hai món đó chỉ có 25.000 (và 32.000 cho size M). Trang
 * món quảng cáo "giảm 5.000đ" cho một giá quán chưa bao giờ bán. Test này khoá lại đúng lớp lỗi đó.
 */
const base = {
  name: 'Trà sữa',
  description: 'Trà sữa trân châu',
  basePrice: 30000,
  virtualPrice: 30000,
  variants: [],
  // Không có biến thể => service tự tạo 1 SKU từ name + basePrice.
  skus: [],
  images: [],
  categories: [1],
  publishedAt: null,
}

const withVariants = {
  ...base,
  name: 'Cà phê sữa đá',
  basePrice: 25000,
  virtualPrice: 25000,
  variants: [
    {
      value: 'Size',
      valueOption: [
        { value: 'S', price: 25000, image: '' },
        { value: 'M', price: 32000, image: '' },
      ],
    },
  ],
  // `GenerateSKU` sinh `value` từ chính valueOption, không ghép tên món.
  skus: [
    { value: 'S', price: 25000, image: '' },
    { value: 'M', price: 32000, image: '' },
  ],
}

describe('virtualPrice — giá gạch ngang phải là giá có thật', () => {
  it('nhận virtualPrice bằng basePrice (không có giá gạch ngang)', () => {
    expect(CreateProductBodySchema.safeParse({ ...base, virtualPrice: 30000 }).success).toBe(true)
  })

  it('nhận virtualPrice lớn hơn basePrice trong giới hạn giá SKU cao nhất', () => {
    // Không có biến thể: giá bán thật là basePrice, nên 45.000 là mức gạch ngang hợp lệ.
    const result = CreateProductBodySchema.safeParse({ ...base, basePrice: 30000, virtualPrice: 45000 })
    expect(result.success).toBe(true)
  })

  it('từ chối virtualPrice = 0 (schema gốc đã bắt positive)', () => {
    // `ProductSchema.virtualPrice` là `positive()`, và "không có giá gạch ngang" được biểu diễn bằng
    // `virtualPrice === basePrice`. Test này ghim để hai lớp validate không mâu thuẫn nhau.
    expect(CreateProductBodySchema.safeParse({ ...base, virtualPrice: 0 }).success).toBe(false)
  })

  it('từ chối virtualPrice thấp hơn basePrice', () => {
    const result = CreateProductBodySchema.safeParse({ ...base, basePrice: 45000, virtualPrice: 30000 })
    expect(result.success).toBe(false)
    if (!result.success) {
      expect(result.error.issues.some((issue) => issue.path.includes('virtualPrice'))).toBe(true)
    }
  })

  it('từ chối virtualPrice âm', () => {
    const result = CreateProductBodySchema.safeParse({ ...base, virtualPrice: -1 })
    expect(result.success).toBe(false)
  })

  it('từ chối virtualPrice thấp hơn SKU rẻ nhất khi có biến thể', () => {
    // basePrice 25.000 nhưng SKU rẻ nhất 25.000; đặt gạch ngang 20.000 là vô lý.
    const result = CreateProductBodySchema.safeParse({ ...withVariants, virtualPrice: 20000 })
    expect(result.success).toBe(false)
    if (!result.success) {
      expect(result.error.issues.some((issue) => issue.path.includes('virtualPrice'))).toBe(true)
    }
  })

  it('nhận mức gạch ngang hợp lệ khi có biến thể', () => {
    const result = CreateProductBodySchema.safeParse({ ...withVariants, virtualPrice: 32000 })
    expect(result.success).toBe(true)
  })
  it('UpdateProductBodySchema cũng chặn cùng quy tắc', () => {
    const result = UpdateProductBodySchema.safeParse({
      ...base,
      variants: [],
      skus: [],
      basePrice: 45000,
      virtualPrice: 30000,
      categories: [1],
    })
    expect(result.success).toBe(false)
  })
})
