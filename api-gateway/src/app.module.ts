import { Module } from '@nestjs/common'
import { ConfigModule } from '@nestjs/config'

import { AuthModule } from './auth/auth.module'
import { CommentsModule } from './comments/comments.module'
import { HealthModule } from './health/health.module'
import { LoggingModule } from './logging/logging.module'
import { PostsModule } from './posts/posts.module'
import { UsersModule } from './users/users.module'

@Module({
  imports: [ConfigModule.forRoot(), LoggingModule, HealthModule, AuthModule, UsersModule, PostsModule, CommentsModule]
})
export class AppModule {}
