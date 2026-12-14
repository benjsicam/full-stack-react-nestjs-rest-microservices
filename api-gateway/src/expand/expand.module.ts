import { Module, forwardRef } from '@nestjs/common'

import { PostsModule } from '../posts/posts.module'
import { UsersModule } from '../users/users.module'
import { RecordExpander } from './record-expander'

@Module({
  imports: [forwardRef(() => UsersModule), forwardRef(() => PostsModule)],
  providers: [RecordExpander],
  exports: [RecordExpander]
})
export class ExpandModule {}
