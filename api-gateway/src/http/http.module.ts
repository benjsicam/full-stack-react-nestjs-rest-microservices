import { Module } from '@nestjs/common'

import { EventStreams } from './event-streams'

@Module({
  providers: [EventStreams],
  exports: [EventStreams]
})
export class HttpModule {}
