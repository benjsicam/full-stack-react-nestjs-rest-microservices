import { isEmpty, isNil } from 'lodash'
import { Injectable } from '@nestjs/common'

import { IQuery } from '../commons/commons.interface'
import { userInputError, ERROR_MESSAGES } from '../http/errors'
import { QueryMode } from '../commons/commons.dto'
import { MAX_PAGE_SIZE } from '../commons/commons.constants'

export { MAX_PAGE_SIZE }

type WhereInput = Record<string, any>

/** One of the `*OrderByInput` objects: field names mapped to `asc` or `desc`. */
type OrderByInput = object

export interface IConnectionArgs {
  first?: number
  last?: number
  before?: string
  after?: string
}

/** The API's names of fields that the microservices name otherwise, such as `authorId` for posts-svc's `author`. */
export type FieldNames = Record<string, string>

/** The logical operators of a where input, whose values are where inputs too. */
const LOGICAL_OPERATORS = ['AND', 'OR', 'NOT']

/**
 * Builds the Prisma query arguments that the gateway sends to the microservices.
 */
@Injectable()
export class QueryUtils {
  /**
   * Renames the fields of a where input (through AND, OR and NOT) from the API's names to the microservice's, such as
   * `{ authorId: { equals: id } }` to `{ author: { equals: id } }`. The filters of the fields are left as they are.
   */
  renameWhere<T extends WhereInput | undefined | null>(where: T, names: FieldNames): T {
    if (isNil(where)) return where

    return Object.fromEntries(
      Object.entries(where).map(([field, value]) => {
        if (LOGICAL_OPERATORS.includes(field)) return [field, Array.isArray(value) ? value.map((clause) => this.renameWhere(clause, names)) : this.renameWhere(value, names)]

        return [names[field] ?? field, value]
      })
    ) as T
  }

  /** Renames the fields of an orderBy list from the API's names to the microservice's (see renameWhere). */
  renameOrderBy(orderBy: OrderByInput[] | undefined | null, names: FieldNames): OrderByInput[] | undefined | null {
    return orderBy?.map((order) => Object.fromEntries(Object.entries(order).map(([field, direction]) => [names[field] ?? field, direction])))
  }

  /**
   * The filter behind the `q` argument: a case-insensitive substring match on one field.
   */
  search(field: string, q?: string): WhereInput | undefined {
    return isEmpty(q) ? undefined : { [field]: { contains: q, mode: QueryMode.insensitive } }
  }

  /**
   * Combines where inputs with AND, skipping empty ones, and encodes the result for gRPC.
   * Scoping conditions (such as the current user's id) stay in force whatever the client's `where` says.
   */
  where(...conditions: (WhereInput | undefined | null)[]): string | undefined {
    const present = conditions.filter((condition) => !isEmpty(condition))

    if (present.length === 0) return undefined

    return JSON.stringify(present.length === 1 ? present[0] : { AND: present })
  }

  /**
   * Encodes an orderBy list for gRPC. Prisma takes one field per object, so
   * `[{ name: asc, age: desc }]` becomes `[{ name: 'asc' }, { age: 'desc' }]`.
   */
  orderBy(orderBy?: OrderByInput[] | null): string | undefined {
    const list = (orderBy || []).flatMap((order) =>
      Object.entries(order)
        .filter(([, direction]) => !isNil(direction))
        .map(([field, direction]) => ({ [field]: direction }))
    )

    return list.length > 0 ? JSON.stringify(list) : undefined
  }

  /**
   * Turns the pagination parameters into a page: `first` records (after `after`), or `last` records before `before`.
   * Parameters of both directions together, or `last` without `before`, are refused rather than ignored.
   */
  page({ first, last, before, after }: IConnectionArgs): Pick<IQuery, 'take' | 'before' | 'after'> {
    for (const size of [first, last]) {
      if (!isNil(size) && (size < 1 || size > MAX_PAGE_SIZE)) throw userInputError(ERROR_MESSAGES.PAGE_SIZE_OUT_OF_RANGE(MAX_PAGE_SIZE))
    }

    const forward = !isNil(first) || !isEmpty(after)
    const backward = !isNil(last) || !isEmpty(before)

    if ((forward && backward) || (!isNil(last) && isEmpty(before))) throw userInputError(ERROR_MESSAGES.PAGE_ARGS_MIXED)

    if (!isEmpty(after)) return { take: first ?? undefined, after }

    if (!isEmpty(before)) return { take: last ?? undefined, before }

    return { take: first ?? undefined }
  }

  /**
   * The arguments of a `findMany` call for a list endpoint.
   */
  findMany(where: (WhereInput | undefined | null)[], orderBy: OrderByInput[] | undefined | null, connection: IConnectionArgs): IQuery {
    return { where: this.where(...where), orderBy: this.orderBy(orderBy), ...this.page(connection) }
  }
}
