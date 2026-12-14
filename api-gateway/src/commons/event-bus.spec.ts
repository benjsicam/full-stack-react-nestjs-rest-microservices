import { describe, expect, it, vi } from 'vitest'

import { EventEmitter } from 'events'
import Redis from 'ioredis'
import { firstValueFrom, take, toArray } from 'rxjs'

import { InMemoryEventBus, RedisEventBus } from './event-bus'

/** A stand-in for the two Redis connections: what one publishes, the other receives if it subscribed to the channel. */
const fakeRedis = () => {
  const subscriber = Object.assign(new EventEmitter(), {
    channels: new Set<string>(),
    subscribe: vi.fn(async (channel: string) => subscriber.channels.add(channel)),
    unsubscribe: vi.fn(async (channel: string) => subscriber.channels.delete(channel)),
    disconnect: vi.fn()
  })
  const publisher = {
    publish: vi.fn(async (channel: string, message: string) => {
      if (subscriber.channels.has(channel)) subscriber.emit('message', channel, message)

      return 1
    }),
    disconnect: vi.fn()
  }

  return { publisher, subscriber }
}

describe('RedisEventBus', () => {
  it('delivers the events of a topic, as JSON over its prefixed channel', async () => {
    const { publisher, subscriber } = fakeRedis()
    const bus = new RedisEventBus(publisher as unknown as Redis, subscriber as unknown as Redis, 'test:events:')
    const received = firstValueFrom(bus.events<{ id: string }>('post-added').pipe(take(2), toArray()))

    await bus.publish('comment-added', { id: 'elsewhere' })
    await bus.publish('post-added', { id: 'p1' })
    await bus.publish('post-added', { id: 'p2' })

    await expect(received).resolves.toEqual([{ id: 'p1' }, { id: 'p2' }])
    expect(publisher.publish).toHaveBeenCalledWith('test:events:post-added', JSON.stringify({ id: 'p1' }))
  })

  it('subscribes once per topic, however many streams, and unsubscribes after the last', async () => {
    const { publisher, subscriber } = fakeRedis()
    const bus = new RedisEventBus(publisher as unknown as Redis, subscriber as unknown as Redis)

    const first = bus.events('post-added').subscribe()
    const second = bus.events('post-added').subscribe()

    expect(subscriber.subscribe).toHaveBeenCalledTimes(1)

    first.unsubscribe()
    expect(subscriber.unsubscribe).not.toHaveBeenCalled()

    second.unsubscribe()
    expect(subscriber.unsubscribe).toHaveBeenCalledWith('post-added')
    expect(subscriber.listenerCount('message')).toBe(0)
  })

  it('fails the streams of a topic it cannot subscribe to', async () => {
    const { publisher, subscriber } = fakeRedis()
    const bus = new RedisEventBus(publisher as unknown as Redis, subscriber as unknown as Redis)

    subscriber.subscribe.mockRejectedValueOnce(new Error('Connection is closed.'))

    await expect(firstValueFrom(bus.events('post-added'))).rejects.toThrow('Connection is closed.')
  })

  it('disconnects both connections when it closes', async () => {
    const { publisher, subscriber } = fakeRedis()

    await new RedisEventBus(publisher as unknown as Redis, subscriber as unknown as Redis).close()

    expect(publisher.disconnect).toHaveBeenCalled()
    expect(subscriber.disconnect).toHaveBeenCalled()
  })
})

describe('InMemoryEventBus', () => {
  it('delivers the events of a topic, and ends its streams when it closes', async () => {
    const bus = new InMemoryEventBus()
    const received = firstValueFrom(bus.events('post-added').pipe(toArray()))

    await bus.publish('post-added', 1)
    await bus.publish('other', 2)
    await bus.close()

    await expect(received).resolves.toEqual([1])
  })
})
