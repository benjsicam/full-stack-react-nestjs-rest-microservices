import { Controller, Get, Inject, OnModuleInit, Param, ParseUUIDPipe, Query, UseGuards } from '@nestjs/common'
import { ClientGrpcProxy } from '@nestjs/microservices'
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger'
import { lastValueFrom } from 'rxjs'

import { IUsersService } from './users.interface'
import { PublicUser, toPublicUser, UsersPage } from './user.model'
import { UserCountQuery, UserOrderByInput, UsersQuery, UserWhereInput } from './user.inputs'

import { CountResponse } from '../commons/commons.dto'
import { toPage } from '../commons/commons.interface'
import { ApiJsonQuery } from '../commons/decorators'
import { ApiErrors, ApiSignedIn } from '../http/api-responses'
import { QueryUtils } from '../utils/query.utils'
import { JwtAuthGuard } from '../auth/jwt-auth.guard'
import { USERS_SERVICE_CLIENT, USERS_SERVICE } from './users.constants'

const WHERE_DESCRIPTION = 'A filter of the users, as JSON, e.g. {"age":{"gte":30}}. Combined with q using AND.'

@ApiTags('users')
@ApiSignedIn()
@Controller('users')
@UseGuards(JwtAuthGuard)
export class UsersController implements OnModuleInit {
  constructor(
    @Inject(USERS_SERVICE_CLIENT)
    private readonly usersServiceClient: ClientGrpcProxy,

    private readonly queryUtils: QueryUtils
  ) {}

  private usersService: IUsersService

  onModuleInit(): void {
    this.usersService = this.usersServiceClient.getService<IUsersService>(USERS_SERVICE)
  }

  @Get()
  @ApiOperation({ summary: 'List users', description: 'A page of users, searched by name with q.' })
  @ApiJsonQuery('where', UserWhereInput, WHERE_DESCRIPTION)
  @ApiJsonQuery('orderBy', UserOrderByInput, 'The order of the users, as JSON, e.g. [{"createdAt":"desc"}]', true)
  @ApiOkResponse({ type: UsersPage })
  @ApiErrors(400, 401)
  async getUsers(@Query() { q, first, last, before, after, where, orderBy }: UsersQuery): Promise<UsersPage> {
    const page = await lastValueFrom(this.usersService.findMany(this.queryUtils.findMany([this.queryUtils.search('name', q), where], orderBy, { first, last, before, after })))

    return toPage(
      page,
      page.edges.map(({ node }) => toPublicUser(node))
    )
  }

  @Get('count')
  @ApiOperation({ summary: 'Count users' })
  @ApiJsonQuery('where', UserWhereInput, WHERE_DESCRIPTION)
  @ApiOkResponse({ type: CountResponse })
  @ApiErrors(400, 401)
  async getUserCount(@Query() { q, where }: UserCountQuery): Promise<CountResponse> {
    return lastValueFrom(this.usersService.count({ where: this.queryUtils.where(this.queryUtils.search('name', q), where) }))
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get a user', description: 'Their public profile: an email is shown to its owner only, on GET /me.' })
  @ApiOkResponse({ type: PublicUser })
  @ApiErrors(400, 401, 404)
  async getUser(@Param('id', ParseUUIDPipe) id: string): Promise<PublicUser> {
    return toPublicUser(await lastValueFrom(this.usersService.findUnique({ id })))
  }
}
