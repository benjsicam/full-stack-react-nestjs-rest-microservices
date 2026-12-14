import { Inject, Module, OnApplicationShutdown } from '@nestjs/common'
import { ConfigModule, ConfigService } from '@nestjs/config'

import Redis, { RedisOptions } from 'ioredis'
import { ENV } from './env.constants'
import { EVENT_BUS } from './commons.constants'
import { EventBus, RedisEventBus } from './event-bus'

@Module({
  imports: [ConfigModule],
  providers: [
    {
      provide: EVENT_BUS,
      useFactory: (configService: ConfigService): EventBus => {
        const redisOptions: RedisOptions = {
          host: configService.get<string>(ENV.REDIS_HOST),
          port: configService.get<number>(ENV.REDIS_PORT),
          password: configService.get<string>(ENV.REDIS_PASSWORD),
          lazyConnect: true
        }

        return new RedisEventBus(new Redis(redisOptions), new Redis(redisOptions), `${configService.get<string>(ENV.NODE_ENV) ?? ''}:events:`)
      },
      inject: [ConfigService]
    }
  ],
  exports: [EVENT_BUS]
})
export class CommonsModule implements OnApplicationShutdown {
  constructor(@Inject(EVENT_BUS) private readonly eventBus: EventBus) {}

  // After the HTTP server has closed, so that open streams have ended
  async onApplicationShutdown(): Promise<void> {
    await this.eventBus.close()
  }
}
