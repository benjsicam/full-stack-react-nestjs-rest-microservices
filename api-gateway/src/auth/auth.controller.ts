import { Body, Controller, HttpCode, HttpStatus, Inject, OnModuleInit, Post, Req, Res, UnauthorizedException, UseGuards } from '@nestjs/common'
import { ClientGrpcProxy } from '@nestjs/microservices'
import { ApiAcceptedResponse, ApiCreatedResponse, ApiNoContentResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger'
import { FastifyReply, FastifyRequest } from 'fastify'
import { isEmpty } from 'lodash'
import { PinoLogger } from 'nestjs-pino'
import { lastValueFrom } from 'rxjs'

import { AuthCookies } from './auth-cookies'
import { AuthService, RefreshSession } from './auth.service'
import { PASSWORD_RESET_TTL_MINUTES, PasswordResets } from './password-resets'
import { RateLimitName, RateLimiter, accountKey } from './rate-limiter'
import { RefreshAuthGuard } from './refresh-auth.guard'
import { CurrentUser } from './user.decorator'

import { IUsersService } from '../users/users.interface'
import { toUser, User } from '../users/user.model'
import { SignupUserInput, LoginUserInput, ForgotPasswordInput, ResetPasswordInput } from '../users/user.inputs'

import { ApiErrors, ApiRefreshToken } from '../http/api-responses'
import { ifAlreadyExists, ifNotFound, userInputError, ERROR_MESSAGES } from '../http/errors'
import { Mailer } from '../mailer/mailer'
import { PasswordUtils } from '../utils/password.utils'
import { USERS_SERVICE_CLIENT, USERS_SERVICE } from '../users/users.constants'
import { REFRESH_TOKEN_COOKIE } from './auth.constants'

@ApiTags('auth')
@Controller('auth')
export class AuthController implements OnModuleInit {
  constructor(
    @Inject(USERS_SERVICE_CLIENT)
    private readonly usersServiceClient: ClientGrpcProxy,

    private readonly authService: AuthService,

    private readonly rateLimiter: RateLimiter,

    private readonly passwordUtils: PasswordUtils,

    private readonly authCookies: AuthCookies,

    private readonly passwordResets: PasswordResets,

    private readonly mailer: Mailer,

    private readonly logger: PinoLogger
  ) {
    logger.setContext(AuthController.name)
  }

  private usersService: IUsersService

  onModuleInit(): void {
    this.usersService = this.usersServiceClient.getService<IUsersService>(USERS_SERVICE)
  }

  @Post('signup')
  @ApiOperation({ summary: 'Create an account', description: 'Mails a welcome. Log in afterwards to start a session.' })
  @ApiCreatedResponse({ type: User })
  @ApiErrors(400, 429)
  async signup(@Req() req: FastifyRequest, @Body() data: SignupUserInput): Promise<User> {
    await this.rateLimiter.consume(['signupPerIp', this.clientIp(req)])

    const { count } = await lastValueFrom(
      this.usersService.count({
        where: JSON.stringify({ email: data.email })
      })
    )

    if (count >= 1) throw userInputError(ERROR_MESSAGES.EMAIL_TAKEN)

    // The users service's unique index on email refuses a signup that raced another for the same email
    const user: User = await lastValueFrom(
      this.usersService.create({
        ...data,
        password: await this.passwordUtils.hash(data.password)
      })
    ).catch(ifAlreadyExists(userInputError(ERROR_MESSAGES.EMAIL_TAKEN)))

    void this.mailer.send('welcome', user.email, { name: user.name })

    return toUser(user)
  }

  @Post('login')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Log in', description: 'Starts a session: sets the access token and refresh token cookies (HTTP only, SameSite=Strict).' })
  @ApiOkResponse({ type: User })
  @ApiErrors(400, 429)
  async login(@Req() req: FastifyRequest, @Res({ passthrough: true }) res: FastifyReply, @Body() data: LoginUserInput): Promise<User> {
    const account = accountKey(data.email)
    const ip = this.clientIp(req)
    const failures: [RateLimitName, string][] = [
      ['loginFailuresPerAccountAndIp', `${account}:${ip}`],
      ['loginFailuresPerAccount', account]
    ]

    // Checked before the account is looked up, and the same for every email, known or not. Each attempt reserves a
    // failure against the account at once, so that parallel attempts cannot all pass a limit that none has reached
    // yet; a login that works gives its reservation back (with the counts cleared), so that only failures count
    await this.rateLimiter.consume(['loginPerIp', ip])
    await this.rateLimiter.reserve(...failures)

    // An unknown email gets the same answer, after the same work, as a wrong password, so that neither the message
    // nor the response time tells whether an account exists
    let user: any
    let isSame: boolean
    let version: number | undefined

    try {
      user = await lastValueFrom(
        this.usersService.findFirst({
          where: JSON.stringify({ email: data.email })
        })
      ).catch(ifNotFound(undefined))

      // Read before the password is checked: a reset that changes the password after the lookup revokes this version
      version = isEmpty(user) ? undefined : await this.authService.tokenVersion(user.id)
      isSame = await this.passwordUtils.compare(data.password, isEmpty(user) ? await this.passwordUtils.dummyHash() : user.password)
    } catch (error) {
      // Not a failed login, but a failed check: it does not count against the account
      await this.rateLimiter.release(...failures).catch((releaseError: unknown) => this.logger.error({ err: releaseError }, 'Failed to release a login reservation'))
      throw error
    }

    if (isEmpty(user) || !isSame) {
      // The account key (a hash of the email) ties failures together without keeping the email in the logs
      this.logger.warn({ account }, 'Login failed')
      throw userInputError(ERROR_MESSAGES.LOGIN_FAILED)
    }

    await Promise.all(failures.map(([name, key]) => this.rateLimiter.reset(name, key)))

    const { accessToken, refreshToken } = await this.authService.startSession(user, version)

    this.authCookies.set(res, accessToken, refreshToken)

    return toUser(user)
  }

  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @UseGuards(RefreshAuthGuard)
  @ApiRefreshToken()
  @ApiOperation({
    summary: 'Refresh the session',
    description: 'Replaces both cookies. A refresh token works once: one used a second time (a copy, possibly stolen) ends its session, and both holders must log in again.'
  })
  @ApiOkResponse({ type: User })
  @ApiErrors(401, 429)
  async refresh(@Req() req: FastifyRequest, @Res({ passthrough: true }) res: FastifyReply, @CurrentUser() session: RefreshSession): Promise<User> {
    await this.rateLimiter.consume(['refreshPerIp', this.clientIp(req)])

    const tokens = await this.authService.rotateSession(session)

    // A refresh token works once. A second use means two holders, one of them possibly a thief: the session was
    // revoked, and both must log in again.
    if (!tokens) {
      this.logger.warn({ userId: session.user.id }, 'Refresh token reused: session revoked')
      this.authCookies.clear(res)
      throw new UnauthorizedException()
    }

    this.authCookies.set(res, tokens.accessToken, tokens.refreshToken)

    return toUser(session.user)
  }

  /** Revokes the session of the refresh token, so that a copy of it cannot be used, and clears the cookies. */
  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Log out', description: 'Ends the session of the refresh token cookie, so that a copy of it stops working, and clears the cookies.' })
  @ApiNoContentResponse()
  async logout(@Req() req: FastifyRequest, @Res({ passthrough: true }) res: FastifyReply): Promise<void> {
    await this.authService.endSession(req.cookies[REFRESH_TOKEN_COOKIE])

    this.authCookies.clear(res)
  }

  /**
   * Mails a password reset link to the account of the email, if there is one. The answer is always the same, and
   * comes before the account is even looked up, so that neither it nor its timing tells whether the email has an account.
   */
  @Post('forgot-password')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({
    summary: 'Ask for a password reset link',
    description: `Mails a link to reset the password, valid for ${PASSWORD_RESET_TTL_MINUTES} minutes, if the email has an account. The answer is the same either way.`
  })
  @ApiAcceptedResponse()
  @ApiErrors(400, 429)
  async forgotPassword(@Req() req: FastifyRequest, @Body() data: ForgotPasswordInput): Promise<void> {
    await this.rateLimiter.consume(['forgotPasswordPerIp', this.clientIp(req)], ['forgotPasswordPerAccount', accountKey(data.email)])

    void this.mailPasswordReset(data.email)
  }

  /**
   * Sets a new password with the token of a reset link, which then stops working. Every session of the account ends,
   * as after a password change, and the caller logs in with the new password.
   */
  @Post('reset-password')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Reset the password', description: 'Sets a new password with the token of a reset link, which then stops working, and ends every session of the account.' })
  @ApiNoContentResponse()
  @ApiErrors(400, 429)
  async resetPassword(@Req() req: FastifyRequest, @Body() data: ResetPasswordInput): Promise<void> {
    await this.rateLimiter.consume(['resetPasswordPerIp', this.clientIp(req)])

    // Before the token is used up, so that a typo does not cost the user their link
    if (data.newPassword !== data.confirmPassword) throw userInputError(ERROR_MESSAGES.RESET_PASSWORD_FAILED)

    // Also before the token is used up, and before anyone is signed out: a password that is too short changes nothing
    const passwordHash = await this.passwordUtils.hash(data.newPassword)

    const invalidLink = userInputError(ERROR_MESSAGES.INVALID_RESET_LINK)
    const claim = await this.passwordResets.consume(data.token)

    if (!claim) throw invalidLink

    const { userId } = claim
    let user: User | undefined

    try {
      // Every session and access token ends before the password changes: if Redis fails, the password stays as it
      // was, rather than changing while stolen sessions carry on
      await this.authService.revokeSessions(userId)

      user = await lastValueFrom(this.usersService.update({ id: userId, data: { password: passwordHash } })).catch(ifNotFound(undefined))
    } catch (error) {
      // The password did not change: the link works again, until its deadline, so that the user can retry
      await claim.restore().catch((restoreError: unknown) => this.logger.error({ err: restoreError }, 'Failed to restore a password reset link'))
      throw error
    }

    await claim.discard().catch((discardError: unknown) => this.logger.error({ err: discardError }, 'Failed to discard a used password reset link'))

    // The account was deleted since the link was sent
    if (!user) throw invalidLink

    // And again once it has: a login that checked the old password while it was changing gets no lasting session
    await this.authService.revokeSessions(userId)

    // Whoever locked the account out with wrong passwords no longer stops its owner from logging in
    const account = accountKey(user.email)

    await Promise.all([this.rateLimiter.reset('loginFailuresPerAccount', account), this.rateLimiter.reset('loginFailuresPerAccountAndIp', `${account}:${this.clientIp(req)}`)])

    void this.mailer.send('password-changed', user.email, { name: user.name })
  }

  // After forgotPassword has answered: failures are logged, never shown
  private async mailPasswordReset(email: string): Promise<void> {
    try {
      const user: User | undefined = await lastValueFrom(
        this.usersService.findFirst({
          where: JSON.stringify({ email })
        })
      ).catch(ifNotFound(undefined))

      if (!user) return

      const resetUrl = await this.passwordResets.create(user.id)

      await this.mailer.send('password-reset', user.email, { name: user.name, resetUrl, expiresInMinutes: PASSWORD_RESET_TTL_MINUTES })
    } catch (error) {
      this.logger.error({ err: error }, 'Password reset not sent')
    }
  }

  // The client's address, which is the proxy's unless TRUST_PROXY says which forwarded address to take (see app.setup.ts)
  private clientIp(req: FastifyRequest): string {
    return req.ip
  }
}
