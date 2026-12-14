import { ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common'
import { AuthGuard } from '@nestjs/passport'
import { get } from 'lodash'

import { ACCESS_TOKEN_COOKIE, JWT_STRATEGY } from './auth.constants'

/**
 * For endpoints that anyone may call, but that show the signed-in user more (their own drafts): lets through a request
 * without an access token as anonymous (no `user`). A request whose access token is invalid or expired is answered
 * 401, like on a private endpoint, so that the client refreshes its session rather than seeing less than it should.
 */
@Injectable()
export class OptionalJwtAuthGuard extends AuthGuard(JWT_STRATEGY) {
  handleRequest<TUser>(error: unknown, user: TUser | false, _info: unknown, context: ExecutionContext): TUser | undefined {
    if (user) return user

    if (error || get(context.switchToHttp().getRequest(), ['cookies', ACCESS_TOKEN_COOKIE])) throw error instanceof Error ? error : new UnauthorizedException()

    return undefined
  }
}
