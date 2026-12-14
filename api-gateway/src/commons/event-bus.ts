import Redis from 'ioredis'
import { Observable, Subject, filter, map, share } from 'rxjs'

/** Carries live events (a post or comment added) to the streams of every gateway replica. */
export interface EventBus {
  /** Sends an event to every subscriber of the topic, on every replica. */
  publish(topic: string, payload: unknown): Promise<void>

  /** The events of a topic, from now on. */
  events<T>(topic: string): Observable<T>

  close(): Promise<void>
}

/** An event bus within one process, for tests and a single replica. */
export class InMemoryEventBus implements EventBus {
  private readonly subject = new Subject<{ topic: string; payload: unknown }>()

  async publish(topic: string, payload: unknown): Promise<void> {
    this.subject.next({ topic, payload })
  }

  events<T>(topic: string): Observable<T> {
    return this.subject.pipe(
      filter((event) => event.topic === topic),
      map((event) => event.payload as T)
    )
  }

  async close(): Promise<void> {
    this.subject.complete()
  }
}

/**
 * An event bus over Redis pub/sub, shared by every gateway replica. A replica subscribes to a topic's channel while
 * it has a stream open on it, once however many streams there are.
 */
export class RedisEventBus implements EventBus {
  private readonly topics = new Map<string, Observable<unknown>>()

  constructor(
    private readonly publisher: Redis,
    private readonly subscriber: Redis,
    private readonly prefix = ''
  ) {}

  async publish(topic: string, payload: unknown): Promise<void> {
    await this.publisher.publish(this.channel(topic), JSON.stringify(payload))
  }

  events<T>(topic: string): Observable<T> {
    if (!this.topics.has(topic)) {
      const channel = this.channel(topic)
      const events = new Observable<unknown>((subscriber) => {
        const listener = (from: string, message: string) => {
          if (from === channel) subscriber.next(JSON.parse(message))
        }

        this.subscriber.on('message', listener)
        this.subscriber.subscribe(channel).catch((error: unknown) => subscriber.error(error))

        return () => {
          this.subscriber.off('message', listener)
          void this.subscriber.unsubscribe(channel).catch(() => undefined)
        }
      }).pipe(share())

      this.topics.set(topic, events)
    }

    return this.topics.get(topic) as Observable<T>
  }

  async close(): Promise<void> {
    this.publisher.disconnect()
    this.subscriber.disconnect()
  }

  private channel(topic: string): string {
    return `${this.prefix}${topic}`
  }
}
