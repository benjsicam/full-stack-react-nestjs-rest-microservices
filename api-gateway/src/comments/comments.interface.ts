import { Observable } from 'rxjs'
import { Metadata } from '@grpc/grpc-js'

import { IBatchQuery, IConnection, IId, IQuery, ICount } from '../commons/commons.interface'
import { CommentRecord } from './comment.model'
import { CommentDto } from './comment.dto'

interface IUpdateCommentInput {
  id: string
  data: CommentDto
}

export interface ICommentsService {
  findMany(query: IQuery, metadata?: Metadata): Observable<IConnection<CommentRecord>>
  findManyBatch(batch: IBatchQuery, metadata?: Metadata): Observable<{ results: IConnection<CommentRecord>[] }>
  findUnique(id: IId, metadata?: Metadata): Observable<CommentRecord>
  findFirst(query: IQuery, metadata?: Metadata): Observable<CommentRecord>
  count(query: IQuery, metadata?: Metadata): Observable<ICount>
  create(input: CommentDto, metadata?: Metadata): Observable<CommentRecord>
  update(input: IUpdateCommentInput, metadata?: Metadata): Observable<CommentRecord>
  deleteMany(query: IQuery, metadata?: Metadata): Observable<ICount>
}
