import { BeforeApplicationShutdown, Injectable } from '@nestjs/common'
import { FastifyReply } from 'fastify'
import { OutgoingHttpHeaders } from 'http'
import { PinoLogger } from 'nestjs-pino'
import { Observable, Subscription } from 'rxjs'

/** An event of a stream: its name (`event:` field) and its data, sent as JSON. */
export interface ServerSentEvent {
  event: string
  data: unknown
}

/** How often an open stream gets a comment, so that proxies do not close it for being idle. */
export const HEARTBEAT_MS = 25_000

/** How long a client waits before reconnecting a stream that dropped (`retry:` field). */
export const RETRY_MS = 3_000

/** One event in the text/event-stream format. JSON has no line breaks, so the data takes a single `data:` line. */
export const formatEvent = ({ event, data }: ServerSentEvent): string => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`

/**
 * Live events over Server-Sent Events (text/event-stream), which browsers read with EventSource. The response is
 * taken over from Fastify, keeping the headers that the hooks set (security headers, CORS, the request id), and
 * stays open until the client goes away, the events end, or the gateway shuts down.
 */
@Injectable()
export class EventStreams implements BeforeApplicationShutdown {
  private readonly open = new Set<() => void>()

  constructor(private readonly logger: PinoLogger) {
    logger.setContext(EventStreams.name)
  }

  stream(reply: FastifyReply, events: Observable<ServerSentEvent>): void {
    const response = reply.hijack().raw

    response.writeHead(200, {
      ...reply.getHeaders(),
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      // nginx must pass events on at once, not buffer them
      'x-accel-buffering': 'no'
    } as OutgoingHttpHeaders)
    response.write(`retry: ${RETRY_MS}\n\n`)

    const heartbeat = setInterval(() => response.write(': ping\n\n'), HEARTBEAT_MS)
    // Closed by end, and so is the subscription to the events once added, even if they end while subscribing
    const subscription = new Subscription()

    const end = () => {
      clearInterval(heartbeat)
      subscription.unsubscribe()
      this.open.delete(end)
      if (!response.writableEnded) response.end()
    }

    this.open.add(end)
    // The response's close, not the request's: the request closes once it is read, while the stream goes on
    response.once('close', end)

    subscription.add(
      events.subscribe({
        next: (event) => response.write(formatEvent(event)),
        error: (error: unknown) => {
          this.logger.error({ err: error }, 'Event stream failed')
          end()
        },
        complete: end
      })
    )
  }

  // Before the HTTP server closes, which waits for every response to end
  beforeApplicationShutdown(): void {
    for (const end of [...this.open]) end()
  }
}
