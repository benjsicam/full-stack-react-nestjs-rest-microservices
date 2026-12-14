import { applyDecorators, Body, Controller, Delete, Get, HttpCode, HttpStatus, Inject, OnModuleInit, Param, ParseUUIDPipe, Patch, Post as HttpPost, Query, Req, Res, UseGuards } from '@nestjs/common'
import { ClientGrpcProxy } from '@nestjs/microservices'
import { ApiCreatedResponse, ApiNoContentResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger'
import { Metadata } from '@grpc/grpc-js'
import { FastifyReply, FastifyRequest } from 'fastify'
import { PinoLogger } from 'nestjs-pino'
import { catchError, concatMap, EMPTY, from, lastValueFrom, map } from 'rxjs'

import { IPostsService } from './posts.interface'
import { Post, PostRecord, PostsPage } from './post.model'
import { CreatePostInput, POST_FIELD_NAMES, PostCountQuery, PostExpandQuery, PostOrderByInput, PostsQuery, PostWhereInput, UpdatePostInput } from './post.inputs'
import { JwtAuthGuard } from '../auth/jwt-auth.guard'
import { CurrentUser } from '../auth/user.decorator'
import { User } from '../users/user.model'

import { CountResponse } from '../commons/commons.dto'
import { toPage } from '../commons/commons.interface'
import { ApiJsonQuery } from '../commons/decorators'
import { EventBus } from '../commons/event-bus'
import { ApiErrors, ApiEventStream, ApiSignedIn } from '../http/api-responses'
import { notFoundError } from '../http/errors'
import { EventStreams } from '../http/event-streams'
import { DataLoaders } from '../loaders/data-loaders'
import { requestContext } from '../logging/request-context'
import { QueryUtils } from '../utils/query.utils'
import { EVENT_BUS } from '../commons/commons.constants'
import { POSTS_SERVICE_CLIENT, POSTS_SERVICE, POST_ADDED } from './posts.constants'
import { USER_METADATA_KEY } from '../grpc/client-options'

const WHERE_DESCRIPTION = 'A filter of the posts, as JSON, e.g. {"published":{"equals":true}}. Combined with q using AND.'
const ORDER_BY_DESCRIPTION = 'The order of the posts, as JSON, e.g. [{"createdAt":"desc"}]'

/** Documents the JSON parameters of the post lists. */
const ApiPostsQuery = (): MethodDecorator => applyDecorators(ApiJsonQuery('where', PostWhereInput, WHERE_DESCRIPTION), ApiJsonQuery('orderBy', PostOrderByInput, ORDER_BY_DESCRIPTION, true))

@ApiTags('posts')
@Controller()
export class PostsController implements OnModuleInit {
  constructor(
    @Inject(POSTS_SERVICE_CLIENT)
    private readonly postsServiceClient: ClientGrpcProxy,

    @Inject(EVENT_BUS)
    private readonly eventBus: EventBus,

    private readonly loaders: DataLoaders,

    private readonly queryUtils: QueryUtils,

    private readonly eventStreams: EventStreams,

    private readonly logger: PinoLogger
  ) {
    logger.setContext(PostsController.name)
  }

  private postsService: IPostsService

  onModuleInit(): void {
    this.postsService = this.postsServiceClient.getService<IPostsService>(POSTS_SERVICE)
  }

  @Get('posts')
  @ApiOperation({ summary: 'List posts', description: 'A page of posts, drafts included, searched by title with q. Filter with {"published":{"equals":true}} for the published ones.' })
  @ApiPostsQuery()
  @ApiOkResponse({ type: PostsPage })
  @ApiErrors(400)
  async getPosts(@Query() query: PostsQuery): Promise<PostsPage> {
    return this.findPosts(query)
  }

  @Get('posts/count')
  @ApiOperation({ summary: 'Count posts' })
  @ApiJsonQuery('where', PostWhereInput, WHERE_DESCRIPTION)
  @ApiOkResponse({ type: CountResponse })
  @ApiErrors(400)
  async getPostCount(@Query() { q, where }: PostCountQuery): Promise<CountResponse> {
    return lastValueFrom(this.postsService.count({ where: this.queryUtils.where(this.queryUtils.search('title', q), this.queryUtils.renameWhere(where, POST_FIELD_NAMES)) }))
  }

  @Get('posts/events')
  @ApiOperation({
    summary: 'Stream new posts',
    description: 'Server-Sent Events: a `post-added` event, whose data is the Post as JSON, each time a post is published (created published, or a draft published). Read it with EventSource.'
  })
  @ApiEventStream(POST_ADDED, Post)
  @ApiErrors(400)
  streamPosts(@Req() req: FastifyRequest, @Res() res: FastifyReply, @Query() { expand }: PostExpandQuery): void {
    const events = this.eventBus.events<PostRecord>(POST_ADDED).pipe(
      // Each event is answered in turn, with loaders of its own, and the stream's request id in the calls it makes
      concatMap((record) =>
        from(requestContext.run({ requestId: req.id }, () => this.loaders.posts([record], expand))).pipe(
          map(([data]) => ({ event: POST_ADDED, data })),
          catchError((error: unknown) => {
            this.logger.warn({ err: error, postId: record.id }, 'Event not sent')

            return EMPTY
          })
        )
      )
    )

    this.eventStreams.stream(req, res, events)
  }

  @Get('posts/:id')
  @ApiOperation({ summary: 'Get a post' })
  @ApiOkResponse({ type: Post })
  @ApiErrors(400, 404)
  async getPost(@Param('id', ParseUUIDPipe) id: string, @Query() { expand }: PostExpandQuery): Promise<Post> {
    const [post] = await this.loaders.posts([await lastValueFrom(this.postsService.findUnique({ id }))], expand)

    return post
  }

  @Get('me/posts')
  @UseGuards(JwtAuthGuard)
  @ApiSignedIn()
  @ApiTags('me')
  @ApiOperation({ summary: "List the signed-in user's posts", description: 'A page of their posts, drafts included.' })
  @ApiPostsQuery()
  @ApiOkResponse({ type: PostsPage })
  @ApiErrors(400, 401)
  async getMyPosts(@CurrentUser() user: User, @Query() query: PostsQuery): Promise<PostsPage> {
    return this.findPosts(query, { author: user.id })
  }

  @Get('users/:id/posts')
  @UseGuards(JwtAuthGuard)
  @ApiSignedIn()
  @ApiTags('users')
  @ApiOperation({ summary: "List a user's posts", description: 'A page of the posts the user wrote, drafts included.' })
  @ApiPostsQuery()
  @ApiOkResponse({ type: PostsPage })
  @ApiErrors(400, 401)
  async getUserPosts(@Param('id', ParseUUIDPipe) id: string, @Query() query: PostsQuery): Promise<PostsPage> {
    return this.findPosts(query, { author: id })
  }

  @HttpPost('posts')
  @UseGuards(JwtAuthGuard)
  @ApiSignedIn()
  @ApiOperation({ summary: 'Write a post', description: 'A published post is announced on GET /posts/events.' })
  @ApiCreatedResponse({ type: Post })
  @ApiErrors(400, 401)
  async createPost(@CurrentUser() user: User, @Body() data: CreatePostInput, @Query() { expand }: PostExpandQuery): Promise<Post> {
    const post = await lastValueFrom(
      this.postsService.create({
        ...data,
        author: user.id
      })
    )

    // The stream of new posts is open to everyone, so a draft must never reach it
    if (post.published) await this.eventBus.publish(POST_ADDED, post)

    return (await this.loaders.posts([post], expand))[0]
  }

  @Patch('posts/:id')
  @UseGuards(JwtAuthGuard)
  @ApiSignedIn()
  @ApiOperation({ summary: 'Edit a post', description: 'Only its author may. A draft that this publishes is announced on GET /posts/events.' })
  @ApiOkResponse({ type: Post })
  @ApiErrors(400, 401, 403, 404)
  async updatePost(@CurrentUser() user: User, @Param('id', ParseUUIDPipe) id: string, @Body() data: UpdatePostInput, @Query() { expand }: PostExpandQuery): Promise<Post> {
    const metadata: Metadata = new Metadata()

    metadata.add(USER_METADATA_KEY, user.id)

    // A draft that this update publishes is announced then, as createPost announces a post created published
    const wasDraft = data.published === true && (await this.isDraft(id))

    const post = await lastValueFrom(
      this.postsService.update(
        {
          id,
          data: {
            ...data
          }
        },
        metadata
      )
    )

    if (wasDraft && post.published) await this.eventBus.publish(POST_ADDED, post)

    return (await this.loaders.posts([post], expand))[0]
  }

  @Delete('posts/:id')
  @UseGuards(JwtAuthGuard)
  @ApiSignedIn()
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete a post', description: 'Only its author may: the post of another user is answered as not found.' })
  @ApiNoContentResponse()
  @ApiErrors(400, 401, 404)
  async deletePost(@CurrentUser() user: User, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    const { count } = await lastValueFrom(
      this.postsService.deleteMany({
        where: JSON.stringify({ id, author: user.id })
      })
    )

    if (count === 0) throw notFoundError()
  }

  /** A page of posts, with the query's search, filter, order and expand, within `scope` (such as an author). */
  private async findPosts({ q, first, last, before, after, where, orderBy, expand }: PostsQuery, scope?: Record<string, string>): Promise<PostsPage> {
    const page = await lastValueFrom(
      this.postsService.findMany(
        this.queryUtils.findMany([scope, this.queryUtils.search('title', q), this.queryUtils.renameWhere(where, POST_FIELD_NAMES)], this.queryUtils.renameOrderBy(orderBy, POST_FIELD_NAMES), {
          first,
          last,
          before,
          after
        })
      )
    )

    return toPage(
      page,
      await this.loaders.posts(
        page.edges.map(({ node }) => node),
        expand
      )
    )
  }

  private async isDraft(id: string): Promise<boolean> {
    const { count } = await lastValueFrom(this.postsService.count({ where: JSON.stringify({ id, published: false }) }))

    return count > 0
  }
}
