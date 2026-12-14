import { describe, expect, it, vi } from 'vitest'

import { BadRequestException, HttpException, NotFoundException } from '@nestjs/common'
import pino from 'pino'

import { requestContext } from '../logging/request-context'
import { ApiError, createErrorResponse, ErrorFilter, errorResponse, ifNotFound, isNotFound } from './errors'

describe('errorResponse', () => {
  it('shows an ApiError as it is, with its headers', () => {
    expect(errorResponse(new ApiError('TOO_MANY_REQUESTS', 'Slow down', { 'retry-after': '5' }))).toEqual({
      body: { statusCode: 429, code: 'TOO_MANY_REQUESTS', message: 'Slow down' },
      headers: { 'retry-after': '5' }
    })
  })

  it.each([
    [new NotFoundException(), 404, 'NOT_FOUND', 'Not Found'],
    [new BadRequestException(['a must be a string', 'b must be a number']), 400, 'BAD_REQUEST', ['a must be a string', 'b must be a number']],
    [new HttpException('I am a teapot', 418), 418, 'BAD_REQUEST', 'I am a teapot']
  ])('shows a client error of Nest: %s', (error, statusCode, code, message) => {
    expect(errorResponse(error).body).toEqual({ statusCode, code, message })
  })

  it.each([
    [413, 'FST_ERR_CTP_BODY_TOO_LARGE', 'PAYLOAD_TOO_LARGE'],
    [415, 'FST_ERR_CTP_INVALID_MEDIA_TYPE', 'UNSUPPORTED_MEDIA_TYPE'],
    [400, 'FST_ERR_CTP_INVALID_JSON_BODY', 'BAD_REQUEST'],
    [422, 'FST_ERR_OTHER', 'BAD_REQUEST']
  ])("shows Fastify's %s (%s) as %s", (statusCode, fastifyCode, code) => {
    expect(errorResponse(Object.assign(new Error('Nope'), { statusCode, code: fastifyCode })).body).toEqual({ statusCode, code, message: 'Nope' })
  })

  it('shows the message of a permission error of a microservice', () => {
    expect(errorResponse(Object.assign(new Error('7 PERMISSION_DENIED: nope'), { code: 7, details: 'You are not allowed to modify this post.' })).body).toEqual({
      statusCode: 403,
      code: 'FORBIDDEN',
      message: 'You are not allowed to modify this post.'
    })
  })

  it.each([
    [3, 400, 'BAD_USER_INPUT', 'Invalid where.'],
    [5, 404, 'NOT_FOUND', 'Record not found.'],
    [6, 409, 'CONFLICT', 'Record already exists.'],
    [9, 400, 'BAD_USER_INPUT', 'A related record does not exist.'],
    [10, 409, 'CONFLICT', 'Conflicting change. Try again.']
  ])('shows gRPC status %s as %s %s', (code, statusCode, errorCode, details) => {
    expect(errorResponse(Object.assign(new Error(`${code} ${details}`), { code, details })).body).toEqual({ statusCode, code: errorCode, message: details })
  })

  it.each([
    ['an error of the code', new Error('boom')],
    ['a server error of Nest', new HttpException('Bad Gateway', 502)],
    ['a server error of Fastify', Object.assign(new Error('boom'), { statusCode: 500, code: 'FST_ERR_X' })],
    ['a gRPC status that is not a client error', Object.assign(new Error('13 INTERNAL: boom'), { code: 13, details: 'boom' })],
    ['a gRPC client error without a message', Object.assign(new Error('5 NOT_FOUND'), { code: 5, details: '' })],
    ['something that is not an error', undefined]
  ])('masks %s', (_, error) => {
    expect(errorResponse(error).body).toEqual({ statusCode: 500, code: 'INTERNAL_SERVER_ERROR', message: 'Unexpected error.' })
  })

  describe('logging', () => {
    const setup = () => {
      const root = pino({ level: 'silent' })
      const error = vi.spyOn(root, 'error')

      return { error, respond: createErrorResponse(() => root) }
    }

    it('logs the original of a masked error, and gives the client the request id', () => {
      const { error, respond } = setup()
      const original = Object.assign(new Error('14 UNAVAILABLE: No connection established'), { code: 14, details: 'No connection established' })

      const { body } = requestContext.run({ requestId: 'req-1' }, () => respond(original, '/posts'))

      expect(body).toEqual({ statusCode: 500, code: 'INTERNAL_SERVER_ERROR', message: 'Unexpected error.', requestId: 'req-1' })
      expect(error).toHaveBeenCalledWith({ err: original, path: '/posts' }, 'Request failed')
    })

    it("does not log the client's errors", () => {
      const { error, respond } = setup()

      respond(new ApiError('BAD_USER_INPUT', 'Email taken'))
      respond(new HttpException('Unauthorized', 401))

      expect(error).not.toHaveBeenCalled()
    })

    it('masks without a logger', () => {
      expect(createErrorResponse(() => undefined)(new Error('boom')).body.message).toBe('Unexpected error.')
    })
  })
})

describe('ErrorFilter', () => {
  const hostOf = (reply: Record<string, unknown>) => ({ switchToHttp: () => ({ getResponse: () => reply, getRequest: () => ({ routeOptions: { url: '/posts' } }) }) }) as any

  it('answers with the error response', () => {
    const reply: Record<string, any> = { sent: false, raw: { headersSent: false } }

    reply.status = vi.fn(() => reply)
    reply.headers = vi.fn(() => reply)
    reply.type = vi.fn(() => reply)
    reply.send = vi.fn(() => reply)

    new ErrorFilter().catch(new ApiError('NOT_FOUND', 'Record not found.'), hostOf(reply))

    expect(reply.status).toHaveBeenCalledWith(404)
    expect(reply.send).toHaveBeenCalledWith({ statusCode: 404, code: 'NOT_FOUND', message: 'Record not found.' })
  })

  it('leaves a response that has started alone, such as an event stream', () => {
    const reply = { sent: false, raw: { headersSent: true }, status: vi.fn() }

    new ErrorFilter().catch(new Error('boom'), hostOf(reply))

    expect(reply.status).not.toHaveBeenCalled()
  })
})

describe('ifNotFound', () => {
  const notFound = Object.assign(new Error('5 NOT_FOUND: Record not found.'), { code: 5, details: 'Record not found.' })
  const unavailable = Object.assign(new Error('14 UNAVAILABLE'), { code: 14 })

  it('tells NOT_FOUND from other errors', () => {
    expect(isNotFound(notFound)).toBe(true)
    expect(isNotFound(unavailable)).toBe(false)
    expect(isNotFound(undefined)).toBe(false)
  })

  it('turns NOT_FOUND into the value, and throws anything else', () => {
    expect(ifNotFound(null)(notFound)).toBeNull()
    expect(() => ifNotFound(null)(unavailable)).toThrow(unavailable)
  })
})
