import { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import request from 'supertest'
import { AppModule } from '../src/app.module'

/**
 * Đăng ký guard toàn cục có thật sự chạy không.
 *
 * Kiểm tra pipeline HTTP của `AppModule`, không chỉ gọi riêng `AuthenticationGuard`.
 * Nếu guard bị bỏ khỏi danh sách provider toàn cục, route cần đăng nhập không được mở ra.
 * Trong NestJS 10, hằng `APP_GUARD` có giá trị chuỗi 'APP_GUARD'; cả hai cách viết token đều
 * hợp lệ. Test này bảo vệ việc nối guard, không khẳng định token chuỗi là sai.
 *
 * Điều phải chứng minh — qua HTTP thật, không đụng nội bộ:
 *  - route công khai (`@IsPublic()`) trả lời được khi KHÔNG có `Authorization`;
 *  - route cần đăng nhập trả 401 `Error.MissingAccessToken` khi KHÔNG có `Authorization`.
 *
 * Hai vế phải cùng đúng: chỉ một vế thì hoặc là guard chết (vế 2 sai), hoặc là guard chặn nhầm
 * cả route công khai (vế 1 sai).
 */
describe('Nối guard toàn cục (e2e)', () => {
  let app: INestApplication

  const api = () => request(app.getHttpServer())

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile()
    app = moduleRef.createNestApplication()
    await app.init()
  })

  afterAll(async () => {
    await app?.close()
  })

  it('route công khai trả lời được khi không có access token', async () => {
    // 400/422 = đã vào tới validation của handler, tức là guard đã cho qua.
    // 401 = guard toàn cục đang chặn nhầm route public.
    const res = await api().post('/guest/login').send({})

    expect(res.status).not.toBe(401)
    expect([400, 422]).toContain(res.status)
  })

  it('route cần đăng nhập trả 401 khi không có access token', async () => {
    const res = await api().get('/stocktakes')

    expect(res.status).toBe(401)
    expect(JSON.stringify(res.body)).toContain('Error.MissingAccessToken')
  })
})
