import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest'

import { ClientGrpcProxy } from '@nestjs/microservices'
import { of } from 'rxjs'

import { currentRequestId, requestContext } from '../logging/request-context'
import { DataLoaders, MAX_BATCH_SIZE } from './data-loaders'
import { PostExpand } from '../posts/post.inputs'
import { CommentExpand } from '../comments/comment.inputs'

const pageOf = (...nodes: { id: string }[]) => ({ edges: nodes.map((node) => ({ node, cursor: node.id })), pageInfo: {} })

const record = { createdAt: 'then', updatedAt: 'now', version: 0 }

describe('DataLoaders', () => {
  let users: { findMany: Mock }
  let posts: { findMany: Mock }
  let loaders: DataLoaders

  const client = (service: unknown) => ({ getService: () => service }) as unknown as ClientGrpcProxy

  beforeEach(() => {
    // Answers with the records whose ids were asked for, as the services do, in their own order
    const byIds = (fields: Record<string, unknown>) =>
      vi.fn(({ where }) =>
        of(
          pageOf(
            ...JSON.parse(where)
              .id.in.filter((id: string) => id !== 'missing')
              .reverse()
              .map((id: string) => ({ id, ...fields, ...record }))
          )
        )
      )

    users = { findMany: byIds({ name: 'Someone', email: 'someone@example.com' }) }
    posts = { findMany: byIds({ title: 'A post', body: 'Body', published: true, author: 'u1' }) }
    loaders = new DataLoaders(client(users), client(posts))
    loaders.onModuleInit()
  })

  describe('by id', () => {
    it('loads the records of a batch with one findMany, in the order of the ids', async () => {
      const response = loaders.create()

      await expect(Promise.all(['a', 'b', 'a', 'c'].map((id) => response.users.load(id).then(({ id }) => id)))).resolves.toEqual(['a', 'b', 'a', 'c'])

      expect(users.findMany).toHaveBeenCalledTimes(1)
      expect(users.findMany).toHaveBeenCalledWith({ where: JSON.stringify({ id: { in: ['a', 'b', 'c'] } }), take: 3 })
    })

    it('fails only the loads of records that do not exist, with NOT_FOUND', async () => {
      const response = loaders.create()
      const [found, missing] = await Promise.allSettled([response.posts.load('a'), response.posts.load('missing')])

      expect(found).toEqual({ status: 'fulfilled', value: expect.objectContaining({ id: 'a' }) })
      expect(missing).toMatchObject({ status: 'rejected', reason: { message: 'Record not found.', code: 'NOT_FOUND' } })
    })

    it(`loads at most ${MAX_BATCH_SIZE} records per call`, async () => {
      const response = loaders.create()
      const ids = Array.from({ length: MAX_BATCH_SIZE + 1 }, (_, index) => `user-${index}`)

      await Promise.all(ids.map((id) => response.users.load(id)))

      expect(users.findMany.mock.calls.map(([{ take }]) => take)).toEqual([MAX_BATCH_SIZE, 1])
    })

    it('calls the service with the id of the request that loads', async () => {
      const seen: (string | undefined)[] = []

      users.findMany.mockImplementation(({ where }) => {
        seen.push(currentRequestId())

        return of(pageOf(...JSON.parse(where).id.in.map((id: string) => ({ id }))))
      })

      await requestContext.run({ requestId: 'request-1' }, () => loaders.create().users.load('a'))

      expect(seen).toEqual(['request-1'])
    })

    it('never shares what one response loaded with another', () => {
      expect(loaders.create()).not.toBe(loaders.create())
    })
  })

  describe('expand', () => {
    const post = { id: 'p1', title: 'Hello', body: 'World', published: true, author: 'u1', ...record }
    const comment = { id: 'c1', text: 'Nice', author: 'u2', post: 'p1', ...record }

    it('answers posts with their author ids only, without expand', async () => {
      await expect(loaders.posts([post])).resolves.toEqual([{ id: 'p1', title: 'Hello', body: 'World', published: true, authorId: 'u1', ...record }])
      expect(users.findMany).not.toHaveBeenCalled()
    })

    it('embeds the authors of posts, without their emails', async () => {
      const [expanded] = await loaders.posts([post], [PostExpand.author])

      expect(expanded.author).toEqual({ id: 'u1', name: 'Someone', age: null, ...record })
    })

    it('embeds the authors and posts of comments, loading each kind once', async () => {
      const expanded = await loaders.comments([comment, { ...comment, id: 'c2', author: 'u3' }], [CommentExpand.author, CommentExpand.post])

      expect(expanded.map(({ authorId, author, postId, post }) => [authorId, author.id, postId, post.id, post.authorId])).toEqual([
        ['u2', 'u2', 'p1', 'p1', 'u1'],
        ['u3', 'u3', 'p1', 'p1', 'u1']
      ])
      expect(users.findMany).toHaveBeenCalledTimes(1)
      expect(posts.findMany).toHaveBeenCalledTimes(1)
    })

    it('answers comments with their ids only, without expand', async () => {
      await expect(loaders.comments([comment])).resolves.toEqual([{ id: 'c1', text: 'Nice', authorId: 'u2', postId: 'p1', ...record }])
    })
  })
})
