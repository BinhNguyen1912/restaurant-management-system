import { ArgumentsHost, Catch, HttpException, Logger } from '@nestjs/common'
import { BaseExceptionFilter } from '@nestjs/core'

type ErrorRequest = {
  method?: string
  originalUrl?: string
  url?: string
  route?: { path?: string }
  role?: { id?: number; name?: string }
  user?: { userId?: number; roleName?: string; roleId?: number }
}

@Catch(HttpException)
export class HttpExceptionFilter extends BaseExceptionFilter {
  private readonly logger = new Logger(HttpExceptionFilter.name)

  catch(exception: HttpException, host: ArgumentsHost) {
    const request = host.switchToHttp().getRequest<ErrorRequest>()
    const status = exception.getStatus()
    const response: unknown = exception.getResponse()
    const message: unknown =
      typeof response === 'string'
        ? response
        : response !== null && typeof response === 'object' && 'message' in response
          ? response.message
          : undefined
    // Only log known error keys, not arbitrary validation messages or exception payloads.
    const code = typeof message === 'string' && /^Error\.[A-Za-z0-9_.]+$/.test(message) ? message : exception.name
    const line = JSON.stringify({
      event: 'http_error',
      method: request.method,
      // Query strings can contain OAuth tokens, payment signatures and personal data.
      path: (request.originalUrl ?? request.url ?? '').split(/[?#]/, 1)[0],
      route: request.route?.path,
      status,
      code,
      role: request.role?.name ?? request.user?.roleName,
      roleId: request.role?.id ?? request.user?.roleId,
      userId: request.user?.userId,
    })
    if (status >= 500) {
      this.logger.error(line)
    } else {
      this.logger.warn(line)
    }
    // Keep Nest's existing response body and status unchanged.
    super.catch(exception, host)
  }
}
