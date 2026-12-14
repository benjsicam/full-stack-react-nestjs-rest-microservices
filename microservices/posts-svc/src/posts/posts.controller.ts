import { Controller, Inject } from '@nestjs/common'
import { GrpcMethod, RpcException } from '@nestjs/microservices'
import { Metadata, status } from '@grpc/grpc-js'
import { get, isEmpty } from 'lodash'

import { ICount, Iid, IQuery } from '../commons/commons.interface'
import { IPostsService, IPostUpdateInput } from './posts.interface'
import { IConnection } from '../commons/cursor-pagination.interface'
import { notFound } from '../commons/rpc-errors'
import { toFindManyArgs, toSelect, toWhere } from '../commons/query-args'

import { PostDto } from './post.dto'
import { POSTS_SERVICE } from './posts.constants'
import { RPC_METHODS, USER_METADATA_KEY } from '../commons/grpc.constants'
import { ERROR_MESSAGES } from '../commons/error-messages'

@Controller()
export class PostsController {
  constructor(@Inject(POSTS_SERVICE) private readonly service: IPostsService) {}

  @GrpcMethod(POSTS_SERVICE, RPC_METHODS.FIND_MANY)
  async findMany(query: IQuery): Promise<IConnection<PostDto>> {
    return this.service.findMany(toFindManyArgs(query))
  }

  @GrpcMethod(POSTS_SERVICE, RPC_METHODS.FIND_UNIQUE)
  async findUnique({ id }: Iid): Promise<PostDto> {
    const result = await this.service.findUnique(id)

    if (isEmpty(result)) throw notFound()

    return result
  }

  @GrpcMethod(POSTS_SERVICE, RPC_METHODS.FIND_FIRST)
  async findFirst(query: IQuery): Promise<PostDto> {
    const result = await this.service.findFirst({
      select: toSelect(query.select),
      where: toWhere(query.where)
    })

    if (isEmpty(result)) throw notFound()

    return result
  }

  @GrpcMethod(POSTS_SERVICE, RPC_METHODS.COUNT)
  async count(query: IQuery): Promise<ICount> {
    const count: number = await this.service.count({ where: toWhere(query.where) })

    return { count }
  }

  @GrpcMethod(POSTS_SERVICE, RPC_METHODS.CREATE)
  async create(data: PostDto): Promise<PostDto> {
    return this.service.create(data)
  }

  @GrpcMethod(POSTS_SERVICE, RPC_METHODS.UPDATE)
  async update(input: IPostUpdateInput, metadata: Metadata): Promise<PostDto> {
    const { id, data } = input
    const user: string = get(metadata.getMap(), USER_METADATA_KEY, '').toString()
    const post = await this.service.findUnique(id)

    if (isEmpty(post)) throw notFound()

    if (post.author !== user) throw new RpcException({ code: status.PERMISSION_DENIED, message: ERROR_MESSAGES.NOT_ALLOWED })

    return this.service.update(id, data)
  }

  @GrpcMethod(POSTS_SERVICE, RPC_METHODS.DELETE_MANY)
  async deleteMany(query: IQuery): Promise<ICount> {
    const count: number = await this.service.deleteMany({ where: toWhere(query.where) })

    return { count }
  }
}
