import { applyDecorators, BadRequestException } from '@nestjs/common'
import { ApiExtraModels, ApiPropertyOptions, ApiPropertyOptional, ApiQuery, getSchemaPath } from '@nestjs/swagger'
import { ClassConstructor, plainToInstance, Transform, Type } from 'class-transformer'
import { IsArray, IsBoolean, IsEnum, IsInt, IsISO8601, IsObject, IsOptional, IsString, IsUUID, Min, ValidateNested } from 'class-validator'

import { ERROR_MESSAGES } from '../http/errors'

// Decorators that describe a property once, for both the OpenAPI document (@nestjs/swagger) and the validation of
// requests (class-validator): the classes are the single source of truth of the API's shapes.

type Options = Omit<ApiPropertyOptions, 'type' | 'isArray' | 'required'>

const each = (isArray: boolean) => ({ each: isArray })

export const OptionalString = (options: Options = {}, isArray = false): PropertyDecorator =>
  applyDecorators(ApiPropertyOptional({ ...options, type: String, isArray }), IsOptional(), IsString(each(isArray)))

export const OptionalUuid = (options: Options = {}, isArray = false): PropertyDecorator =>
  applyDecorators(ApiPropertyOptional({ ...options, type: String, format: 'uuid', isArray }), IsOptional(), IsUUID('all', each(isArray)))

export const OptionalInt = (options: Options = {}, isArray = false): PropertyDecorator =>
  applyDecorators(ApiPropertyOptional({ ...options, type: 'integer', isArray }), IsOptional(), IsInt(each(isArray)))

export const OptionalDateTime = (options: Options = {}, isArray = false): PropertyDecorator =>
  applyDecorators(ApiPropertyOptional({ ...options, type: String, format: 'date-time', isArray }), IsOptional(), IsISO8601({ strict: true }, each(isArray)))

export const OptionalBoolean = (options: Options = {}): PropertyDecorator => applyDecorators(ApiPropertyOptional({ ...options, type: Boolean }), IsOptional(), IsBoolean())

export const OptionalEnum = (enumType: object, enumName: string, options: Options = {}): PropertyDecorator =>
  applyDecorators(ApiPropertyOptional({ ...options, enum: enumType, enumName }), IsOptional(), IsEnum(enumType))

/** A nested object (or list of them) of another class, validated as one. `type` is lazy, so a class can nest itself. */
export const OptionalNested = (type: () => ClassConstructor<unknown>, options: Options = {}, isArray = false): PropertyDecorator =>
  // @nestjs/swagger tells a lazy type by its name, which only a function defined as a `type` property has
  applyDecorators(ApiPropertyOptional({ ...options, type: () => type(), isArray }), IsOptional(), ValidateNested(each(isArray)), Type(type))

/** An unsigned integer that comes from the query string, where every value is a string. */
export const OptionalQueryInt = (options: Options & { minimum?: number; maximum?: number } = {}): PropertyDecorator =>
  applyDecorators(
    ApiPropertyOptional({ ...options, type: 'integer' }),
    IsOptional(),
    Transform(({ value }) => (typeof value === 'string' && /^-?\d+$/.test(value) ? Number(value) : value)),
    IsInt(),
    Min(options.minimum ?? 0)
  )

/** A list of a query string parameter: repeated (`expand=a&expand=b`) or comma-separated (`expand=a,b`). */
export const toList = ({ value }: { value: unknown }): unknown => (typeof value === 'string' ? value.split(',').filter(Boolean) : value)

/** How deep a filter of the query string may nest (each AND, OR, NOT and filter object is a level). */
export const MAX_JSON_DEPTH = 10

const depthOf = (value: unknown): number => (value !== null && typeof value === 'object' ? 1 + Math.max(0, ...Object.values(value).map(depthOf)) : 0)

/**
 * A query string parameter that holds JSON, such as `where` and `orderBy`: parsed, bounded in depth, and turned into
 * instances of `type` so that ValidationPipe validates them like a body.
 */
export const JsonQueryParam = (name: string, type: () => ClassConstructor<unknown>, isArray = false): PropertyDecorator =>
  applyDecorators(
    Transform(({ value }) => {
      if (typeof value !== 'string') throw new BadRequestException([ERROR_MESSAGES.INVALID_JSON(name)])

      let parsed: unknown

      try {
        parsed = JSON.parse(value)
      } catch {
        throw new BadRequestException([ERROR_MESSAGES.INVALID_JSON(name)])
      }

      if (depthOf(parsed) > MAX_JSON_DEPTH) throw new BadRequestException([ERROR_MESSAGES.TOO_DEEP(name, MAX_JSON_DEPTH)])

      return parsed !== null && typeof parsed === 'object' ? plainToInstance(type(), parsed) : parsed
    }),
    IsOptional(),
    ...(isArray ? [IsArray()] : [IsObject()]),
    ValidateNested(each(isArray))
  )

/**
 * Documents a JSON query string parameter (see JsonQueryParam): OpenAPI describes it as `content: application/json`
 * with the schema of its class, which clients (such as openapi-fetch) serialize with JSON.stringify.
 */
export const ApiJsonQuery = (name: string, type: ClassConstructor<unknown>, description: string, isArray = false): MethodDecorator =>
  applyDecorators(
    ApiExtraModels(type),
    ApiQuery({
      name,
      required: false,
      description,
      content: { 'application/json': { schema: isArray ? { type: 'array', items: { $ref: getSchemaPath(type) } } : { $ref: getSchemaPath(type) } } }
    })
  )
