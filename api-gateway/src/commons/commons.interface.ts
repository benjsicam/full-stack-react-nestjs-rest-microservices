export interface IId {
  id: string
}

/**
 * The `commons.Query` gRPC message: Prisma query arguments, with `where` and
 * `orderBy` JSON-encoded.
 */
export interface IQuery {
  select?: string[]
  where?: string
  orderBy?: string
  take?: number
  before?: string
  after?: string
}

/**
 * The `commons.BatchQuery` gRPC message: one findMany per value, each with the query's where ANDed with `field` equal
 * to the value.
 */
export interface IBatchQuery {
  query: IQuery
  field: string
  values: string[]
}

export interface ICount {
  count: number
}

/** A page of records, as the findMany of the microservices answers it. */
export interface IConnection<T> {
  edges: { node: T; cursor: string }[]
  pageInfo: {
    startCursor: string
    endCursor: string
    hasNextPage: boolean
    hasPreviousPage: boolean
  }
}

/** A page of records, as the API answers it: the records, and the cursors to the pages around it. */
export interface IPage<T> {
  data: T[]
  pageInfo: IConnection<T>['pageInfo']
}

/** A page of the API, from a page of a microservice and its records as the API shows them. */
export const toPage = <T>({ pageInfo }: IConnection<unknown>, data: T[]): IPage<T> => ({ data, pageInfo })
