// src/shared/redis.service.ts
import envConfig from '@/shared/config'
import { Injectable, Logger, OnModuleInit, OnModuleDestroy, BadRequestException } from '@nestjs/common'
import Redis from 'ioredis'
import { DEDUCT_STOCK_LUA, REVERT_STOCK_LUA } from '@/shared/constants/lua-scripts'

@Injectable()
export class RedisService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RedisService.name)
  private redisClient: Redis
  public luaScripts = new Map<string, string>()
  /** Đã log lần mất kết nối hiện tại chưa — ioredis bắn 'error' mỗi lần thử lại, log hết là ngập. */
  private loggedDisconnect = false

  /**
   * Redis rớt một nhịp KHÔNG được làm chết API.
   *
   * Cấu hình mặc định (`maxRetriesPerRequest: 20`) reject mọi lệnh đang chờ bằng
   * `MaxRetriesPerRequestError` ngay khi hết 20 lần thử. Không ai bắt ⇒ unhandled rejection ⇒ Node 22
   * giết cả tiến trình — đúng lỗi đã gặp: API sập khi cổng Redis mất kết nối, in ra stack trần.
   *
   * - `maxRetriesPerRequest: null`: lệnh nằm trong hàng đợi chờ reconnect (retryStrategy không bỏ
   *   cuộc) thay vì bị ném lỗi.
   * - `commandTimeout`: nhưng không chờ vô hạn — 10s thì lệnh lỗi về đúng caller (request trả 5xx),
   *   để một Redis treo cứng không giữ request của thu ngân mãi mãi.
   * - `error` listener: ioredis phát 'error' ở mỗi lần thử lại; EventEmitter không có listener thì
   *   ném lỗi ra ngoài và cũng giết tiến trình.
   */
  constructor() {
    this.redisClient = new Redis(envConfig.REDIS_URL, {
      maxRetriesPerRequest: null,
      commandTimeout: 10_000,
      retryStrategy: (times) => Math.min(times * 200, 2_000),
      connectionName: 'res-mana-api',
    })
    this.redisClient.on('error', (error) => {
      if (this.loggedDisconnect) return
      this.loggedDisconnect = true
      this.logger.error(`Mất kết nối Redis (${this.maskedUrl()}): ${error.message} — đang tự thử lại`)
    })
    this.redisClient.on('ready', () => {
      if (this.loggedDisconnect) this.logger.log('Đã kết nối lại Redis')
      this.loggedDisconnect = false
    })
  }

  /** URL Redis không kèm mật khẩu — log kết nối không được làm lộ `REDIS_URL`. */
  private maskedUrl(): string {
    return envConfig.REDIS_URL.replace(/:\/\/([^@/]*)@/, '://***@')
  }

  /**
   * Nạp script Lua vào bộ nhớ.
   *
   * Script đến từ `lua-scripts.ts` (nhúng trong bundle), KHÔNG đọc đĩa nữa.
   *
   * Lịch sử: bản đầu đọc `src/scripts/lua` → image production chỉ có `dist/` nên chết. Bản hai dựa
   * vào `nest-cli.json` copy asset `*.lua` vào `dist`; cái đó phụ thuộc bản build + Docker layer cache
   * và **đã fail thật trên production ngày 07/12**: container thiếu `/app/dist/scripts/lua`, API chết
   * ngay lúc khởi động với `Error: Không tìm thấy thư mục script Lua`. Không có type check hay test
   * nào phủ được một file rời như vậy, nên lỗi chỉ lộ ra sau khi deploy.
   *
   * Nhúng vào TS thì script đi cùng `main.js`: không file rời, không đường dẫn, không cache.
   */
  async onModuleInit() {
    this.luaScripts.set('deduct-stock', DEDUCT_STOCK_LUA)
    this.luaScripts.set('revert-stock', REVERT_STOCK_LUA)
  }

  onModuleDestroy() {
    // Đang mất kết nối lúc tắt máy thì `quit()` reject — không còn gì để dọn, chỉ cần đóng socket.
    this.redisClient.quit().catch(() => this.redisClient.disconnect())
  }

  async runLuaScript<T>(scriptContent: string, data: any): Promise<T> {
    const dataJson = JSON.stringify(data)
    const resultJson: any = await this.redisClient.eval(scriptContent, 0, dataJson)
    if (resultJson && resultJson.errors && resultJson.errors.length > 0) {
      throw new BadRequestException(resultJson.errors)
    }
    return JSON.parse(resultJson as string)
  }

  async setJson<T>(key: string, value: T): Promise<void> {
    const payload = JSON.stringify(value)
    await this.redisClient.set(key, payload)
  }

  async getJson<T>(key: string): Promise<T | null> {
    const result = await this.redisClient.get(key)
    return result ? JSON.parse(result) : null
  }

  async setHash(key: string, fields: Record<string, any>): Promise<void> {
    const flat: Array<string> = []
    for (const [k, v] of Object.entries(fields)) {
      flat.push(k, String(v))
    }
    if (flat.length > 0) {
      await this.redisClient.hset(key, ...flat)
    }
  }

  async getHash<T>(key: string): Promise<Record<string, T> | null> {
    const result = await this.redisClient.hgetall(key)
    if (Object.keys(result).length === 0) {
      return null
    }
    return result as Record<string, T>
  }

  async setString<T extends string | number>(key: string, value: T): Promise<void> {
    await this.redisClient.set(key, String(value))
  }

  /** PING thật tới Redis (healthcheck) — không dùng cache-manager vì nó có fallback trong RAM */
  async ping(): Promise<string> {
    return this.redisClient.ping()
  }

  async del(key: string): Promise<void> {
    await this.redisClient.del(key)
  }
}
