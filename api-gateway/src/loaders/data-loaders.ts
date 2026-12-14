import { Inject, Injectable, OnModuleInit } from '@nestjs/common'
import { ClientGrpcProxy } from '@nestjs/microservices'
import DataLoader from 'dataloader'
import { lastValueFrom, Observable } from 'rxjs'

import { IConnection, IQuery } from '../commons/commons.interface'
import { MAX_PAGE_SIZE } from '../commons/commons.constants'
import { Comment, CommentRecord, toComment } from '../comments/comment.model'
import { CommentExpand } from '../comments/comment.inputs'
import { notFoundError } from '../http/errors'
import { Post, PostRecord, toPost } from '../posts/post.model'
import { PostExpand } from '../posts/post.inputs'
import { IPostsService } from '../posts/posts.interface'
import { toPublicUser, User } from '../users/user.model'
import { IUsersService } from '../users/users.interface'
import { USERS_SERVICE_CLIENT, USERS_SERVICE } from '../users/users.constants'
import { POSTS_SERVICE_CLIENT, POSTS_SERVICE } from '../posts/posts.constants'

/**
 * The most keys one call to a microservice loads: the related records of one page of a list, which is at most
 * MAX_PAGE_SIZE long.
 */
export const MAX_BATCH_SIZE = MAX_PAGE_SIZE

interface IFindManyService<T> {
  findMany(query: IQuery): Observable<IConnection<T>>
}

/**
 * Loads records by id with one findMany call per batch, `id in [...]`, at most MAX_BATCH_SIZE ids at a time. A record
 * that does not exist fails its own load with NOT_FOUND, as findUnique would.
 */
const byId = <T extends { id: string }>(service: IFindManyService<T>): DataLoader<string, T> =>
  new DataLoader<string, T>(
    async (keys) => {
      const ids = [...keys]
      const { edges } = await lastValueFrom(service.findMany({ where: JSON.stringify({ id: { in: ids } }), take: ids.length }))
      const found = new Map(edges.map(({ node }) => [node.id, node]))

      return ids.map((id) => found.get(id) ?? notFoundError())
    },
    { maxBatchSize: MAX_BATCH_SIZE }
  )

/** The loaders of one response: what one has loaded is never served to another, or after a later change. */
export class ResponseLoaders {
  readonly users: DataLoader<string, User>

  readonly posts: DataLoader<string, PostRecord>

  constructor(services: { users: IUsersService; posts: IPostsService }) {
    this.users = byId(services.users)
    this.posts = byId(services.posts)
  }
}

/**
 * Embeds the related records that a request asks for (`expand`) in the records it answers with, batching the calls
 * to the microservices: the authors of a page of 100 posts take one call to the users service, not one per post (the
 * N+1 problem). Each response (each event, for a stream) gets loaders of its own, so that nothing one user loads is
 * served to another, and a record is never served as it was before a change.
 */
@Injectable()
export class DataLoaders implements OnModuleInit {
  constructor(
    @Inject(USERS_SERVICE_CLIENT)
    private readonly usersServiceClient: ClientGrpcProxy,

    @Inject(POSTS_SERVICE_CLIENT)
    private readonly postsServiceClient: ClientGrpcProxy
  ) {}

  private services: { users: IUsersService; posts: IPostsService }

  onModuleInit(): void {
    this.services = {
      users: this.usersServiceClient.getService<IUsersService>(USERS_SERVICE),
      posts: this.postsServiceClient.getService<IPostsService>(POSTS_SERVICE)
    }
  }

  /** New loaders, for one response. */
  create(): ResponseLoaders {
    return new ResponseLoaders(this.services)
  }

  /** Posts as the API answers them, with the related records of `expand`. */
  async posts(records: PostRecord[], expand: PostExpand[] = [], loaders = this.create()): Promise<Post[]> {
    const withAuthor = expand.includes(PostExpand.author)

    return Promise.all(records.map(async (record) => toPost(record, withAuthor ? { author: toPublicUser(await loaders.users.load(record.author)) } : {})))
  }

  /** Comments as the API answers them, with the related records of `expand`. */
  async comments(records: CommentRecord[], expand: CommentExpand[] = [], loaders = this.create()): Promise<Comment[]> {
    const withAuthor = expand.includes(CommentExpand.author)
    const withPost = expand.includes(CommentExpand.post)

    return Promise.all(
      records.map(async (record) =>
        toComment(record, {
          ...(withAuthor && { author: toPublicUser(await loaders.users.load(record.author)) }),
          ...(withPost && { post: toPost(await loaders.posts.load(record.post)) })
        })
      )
    )
  }
}
