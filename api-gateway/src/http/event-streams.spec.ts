import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { EventEmitter } from 'events'
import { FastifyReply } from 'fastify'
import { PinoLogger } from 'nestjs-pino'
import { EMPTY, NEVER, Subject, throwError } from 'rxjs'

import { EventStreams, formatEvent, HEARTBEAT_MS, RETRY_MS, ServerSentEvent } from './event-streams'

describe('EventStreams', () => {
  let streams: EventStreams
  let logger: { setContext: ReturnType<typeof vi.fn>; error: ReturnType<typeof vi.fn> }

  const open = (events = new Subject<ServerSentEvent>()) => {
    const request = new EventEmitter()
    const response = Object.assign(new EventEmitter(), { writeHead: vi.fn(), write: vi.fn(), end: vi.fn(() => Object.assign(response, { writableEnded: true })), writableEnded: false })
    const reply = { hijack: vi.fn(() => ({ raw: response })), getHeaders: () => ({ 'x-request-id': 'req-1' }) }

    streams.stream(reply as unknown as FastifyReply, events)

    return { request, response, events }
  }

  beforeEach(() => {
    vi.useFakeTimers()
    logger = { setContext: vi.fn(), error: vi.fn() }
    streams = new EventStreams(logger as unknown as PinoLogger)
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('formats an event with its name and its data as JSON', () => {
    expect(formatEvent({ event: 'post-added', data: { title: 'Two\nlines' } })).toBe('event: post-added\ndata: {"title":"Two\\nlines"}\n\n')
  })

  it("sends the stream's headers, keeping those of the hooks, then its events", () => {
    const { response, events } = open()

    expect(response.writeHead).toHaveBeenCalledWith(
      200,
      expect.objectContaining({ 'x-request-id': 'req-1', 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache, no-transform' })
    )
    expect(response.write).toHaveBeenCalledWith(`retry: ${RETRY_MS}\n\n`)

    events.next({ event: 'post-added', data: { id: 'p1' } })

    expect(response.write).toHaveBeenLastCalledWith('event: post-added\ndata: {"id":"p1"}\n\n')
  })

  it('keeps an idle stream alive with comments', () => {
    const { response } = open(NEVER as unknown as Subject<ServerSentEvent>)

    vi.advanceTimersByTime(HEARTBEAT_MS)

    expect(response.write).toHaveBeenLastCalledWith(': ping\n\n')
  })

  it('goes on once the request is read', () => {
    const { request, response, events } = open()

    request.emit('close')
    events.next({ event: 'post-added', data: { id: 'p1' } })

    expect(response.write).toHaveBeenLastCalledWith('event: post-added\ndata: {"id":"p1"}\n\n')
    expect(response.end).not.toHaveBeenCalled()
  })

  it('stops when the client goes away', () => {
    const { response, events } = open()

    response.emit('close')
    events.next({ event: 'post-added', data: {} })
    vi.advanceTimersByTime(HEARTBEAT_MS)

    expect(response.write).toHaveBeenCalledTimes(1)
    expect(response.end).toHaveBeenCalledTimes(1)
  })

  it('ends a stream whose events end, even at once', () => {
    const { response } = open(EMPTY as unknown as Subject<ServerSentEvent>)

    expect(response.end).toHaveBeenCalledTimes(1)
  })

  it('logs and ends a stream whose events fail', () => {
    const error = new Error('Redis is gone')
    const { response } = open(throwError(() => error) as unknown as Subject<ServerSentEvent>)

    expect(logger.error).toHaveBeenCalledWith({ err: error }, 'Event stream failed')
    expect(response.end).toHaveBeenCalledTimes(1)
  })

  it('ends every open stream before the gateway shuts down', () => {
    const first = open()
    const second = open()

    streams.beforeApplicationShutdown()

    expect(first.response.end).toHaveBeenCalledTimes(1)
    expect(second.response.end).toHaveBeenCalledTimes(1)
  })
})
