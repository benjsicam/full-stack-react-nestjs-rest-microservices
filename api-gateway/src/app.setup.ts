import { fastifyCookie } from '@fastify/cookie'
import { fastifyCors } from '@fastify/cors'
import { fastifyHelmet } from '@fastify/helmet'
import { ValidationPipe } from '@nestjs/common'
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify'
import { IncomingMessage } from 'http'

import { ERROR_CODES, ERROR_MESSAGES, ErrorFilter } from './http/errors'
import { BODY_LIMIT, corsOptions, parseOrigins, passesCsrfCheck } from './http/security'
import { REQUEST_ID_KEY, requestContext, requestIdFrom } from './logging/request-context'
import { setupOpenApi } from './openapi/openapi'
import { setHttpRoute, setRequestId } from './tracing/tracing'
import { NODE_ENVS } from './commons/env.constants'

/**
 * Which proxies to believe about the client's address (X-Forwarded-For), from TRUST_PROXY: unset or "false", none
 * (the client is the peer); a number, that many hops (1: the address the nearest proxy appended); otherwise a
 * comma-separated list of proxy addresses or CIDRs. Rate limits are per client address, so behind a load balancer
 * or the Gateway API's data plane, this must be set, or every client shares the proxy's limits; and only to proxies
 * that set the header, or clients can pick their own address.
 */
export const trustProxy = (value = ''): boolean | string | ((address: string, hop: number) => boolean) => {
  if (value === '' || value === 'false') return false
  if (value === 'true') return true

  // Hop 0 is the peer, hop 1 the address it forwarded, and so on (what Fastify does with a number)
  return /^\d+$/.test(value) ? (_: string, hop: number) => hop < Number(value) : value
}

/**
 * The id of a request, which its log lines, the calls it makes to the microservices, its errors and its response
 * (the X-Request-Id header) carry: the one a proxy in front of the gateway (or the client) sent in X-Request-Id, if it
 * is usable, or a new one.
 */
export const genReqId = (req: IncomingMessage): string => requestIdFrom(req.headers[REQUEST_ID_KEY])

/** The Fastify adapter of the application, shared by main.ts and the end-to-end tests. Reads TRUST_PROXY. */
export const createAdapter = (): FastifyAdapter => new FastifyAdapter({ trustProxy: trustProxy(process.env.TRUST_PROXY), genReqId, bodyLimit: BODY_LIMIT })

/** The pipe of every parameter and body: validated against its class, unknown properties refused. */
export const validationPipe = (): ValidationPipe => new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true })

/**
 * The plugins, hooks, pipes, error handling and OpenAPI document of the application, shared by main.ts and the
 * end-to-end tests. Reads NODE_ENV and CORS_ORIGINS.
 */
export const setupApp = async (app: NestFastifyApplication): Promise<NestFastifyApplication> => {
  const fastify = app.getHttpAdapter().getInstance()

  fastify.addHook('onRequest', (request, reply, done) => {
    // Every response tells its request id, for a client to quote when it reports a problem
    reply.header(REQUEST_ID_KEY, request.id)
    // The request log sees the Node request only, so it gets the client's address from here (see TRUST_PROXY)
    Object.assign(request.raw, { clientIp: request.ip })
    // Whether a response may be shared depends on the Origin header (see corsOptions)
    reply.header('vary', 'Origin')
    // The request's span is named after its route, and carries its id, which leads to its log lines
    setHttpRoute(request.routeOptions.url)
    setRequestId(request.id)
    // Everything that handles the request, and the calls it makes to the microservices, runs with its id
    requestContext.run({ requestId: request.id }, done)
  })

  await app.register(fastifyCookie)
  // Credentialed CORS for the allowed origins only
  await app.register(fastifyCors, corsOptions(parseOrigins(process.env.CORS_ORIGINS)))
  // Security headers (nosniff, frame denial, HSTS, ...). Swagger UI, outside production, needs its inline scripts.
  await app.register(fastifyHelmet, { contentSecurityPolicy: process.env.NODE_ENV === NODE_ENVS.PRODUCTION ? undefined : false })

  // Before the body is read: a request that changes data must be JSON or carry the CSRF header, which a page on
  // another site cannot send without passing CORS
  fastify.addHook('preParsing', async (request, reply) => {
    if (!passesCsrfCheck(request.method, request.headers)) {
      return reply.status(403).type('application/json; charset=utf-8').send({ statusCode: 403, code: ERROR_CODES.FORBIDDEN, message: ERROR_MESSAGES.CSRF })
    }
  })

  app.useGlobalPipes(validationPipe())
  // Every error, also those outside the controllers (a body too large, of an unknown type, or not JSON), which Nest
  // hands to its filters too
  app.useGlobalFilters(new ErrorFilter())

  if (process.env.NODE_ENV !== NODE_ENVS.PRODUCTION) setupOpenApi(app)

  return app
}
