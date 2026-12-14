import { Observable } from 'rxjs'
import { Metadata } from '@grpc/grpc-js'

import { IBatchQuery, IConnection, IId, IQuery, ICount } from '../commons/commons.interface'
import { PostRecord } from './post.model'
import { PostDto } from './post.dto'

interface UpdatePostInput {
  id: string
  data: PostDto
}

export interface IPostsService {
  findMany(query: IQuery, metadata?: Metadata): Observable<IConnection<PostRecord>>
  findManyBatch(batch: IBatchQuery, metadata?: Metadata): Observable<{ results: IConnection<PostRecord>[] }>
  findUnique(id: IId, metadata?: Metadata): Observable<PostRecord>
  findFirst(query: IQuery, metadata?: Metadata): Observable<PostRecord>
  count(query: IQuery, metadata?: Metadata): Observable<ICount>
  create(input: PostDto, metadata?: Metadata): Observable<PostRecord>
  update(input: UpdatePostInput, metadata?: Metadata): Observable<PostRecord>
  deleteMany(query: IQuery, metadata?: Metadata): Observable<ICount>
}
