import { ApiProperty, ApiPropertyOptional, ApiSchema } from '@nestjs/swagger'

import { PageInfo } from '../commons/commons.dto'
import { PublicUser } from '../users/user.model'

/** A post as the posts service returns it: `author` is the id of its author. */
export interface PostRecord {
  id: string
  title: string
  body: string
  published: boolean
  author: string
  createdAt: string
  updatedAt: string
  version: number
}

@ApiSchema({ name: 'Post' })
export class Post {
  @ApiProperty({ format: 'uuid' })
  id: string

  @ApiProperty()
  title: string

  @ApiProperty()
  body: string

  @ApiProperty({ description: 'Whether the post is out, or still a draft' })
  published: boolean

  @ApiProperty({ format: 'uuid' })
  authorId: string

  @ApiPropertyOptional({ type: () => PublicUser, description: 'The author, with `expand=author`' })
  author?: PublicUser

  @ApiProperty({ format: 'date-time' })
  createdAt: string

  @ApiProperty({ format: 'date-time' })
  updatedAt: string

  @ApiProperty({ type: 'integer' })
  version: number
}

@ApiSchema({ name: 'PostsPage' })
export class PostsPage {
  @ApiProperty({ type: () => [Post] })
  data: Post[]

  @ApiProperty({ type: () => PageInfo })
  pageInfo: PageInfo
}

/** A post of the posts service, as the API shows it, with its author when it was expanded. */
export const toPost = ({ id, title, body, published, author, createdAt, updatedAt, version }: PostRecord, expanded: { author?: PublicUser } = {}): Post => ({
  id,
  title,
  body,
  published,
  authorId: author,
  ...expanded,
  createdAt,
  updatedAt,
  version
})

/** The posts someone may read: the published ones, and their own drafts (a filter in posts-svc's field names). */
export const visibleTo = (viewer?: { id: string }): Record<string, unknown> => (viewer ? { OR: [{ published: true }, { author: viewer.id }] } : { published: true })

/** Whether someone may read a post: a draft is its author's alone. */
export const isVisibleTo = (post: PostRecord, viewer?: { id: string }): boolean => post.published || (viewer !== undefined && post.author === viewer.id)
