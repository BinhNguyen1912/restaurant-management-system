import {
  ArgumentsHost,
  BadRequestException,
  ForbiddenException,
  HttpException,
  InternalServerErrorException,
  Logger,
} from '@nestjs/common'
import { BaseExceptionFilter } from '@nestjs/core'
import { HttpExceptionFilter } from './http-exception.filter'

describe('HTTP exception request logs', () => {
  afterEach(() => jest.restoreAllMocks())

  it('logs method, path, matched route, status and role for a permission denial without leaking credentials', () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
    const delegate = jest.spyOn(BaseExceptionFilter.prototype, 'catch').mockImplementation(() => undefined)
    const request = {
      method: 'GET',
      originalUrl: '/cash-shifts/current?token=secret-query',
      route: { path: '/cash-shifts/current' },
      role: { id: 2, name: 'STAFF' },
      headers: { authorization: 'Bearer secret-token', cookie: 'secret-cookie' },
      body: { password: 'secret-password' },
    }
    const host = { switchToHttp: () => ({ getRequest: () => request }) } as unknown as ArgumentsHost
    const exception = new ForbiddenException('Error.PermissionDenied')

    new HttpExceptionFilter().catch(exception, host)

    expect(warn).toHaveBeenCalledTimes(1)
    const line = warn.mock.calls[0][0] as string
    expect(JSON.parse(line)).toMatchObject({
      event: 'http_error',
      method: 'GET',
      path: '/cash-shifts/current',
      route: '/cash-shifts/current',
      status: 403,
      code: 'Error.PermissionDenied',
      role: 'STAFF',
      roleId: 2,
    })
    expect(line).not.toContain('secret-')
    expect(delegate).toHaveBeenCalledWith(exception, host)
  })

  it('logs server errors at error level without exposing raw exception details', () => {
    const error = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined)
    jest.spyOn(BaseExceptionFilter.prototype, 'catch').mockImplementation(() => undefined)
    const request = {
      method: 'POST',
      url: '/orders?password=secret-query',
      user: { userId: 7, roleId: 2, roleName: 'STAFF' },
    }
    const host = { switchToHttp: () => ({ getRequest: () => request }) } as unknown as ArgumentsHost

    new HttpExceptionFilter().catch(new InternalServerErrorException('database password=secret-db'), host)

    expect(error).toHaveBeenCalledTimes(1)
    const line = error.mock.calls[0][0] as string
    expect(JSON.parse(line)).toMatchObject({
      method: 'POST',
      path: '/orders',
      status: 500,
      code: 'InternalServerErrorException',
      userId: 7,
      role: 'STAFF',
    })
    expect(line).not.toContain('secret-')
  })

  it.each([null, undefined])('preserves delegation for a nullish exception response (%s)', (response) => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
    const delegate = jest.spyOn(BaseExceptionFilter.prototype, 'catch').mockImplementation(() => undefined)
    const host = {
      switchToHttp: () => ({ getRequest: () => ({ method: 'GET', url: '/test' }) }),
    } as unknown as ArgumentsHost
    const exception = new HttpException(response as unknown as string, 400)

    expect(() => new HttpExceptionFilter().catch(exception, host)).not.toThrow()
    expect(warn).toHaveBeenCalledTimes(1)
    expect(delegate).toHaveBeenCalledWith(exception, host)
  })

  it('handles validation arrays and requests without identity or a matched route', () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
    jest.spyOn(BaseExceptionFilter.prototype, 'catch').mockImplementation(() => undefined)
    const host = {
      switchToHttp: () => ({ getRequest: () => ({ method: 'POST', url: '/auth/login?email=private' }) }),
    } as unknown as ArgumentsHost

    new HttpExceptionFilter().catch(new BadRequestException(['private validation input']), host)

    expect(warn).toHaveBeenCalledTimes(1)
    const line = warn.mock.calls[0][0] as string
    expect(JSON.parse(line)).toEqual({
      event: 'http_error',
      method: 'POST',
      path: '/auth/login',
      status: 400,
      code: 'BadRequestException',
    })
    expect(line).not.toContain('private')
  })
})
