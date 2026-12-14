import { Injectable } from '@nestjs/common'
import { AuthGuard } from '@nestjs/passport'
import { JWT_STRATEGY } from './auth.constants'

/** Lets through only requests that carry a valid access token cookie; answers 401 otherwise. */
@Injectable()
export class JwtAuthGuard extends AuthGuard(JWT_STRATEGY) {}
