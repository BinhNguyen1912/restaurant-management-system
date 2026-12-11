import { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import request from 'supertest'
import { AppModule } from '../src/app.module'
import { PrismaService } from '../src/shared/service/prisma.service'

/**
 * Đặt bàn công khai từ website (POST /public/reservation).
 *
 * Ba thứ test này khoá lại, mỗi thứ ứng với một cách hỏng thật:
 *  1. **Không cần đăng nhập** — đây là cả mục đích của route. Nếu ai đó thêm `@Auth` hoặc bỏ
 *     `@IsPublic` thì khách bị đá về trang login, im lặng, và chỉ lộ ra khi có người thật bấm.
 *  2. **Server tự chọn bàn** — khách không gửi `tableNodeId`. Test khẳng định response không lộ id
 *     bàn, và lượt được gắn vào một bàn đủ chỗ.
 *  3. **Chống trùng khung giờ vẫn có hiệu lực** — đường công khai dùng chung `lockTableNode` +
 *     `assertReservationSlotFree` với luồng nhân viên; nếu ai đó viết lại logic riêng ở đây thì test
 *     này đỏ. Không thể đặt hai lượt cùng bàn cùng giờ.
 *
 * Dọn dẹp dùng bàn + lượt do chính test tạo, không xoá dữ liệu có sẵn.
 */
describe('Đặt bàn công khai (e2e)', () => {
  let app: INestApplication
  let prisma: PrismaService
  const createdTableIds: number[] = []
  const createdReservationIds: number[] = []
  let branchId: number

  const api = () => request(app.getHttpServer())

  /**
   * Ngày của cả file, tính MỘT lần: nếu tính theo đồng hồ ở mỗi lời gọi thì một ca chạy qua nửa đêm
   * sẽ đặt hai lượt lệch nhau một ngày và test đỏ vì lý do không liên quan.
   */
  const testDay = new Date()
  testDay.setDate(testDay.getDate() + 7)
  testDay.setHours(0, 0, 0, 0)

  const at = (hour: number, minute = 0) => {
    const day = new Date(testDay)
    day.setHours(hour, minute, 0, 0)
    return day.toISOString()
  }
  const isoDate = () => {
    const y = testDay.getFullYear()
    const m = String(testDay.getMonth() + 1).padStart(2, '0')
    const d = String(testDay.getDate()).padStart(2, '0')
    return `${y}-${m}-${d}`
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile()
    app = moduleRef.createNestApplication()
    await app.init()
    prisma = app.get(PrismaService)

    const area = await prisma.area.findFirstOrThrow({ where: { deletedAt: null }, orderBy: { id: 'asc' } })
    branchId = area.branchId
  })

  afterAll(async () => {
    try {
      if (createdReservationIds.length) {
        await prisma.reservation.deleteMany({ where: { id: { in: createdReservationIds } } })
      }
      if (createdTableIds.length) {
        await prisma.tableNode.deleteMany({ where: { id: { in: createdTableIds } } })
      }
    } finally {
      // Đóng app dù dọn dẹp lỗi: không đóng thì jest treo vì handle còn mở, và lỗi thật bị che.
      await app.close()
    }
  })

  const makeTable = async (seats: number) => {
    const area = await prisma.area.findFirstOrThrow({ where: { deletedAt: null }, orderBy: { id: 'asc' } })
    const table = await prisma.tableNode.create({
      data: {
        name: `e2e công khai ${Date.now()}-${Math.round(Math.random() * 1000)}`,
        seats,
        type: 'TABLE',
        status: 'AVAILABLE',
        positionX: 0,
        positionY: 0,
        width: 60,
        height: 60,
        imageUrl: '',
        areaId: area.id,
        branchId: area.branchId,
        token: `e2epub${Date.now()}${Math.round(Math.random() * 1000)}`,
      },
    })
    createdTableIds.push(table.id)
    return table
  }

  const book = (body: Record<string, unknown>) => api().post('/public/reservation').send(body)

  it('tạo được lượt đặt bàn mà KHÔNG cần đăng nhập', async () => {
    const table = await makeTable(4)
    const response = await book({
      branchId,
      customerName: 'Khách Vãng Lai',
      customerPhone: '0901234567',
      guestCount: 2,
      reservationTime: at(19),
      note: 'Bàn gần cửa sổ',
    })

    expect(response.status).toBe(201)
    expect(response.body.customerName).toBe('Khách Vãng Lai')
    expect(response.body.status).toBe('PENDING')
    // Không lộ sơ đồ bàn: khách không chọn bàn nên response không được nói bàn nào.
    expect(response.body).not.toHaveProperty('tableNodeId')
    expect(response.body).not.toHaveProperty('userId')
    createdReservationIds.push(response.body.id)

    const stored = await prisma.reservation.findUniqueOrThrow({ where: { id: response.body.id } })
    expect(stored.userId).toBeNull()
    expect(stored.hasPreOrder).toBe(false)
    expect(stored.branchId).toBe(branchId)
    // Bàn được chọn phải đủ chỗ cho số khách.
    const seated = await prisma.tableNode.findUniqueOrThrow({ where: { id: stored.tableNodeId } })
    expect(seated.seats).toBeGreaterThanOrEqual(2)
    // Bàn được chọn phải nằm trong danh sách test tạo hoặc có sẵn — chỉ cần đúng chi nhánh.
    expect(seated.branchId).toBe(branchId)
    expect(table.branchId).toBe(branchId)
  })

  it('không đặt được hai lượt cùng bàn cùng khung giờ', async () => {
    /*
     * Cô lập điều kiện: đặt hết các bàn còn trống của chi nhánh về trạng thái không dùng được
     * (HIDE), để chi nhánh chỉ còn đúng MỘT bàn mở. Nếu không cô lập, DB dev có sẵn nhiều bàn trống
     * nên lượt thứ hai vẫn tìm được bàn khác — test sẽ xanh/đỏ tuỳ dữ liệu, không tuỳ code.
     *
     * Khôi phục trạng thái cũ trong `finally`.
     */
    const others = await prisma.tableNode.findMany({
      where: { branchId, deletedAt: null, status: { notIn: ['HIDE', 'OUT_OF_SERVICE'] } },
      select: { id: true, status: true },
    })
    const onlyTable = await makeTable(4)
    const restore = others.filter((table) => table.id !== onlyTable.id)
    try {
      if (restore.length) {
        await prisma.tableNode.updateMany({
          where: { id: { in: restore.map((table) => table.id) } },
          data: { status: 'HIDE' },
        })
      }

      const first = await book({
        branchId,
        customerName: 'Khách Một',
        customerPhone: '0901111111',
        guestCount: 4,
        reservationTime: at(12),
      })
      expect(first.status).toBe(201)
      createdReservationIds.push(first.body.id)

      const second = await book({
        branchId,
        customerName: 'Khách Hai',
        customerPhone: '0902222222',
        guestCount: 4,
        // Chồng lấn (khung giờ chiếm 120 phút), không phải hai lượt kế tiếp.
        reservationTime: at(13),
      })
      // 409 chứ không phải 400: dữ liệu hợp lệ, chỉ là khung giờ đã kín → FE mời chọn giờ khác.
      expect(second.status).toBe(409)
      expect(second.body.message).toBe('Error.NoTableAvailableAtTime')
    } finally {
      // Trả bàn về trạng thái cũ, nếu không các suite sau mất bàn để dùng.
      for (const table of restore) {
        await prisma.tableNode.update({ where: { id: table.id }, data: { status: table.status } })
      }
    }
  })

  it('từ chối số điện thoại không chuẩn hoá được', async () => {
    const response = await book({
      branchId,
      customerName: 'Khách SĐT Xấu',
      customerPhone: 'abc',
      guestCount: 2,
      reservationTime: at(20),
    })
    // 422 khi app chạy `CustomZodValidationPipe` (main.ts); e2e dựng app bằng
    // `createNestApplication()` nên chỉ có pipe mặc định của nestjs-zod và trả 400. Cùng quy ước
    // với các suite khác trong repo — xem `test/finance.e2e-spec.ts`.
    expect([400, 422]).toContain(response.status)
    expect(JSON.stringify(response.body)).toContain('customerPhone')
  })

  it('từ chối thời điểm trong quá khứ', async () => {
    const past = new Date()
    past.setDate(past.getDate() - 1)
    const response = await book({
      branchId,
      customerName: 'Khách Quá Khứ',
      customerPhone: '0903333333',
      guestCount: 2,
      reservationTime: past.toISOString(),
    })
    expect([400, 422]).toContain(response.status)
    expect(JSON.stringify(response.body)).toContain('reservationTime')
  })

  it('từ chối chi nhánh không tồn tại', async () => {
    const response = await book({
      branchId: 999_999,
      customerName: 'Khách Chi Nhánh Lạ',
      customerPhone: '0904444444',
      guestCount: 2,
      reservationTime: at(18),
    })
    expect(response.status).toBe(404)
  })

  it('trả khung giờ còn bàn, không lộ id bàn', async () => {
    const response = await api()
      .get('/public/reservation/availability')
      .query({ branchId, date: isoDate(), guestCount: 2 })

    expect(response.status).toBe(200)
    expect(Array.isArray(response.body.data)).toBe(true)
    for (const slot of response.body.data) {
      expect(typeof slot.start).toBe('string')
      expect(typeof slot.remaining).toBe('number')
      expect(slot.remaining).toBeGreaterThan(0)
      // Không được lộ id/toạ độ bàn.
      expect(slot).not.toHaveProperty('tableNodeId')
      expect(slot).not.toHaveProperty('tables')
    }
  })

  it('chỉ mời khung giờ trong giờ mở cửa, và không vắt qua nửa đêm', async () => {
    // Lỗi thật đã xảy ra: đường tra khung giờ sinh 24 giờ/ngày nên trang đặt bàn mời 01:00, 03:00,
    // 05:00; sửa lần đầu vẫn để lọt khung 22:00–24:00 vì `getHours()` của 00:00 là 0 chứ không phải
    // 24. Test khoá cả hai mặt: khung nằm trong giờ phục vụ, và khung cuối kết thúc trước giờ đóng.
    const response = await api()
      .get('/public/reservation/availability')
      .query({ branchId, date: isoDate(), guestCount: 2 })

    expect(response.status).toBe(200)
    for (const slot of response.body.data as { start: string }[]) {
      const start = new Date(slot.start)
      const end = new Date(start.getTime() + 120 * 60_000)
      expect(start.getHours()).toBeGreaterThanOrEqual(7)
      // Kết thúc muộn nhất 23:00 cùng ngày — không có khung nào chạy sang hôm sau.
      expect(end.getDate()).toBe(start.getDate())
      expect(end.getTime()).toBeLessThanOrEqual(
        new Date(start.getFullYear(), start.getMonth(), start.getDate(), 23, 0, 0, 0).getTime(),
      )
    }
  })

  it('trả đúng ngày khách chọn, không lệch sang hôm sau', async () => {
    // `new Date(`${date}T00:00:00.000Z`)` là nửa đêm UTC = 07:00 giờ VN, nên "ngày 12" từng trả cả
    // khung rạng sáng ngày 13.
    const response = await api()
      .get('/public/reservation/availability')
      .query({ branchId, date: isoDate(), guestCount: 2 })

    expect(response.status).toBe(200)
    for (const slot of response.body.data as { start: string }[]) {
      const start = new Date(slot.start)
      expect(start.getFullYear()).toBe(testDay.getFullYear())
      expect(start.getMonth()).toBe(testDay.getMonth())
      expect(start.getDate()).toBe(testDay.getDate())
    }
  })
})
