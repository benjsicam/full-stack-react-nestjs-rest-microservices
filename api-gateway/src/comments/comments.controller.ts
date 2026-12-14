import { applyDecorators, Body, Controller, Delete, Get, HttpCode, HttpStatus, Inject, OnModuleInit, Param, ParseUUIDPipe, Patch, Post, Query, Req, Res, UseGuards } from '@nestjs/common'
import { ClientGrpcProxy } from '@nestjs/microservices'
import { ApiCreatedResponse, ApiNoContentResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger'
import { Metadata } from '@grpc/grpc-js'
import { FastifyReply, FastifyRequest } from 'fastify'
import { PinoLogger } from 'nestjs-pino'
import { catchError, concatMap, EMPTY, filter, from, lastValueFrom, map } from 'rxjs'

import { ICommentsService } from './comments.interface'
import { Comment, CommentRecord, CommentsPage } from './comment.model'
import { COMMENT_FIELD_NAMES, CommentCountQuery, CommentExpandQuery, CommentOrderByInput, CommentsQuery, CommentWhereInput, CreateCommentInput, UpdateCommentInput } from './comment.inputs'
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
import { COMMENTS_SERVICE_CLIENT, COMMENTS_SERVICE, COMMENT_ADDED } from './comments.constants'
import { USER_METADATA_KEY } from '../grpc/client-options'

const WHERE_DESCRIPTION = 'A filter of the comments, as JSON, e.g. {"text":{"contains":"thanks"}}. Combined with q using AND.'
const ORDER_BY_DESCRIPTION = 'The order of the comments, as JSON, e.g. [{"createdAt":"asc"}]'

/** Documents the JSON parameters of the comment lists. */
const ApiCommentsQuery = (): MethodDecorator => applyDecorators(ApiJsonQuery('where', CommentWhereInput, WHERE_DESCRIPTION), ApiJsonQuery('orderBy', CommentOrderByInput, ORDER_BY_DESCRIPTION, true))

@ApiTags('comments')
@Controller()
export class CommentsController implements OnModuleInit {
  constructor(
    @Inject(COMMENTS_SERVICE_CLIENT)
    private readonly commentsServiceClient: ClientGrpcProxy,

    @Inject(EVENT_BUS)
    private readonly eventBus: EventBus,

    private readonly loaders: DataLoaders,

    private readonly queryUtils: QueryUtils,

    private readonly eventStreams: EventStreams,

    private readonly logger: PinoLogger
  ) {
    logger.setContext(CommentsController.name)
  }

  private commentsService: ICommentsService

  onModuleInit(): void {
    this.commentsService = this.commentsServiceClient.getService<ICommentsService>(COMMENTS_SERVICE)
  }

  @Get('comments')
  @ApiOperation({ summary: 'List comments', description: 'A page of comments, searched by text with q.' })
  @ApiCommentsQuery()
  @ApiOkResponse({ type: CommentsPage })
  @ApiErrors(400)
  async getComments(@Query() query: CommentsQuery): Promise<CommentsPage> {
    return this.findComments(query)
  }

  @Get('comments/count')
  @ApiOperation({ summary: 'Count comments' })
  @ApiJsonQuery('where', CommentWhereInput, WHERE_DESCRIPTION)
  @ApiOkResponse({ type: CountResponse })
  @ApiErrors(400)
  async getCommentCount(@Query() { q, where }: CommentCountQuery): Promise<CountResponse> {
    return lastValueFrom(this.commentsService.count({ where: this.queryUtils.where(this.queryUtils.search('text', q), this.queryUtils.renameWhere(where, COMMENT_FIELD_NAMES)) }))
  }

  @Get('comments/:id')
  @ApiOperation({ summary: 'Get a comment' })
  @ApiOkResponse({ type: Comment })
  @ApiErrors(400, 404)
  async getComment(@Param('id', ParseUUIDPipe) id: string, @Query() { expand }: CommentExpandQuery): Promise<Comment> {
    const [comment] = await this.loaders.comments([await lastValueFrom(this.commentsService.findUnique({ id }))], expand)

    return comment
  }

  @Get('posts/:id/comments')
  @ApiTags('posts')
  @ApiOperation({ summary: "List a post's comments" })
  @ApiCommentsQuery()
  @ApiOkResponse({ type: CommentsPage })
  @ApiErrors(400)
  async getPostComments(@Param('id', ParseUUIDPipe) id: string, @Query() query: CommentsQuery): Promise<CommentsPage> {
    return this.findComments(query, { post: id })
  }

  @Get('posts/:id/comments/events')
  @ApiTags('posts')
  @ApiOperation({
    summary: "Stream a post's new comments",
    description: 'Server-Sent Events: a `comment-added` event, whose data is the Comment as JSON, each time someone comments on the post. Read it with EventSource.'
  })
  @ApiEventStream(COMMENT_ADDED, Comment)
  @ApiErrors(400)
  streamPostComments(@Req() req: FastifyRequest, @Res() res: FastifyReply, @Param('id', ParseUUIDPipe) id: string, @Query() { expand }: CommentExpandQuery): void {
    const events = this.eventBus.events<CommentRecord>(COMMENT_ADDED).pipe(
      filter((record) => record.post === id),
      // Each event is answered in turn, with loaders of its own, and the stream's request id in the calls it makes
      concatMap((record) =>
        from(requestContext.run({ requestId: req.id }, () => this.loaders.comments([record], expand))).pipe(
          map(([data]) => ({ event: COMMENT_ADDED, data })),
          catchError((error: unknown) => {
            this.logger.warn({ err: error, commentId: record.id }, 'Event not sent')

            return EMPTY
          })
        )
      )
    )

    this.eventStreams.stream(req, res, events)
  }

  @Get('users/:id/comments')
  @UseGuards(JwtAuthGuard)
  @ApiSignedIn()
  @ApiTags('users')
  @ApiOperation({ summary: "List a user's comments" })
  @ApiCommentsQuery()
  @ApiOkResponse({ type: CommentsPage })
  @ApiErrors(400, 401)
  async getUserComments(@Param('id', ParseUUIDPipe) id: string, @Query() query: CommentsQuery): Promise<CommentsPage> {
    return this.findComments(query, { author: id })
  }

  @Post('comments')
  @UseGuards(JwtAuthGuard)
  @ApiSignedIn()
  @ApiOperation({ summary: 'Comment on a post', description: "Announced on the post's GET /posts/{id}/comments/events." })
  @ApiCreatedResponse({ type: Comment })
  @ApiErrors(400, 401)
  async createComment(@CurrentUser() user: User, @Body() { text, postId }: CreateCommentInput, @Query() { expand }: CommentExpandQuery): Promise<Comment> {
    const comment: CommentRecord = await lastValueFrom(
      this.commentsService.create({
        text,
        post: postId,
        author: user.id
      })
    )

    await this.eventBus.publish(COMMENT_ADDED, comment)

    return (await this.loaders.comments([comment], expand))[0]
  }

  @Patch('comments/:id')
  @UseGuards(JwtAuthGuard)
  @ApiSignedIn()
  @ApiOperation({ summary: 'Edit a comment', description: 'Only its author may.' })
  @ApiOkResponse({ type: Comment })
  @ApiErrors(400, 401, 403, 404)
  async updateComment(@CurrentUser() user: User, @Param('id', ParseUUIDPipe) id: string, @Body() data: UpdateCommentInput, @Query() { expand }: CommentExpandQuery): Promise<Comment> {
    const metadata: Metadata = new Metadata()

    metadata.add(USER_METADATA_KEY, user.id)

    const comment: CommentRecord = await lastValueFrom(
      this.commentsService.update(
        {
          id,
          data: {
            ...data
          }
        },
        metadata
      )
    )

    return (await this.loaders.comments([comment], expand))[0]
  }

  @Delete('comments/:id')
  @UseGuards(JwtAuthGuard)
  @ApiSignedIn()
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete a comment', description: 'Only its author may: the comment of another user is answered as not found.' })
  @ApiNoContentResponse()
  @ApiErrors(400, 401, 404)
  async deleteComment(@CurrentUser() user: User, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    const { count } = await lastValueFrom(
      this.commentsService.deleteMany({
        where: JSON.stringify({ id, author: user.id })
      })
    )

    if (count === 0) throw notFoundError()
  }

  /** A page of comments, with the query's search, filter, order and expand, within `scope` (such as a post). */
  private async findComments({ q, first, last, before, after, where, orderBy, expand }: CommentsQuery, scope?: Record<string, string>): Promise<CommentsPage> {
    const page = await lastValueFrom(
      this.commentsService.findMany(
        this.queryUtils.findMany([scope, this.queryUtils.search('text', q), this.queryUtils.renameWhere(where, COMMENT_FIELD_NAMES)], this.queryUtils.renameOrderBy(orderBy, COMMENT_FIELD_NAMES), {
          first,
          last,
          before,
          after
        })
      )
    )

    return toPage(
      page,
      await this.loaders.comments(
        page.edges.map(({ node }) => node),
        expand
      )
    )
  }
}
