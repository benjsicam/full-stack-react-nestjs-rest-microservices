import { Injectable } from '@nestjs/common'
import { AuthGuard } from '@nestjs/passport'
import { JWT_REFRESH_STRATEGY } from './auth.constants'

/** Lets through only requests that carry a valid refresh token cookie; answers 401 otherwise. */
@Injectable()
export class RefreshAuthGuard extends AuthGuard(JWT_REFRESH_STRATEGY) {}
