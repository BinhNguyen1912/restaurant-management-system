import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common'
import { PrismaClient } from '@prisma/client'
import envConfig from '../config'

import 'dotenv/config'
@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  constructor() {
    super()
  }
  async onModuleInit() {
    await this.$connect()
  }
  /**
   * Trả connection về Postgres khi app đóng.
   *
   * Thiếu hàm này thì `app.close()` chỉ đóng HTTP server, còn pool của Prisma (mặc định
   * `số_core * 2 + 1` connection) nằm lại tới khi tiến trình chết. Với test e2e chạy tuần tự
   * (`--runInBand`, cách CI chạy): mỗi suite mở một app, 19 suite × 17 connection vượt
   * `max_connections` = 100 và cả lượt chạy chết với "too many clients already" — lỗi không nói gì
   * về code đang sai ở đâu. Production cũng cần: khởi động lại app là connection cũ phải được trả.
   */
  async onModuleDestroy() {
    await this.$disconnect()
  }
}
