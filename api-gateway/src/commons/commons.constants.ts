/** The injection token of the event bus that carries live events (new posts and comments) between gateway replicas. */
export const EVENT_BUS = 'EventBus'

/** The most records one page of a list returns. Without `first` or `last`, the microservices return 25. */
export const MAX_PAGE_SIZE = 100
