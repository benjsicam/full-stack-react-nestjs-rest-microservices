/** The injection token of the gRPC client of comments-svc. */
export const COMMENTS_SERVICE_CLIENT = 'CommentsServiceClient'

/** The proto package of comments-svc, and its gRPC service. */
export const COMMENT_PACKAGE = 'comment'
export const COMMENTS_SERVICE = 'CommentsService'

/** The event of a new comment: the topic of the event bus, and the name of the stream's events. */
export const COMMENT_ADDED = 'comment-added'
