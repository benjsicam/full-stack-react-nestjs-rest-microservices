import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { NestFastifyApplication } from '@nestjs/platform-fastify'
import Redis from 'ioredis'
import request from 'supertest'

import { startApp } from './testing/app'
import { setCookies } from './testing/http'

describe('API gateway in production (end to end)', () => {
  let app: NestFastifyApplication
  let redis: Redis

  const api = () => request(app.getHttpServer())

  const post = async (path: string, body: Record<string, unknown>, headers: Record<string, string> = {}) => {
    const response = await api().post(path).set(headers).send(body)

    return { body: response.body, cookies: setCookies(response), response }
  }

  beforeAll(async () => {
    ;({ app, redis } = await startApp({ NODE_ENV: 'production' }))
  })

  afterAll(async () => {
    await app.close()
    process.env.NODE_ENV = 'test'
  })

  it.each(['/docs', '/docs/openapi.json', '/docs/openapi.yaml'])('does not serve %s', async (path) => {
    const response = await api().get(path)

    expect(response.status).toBe(404)
    expect(response.body).toEqual(expect.objectContaining({ statusCode: 404, code: 'NOT_FOUND' }))
  })

  it('sends a Content-Security-Policy', async () => {
    const response = await api().get('/healthz')

    expect(response.get('content-security-policy')).toContain("default-src 'self'")
  })

  it('sends the auth cookies over HTTPS only', async () => {
    const email = 'jane@example.com'
    const password = 'correct horse battery'

    await post('/auth/signup', { name: 'Jane', email, password })

    const { cookies } = await post('/auth/login', { email, password })

    expect(cookies).toEqual([
      expect.stringMatching(/^access-token=[\w.-]+; Max-Age=1800; Path=\/; Expires=[^;]+ GMT; HttpOnly; Secure; SameSite=Strict$/),
      expect.stringMatching(/^refresh-token=[\w.-]+; Max-Age=172800; Path=\/; Expires=[^;]+ GMT; HttpOnly; Secure; SameSite=Strict$/)
    ])
  })

  it('ignores X-Forwarded-For unless TRUST_PROXY trusts the peer', async () => {
    await redis.flushall()

    await post('/auth/login', { email: 'x@example.com', password: 'whatever password' }, { 'x-forwarded-for': '10.0.0.1' })

    await expect(redis.get('ratelimit:loginPerIp:127.0.0.1')).resolves.toBe('1')
    await expect(redis.get('ratelimit:loginPerIp:10.0.0.1')).resolves.toBeNull()
  })
})
