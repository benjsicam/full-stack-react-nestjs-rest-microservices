import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

import { context, ROOT_CONTEXT, SpanStatusCode, trace } from '@opentelemetry/api'
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks'
import { getRPCMetadata, RPCType, setRPCMetadata } from '@opentelemetry/core'
import { NodeSDK } from '@opentelemetry/sdk-node'
import { InMemorySpanExporter, SimpleSpanProcessor, TracerProvider } from '@opentelemetry/sdk-trace'

import { instrumentations, recordError, setHttpRoute, setRequestId, shutdownTracing, startTracing } from './tracing'
import { ATTR_REQUEST_ID } from './tracing.options'

describe('tracing', () => {
  describe('startTracing and shutdownTracing', () => {
    afterEach(async () => {
      vi.restoreAllMocks()
      await shutdownTracing()
    })

    it('does nothing when OTEL_SDK_DISABLED is true', () => {
      const env = { OTEL_SDK_DISABLED: 'true' }

      expect(startTracing(env)).toBeUndefined()
      expect(env).not.toHaveProperty('OTEL_LOGS_EXPORTER')
    })

    it('starts the SDK once, with its defaults applied to the environment', () => {
      const start = vi.spyOn(NodeSDK.prototype, 'start').mockReturnValue(undefined)
      const env: Record<string, string> = { OTEL_TRACES_EXPORTER: 'none' }

      const sdk = startTracing(env)

      expect(sdk).toBeInstanceOf(NodeSDK)
      expect(startTracing(env)).toBe(sdk)
      expect(start).toHaveBeenCalledTimes(1)
      expect(env.OTEL_METRICS_EXPORTER).toBe('none')
    })

    it('shuts the SDK down once', async () => {
      vi.spyOn(NodeSDK.prototype, 'start').mockReturnValue(undefined)
      const shutdown = vi.spyOn(NodeSDK.prototype, 'shutdown').mockResolvedValue(undefined)

      startTracing({})
      await shutdownTracing()
      await shutdownTracing()

      expect(shutdown).toHaveBeenCalledTimes(1)
    })

    it('gives up on a shutdown that takes too long, or fails', async () => {
      vi.spyOn(NodeSDK.prototype, 'start').mockReturnValue(undefined)
      vi.spyOn(NodeSDK.prototype, 'shutdown').mockReturnValueOnce(new Promise(() => undefined))

      startTracing({})
      await expect(shutdownTracing(10)).resolves.toBeUndefined()

      vi.spyOn(NodeSDK.prototype, 'shutdown').mockRejectedValueOnce(new Error('unreachable'))

      startTracing({})
      await expect(shutdownTracing()).resolves.toBeUndefined()
    })
  })

  it('instruments HTTP without the probes or outgoing calls, gRPC, Redis by command name, and pino', () => {
    const [http, grpc, redis, pino] = instrumentations()
    const { ignoreIncomingRequestHook, disableOutgoingRequestInstrumentation } = http.getConfig() as any
    const { dbStatementSerializer, requireParentSpan } = redis.getConfig() as any

    expect(ignoreIncomingRequestHook({ url: '/healthz' })).toBe(true)
    expect(ignoreIncomingRequestHook({ url: '/posts' })).toBe(false)
    expect(disableOutgoingRequestInstrumentation).toBe(true)
    expect(grpc.instrumentationName).toContain('grpc')
    expect(dbStatementSerializer('eval', ['script', 1, 'login:someone@example.com'])).toBe('eval')
    expect(requireParentSpan).toBe(true)
    expect(pino.getConfig()).toMatchObject({ disableLogSending: true })
  })

  describe('span helpers', () => {
    const exporter = new InMemorySpanExporter()
    const provider = new TracerProvider({ spanProcessors: [new SimpleSpanProcessor({ exporter })] })
    const contextManager = new AsyncLocalStorageContextManager()
    const tracer = provider.getTracer('test')

    beforeAll(() => {
      context.setGlobalContextManager(contextManager.enable())
    })

    afterEach(() => exporter.reset())

    afterAll(() => {
      context.disable()
    })

    // Spans are exported asynchronously, even one at a time
    const inSpan = async (run: () => void) => {
      tracer.startActiveSpan('request', (span) => (run(), span.end()))
      await provider.forceFlush()
    }

    it('puts the request id on the active span', async () => {
      await inSpan(() => setRequestId('req-1'))

      expect(exporter.getFinishedSpans()[0].attributes).toEqual({ [ATTR_REQUEST_ID]: 'req-1' })
    })

    it('marks the active span as failed, with the error', async () => {
      await inSpan(() => recordError(new Error('boom')))
      await inSpan(() => recordError('not an error'))

      const [error, other] = exporter.getFinishedSpans()

      expect(error.status).toEqual({ code: SpanStatusCode.ERROR, message: 'boom' })
      expect(error.events[0].attributes).toMatchObject({ 'exception.message': 'boom' })
      expect(other.status.code).toBe(SpanStatusCode.ERROR)
    })

    it('does nothing outside a span', () => {
      expect(() => (setRequestId('req-1'), recordError(new Error('boom')), setHttpRoute('/posts'))).not.toThrow()
    })

    it("gives the HTTP request's span its route", () => {
      const span = tracer.startSpan('GET')
      const metadata = { type: RPCType.HTTP, span } as const
      const ctx = setRPCMetadata(trace.setSpan(ROOT_CONTEXT, span), metadata)

      context.with(ctx, () => setHttpRoute('/posts/:id'))
      expect(getRPCMetadata(ctx)).toMatchObject({ route: '/posts/:id' })

      context.with(setRPCMetadata(ROOT_CONTEXT, { type: RPCType.HTTP, span }), () => setHttpRoute(undefined))
      expect(getRPCMetadata(ctx)).toMatchObject({ route: '/posts/:id' })
    })
  })
})
