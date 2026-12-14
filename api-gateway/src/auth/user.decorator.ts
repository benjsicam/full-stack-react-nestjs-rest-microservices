import { createParamDecorator, ExecutionContext } from '@nestjs/common'

/** What the guard of the endpoint authenticated: the signed-in user (JwtAuthGuard), or the refresh session (RefreshAuthGuard). */
export const CurrentUser = createParamDecorator((data: unknown, context: ExecutionContext) => context.switchToHttp().getRequest().user)
