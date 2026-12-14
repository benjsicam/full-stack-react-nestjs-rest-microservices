import { ApiProperty, ApiPropertyOptional, ApiSchema } from '@nestjs/swagger'

import { PageInfo } from '../commons/commons.dto'

/**
 * A user as others see it: as the author of a post or comment (`expand=author`). It leaves out the email, which only
 * the account's owner and signed-in users see (see User).
 */
@ApiSchema({ name: 'PublicUser' })
export class PublicUser {
  @ApiProperty({ format: 'uuid' })
  id: string

  @ApiProperty()
  name: string

  @ApiPropertyOptional({ type: 'integer', minimum: 0, nullable: true })
  age?: number | null

  @ApiProperty({ format: 'date-time' })
  createdAt: string

  @ApiProperty({ format: 'date-time' })
  updatedAt: string

  @ApiProperty({ type: 'integer' })
  version: number
}

/**
 * A user as the users service returns it. The password hash is never part of the API: findUnique, which reads through
 * the users service's cache, leaves it out, and the responses are built from these fields only (see toUser).
 */
@ApiSchema({ name: 'User' })
export class User extends PublicUser {
  @ApiProperty({ format: 'email' })
  email: string

  // Only when asked for (login, current-password checks)
  password?: string
}

@ApiSchema({ name: 'UsersPage' })
export class UsersPage {
  @ApiProperty({ type: () => [PublicUser] })
  data: PublicUser[]

  @ApiProperty({ type: () => PageInfo })
  pageInfo: PageInfo
}

/** A user of the users service, as the API shows it to the account's owner and signed-in users. */
export const toUser = ({ id, name, email, age, createdAt, updatedAt, version }: User): User => ({ id, name, email, age: age ?? null, createdAt, updatedAt, version })

/** A user of the users service, as the API shows it to anyone (see PublicUser). */
export const toPublicUser = ({ id, name, age, createdAt, updatedAt, version }: User): PublicUser => ({ id, name, age: age ?? null, createdAt, updatedAt, version })
