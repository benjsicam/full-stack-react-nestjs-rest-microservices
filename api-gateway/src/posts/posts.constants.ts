/** The injection token of the gRPC client of posts-svc. */
export const POSTS_SERVICE_CLIENT = 'PostsServiceClient'

/** The proto package of posts-svc, and its gRPC service. */
export const POST_PACKAGE = 'post'
export const POSTS_SERVICE = 'PostsService'

/** The event of a published post: the topic of the event bus, and the name of the stream's events. */
export const POST_ADDED = 'post-added'
