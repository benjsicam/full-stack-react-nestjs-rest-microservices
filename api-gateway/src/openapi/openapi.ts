import { INestApplication } from '@nestjs/common'
import { DocumentBuilder, getSchemaPath, OpenAPIObject, SwaggerModule } from '@nestjs/swagger'

import { ErrorResponse } from '../commons/commons.dto'
import { ACCESS_TOKEN_COOKIE, REFRESH_TOKEN_COOKIE } from '../auth/auth.constants'
import { CSRF_HEADER } from '../http/security'

/** Where the gateway serves Swagger UI and the document (as JSON), outside production. */
export const DOCS_PATH = 'docs'
export const OPENAPI_JSON_PATH = `${DOCS_PATH}/openapi.json`

const DESCRIPTION = `The API of the blog: accounts, posts and comments, with live posts and comments over Server-Sent Events.

- **Auth**: log in with \`POST /auth/login\`, which sets HTTP-only \`${ACCESS_TOKEN_COOKIE}\` and \`${REFRESH_TOKEN_COOKIE}\` cookies. On \`401\`, call \`POST /auth/refresh\` once, then retry.
- **CSRF**: a request that changes data (\`POST\`, \`PUT\`, \`PATCH\`, \`DELETE\`) must be JSON (\`content-type: application/json\`) or carry an \`${CSRF_HEADER}\` header.
- **Lists** are paged with cursors (\`first\`/\`after\`, \`last\`/\`before\`, from \`pageInfo\`), and take \`q\` (a search), and \`where\` and \`orderBy\` as JSON that mirror Prisma Client's inputs.
- **Errors** answer with an \`Error\` body: a \`code\` for programs, a \`message\` for people, and for unexpected errors the \`requestId\` to quote (also in every response's \`x-request-id\` header).`

/** The document's own part: the code-first part (paths and schemas) comes from the decorated controllers and classes. */
export const openApiConfig = (): Omit<OpenAPIObject, 'paths'> =>
  new DocumentBuilder()
    .setTitle('REST Blog API')
    .setDescription(DESCRIPTION)
    .setVersion('1.0.0')
    .addCookieAuth(ACCESS_TOKEN_COOKIE, { type: 'apiKey', in: 'cookie', name: ACCESS_TOKEN_COOKIE, description: 'Set by POST /auth/login and POST /auth/refresh' }, ACCESS_TOKEN_COOKIE)
    .addCookieAuth(REFRESH_TOKEN_COOKIE, { type: 'apiKey', in: 'cookie', name: REFRESH_TOKEN_COOKIE, description: 'Set by POST /auth/login and POST /auth/refresh' }, REFRESH_TOKEN_COOKIE)
    .addTag('auth', 'Accounts and sessions')
    .addTag('me', "The signed-in user's account")
    .addTag('users')
    .addTag('posts')
    .addTag('comments')
    .addTag('health', 'Probes')
    .build()

/**
 * The OpenAPI document of the API, built from the code: the routes of the controllers and the classes of their
 * parameters, bodies and responses. Every operation can also answer 500, with an Error.
 */
export const createOpenApiDocument = (app: INestApplication): OpenAPIObject => {
  const document = SwaggerModule.createDocument(app, openApiConfig(), { operationIdFactory: (_controller, method) => method, extraModels: [ErrorResponse] })

  for (const path of Object.values(document.paths)) {
    for (const operation of Object.values(path)) {
      if (typeof operation === 'object' && operation !== null && 'responses' in operation) {
        operation.responses['500'] = {
          description: 'An unexpected error, logged with the requestId (INTERNAL_SERVER_ERROR)',
          content: { 'application/json': { schema: { $ref: getSchemaPath(ErrorResponse) } } }
        }
      }
    }
  }

  return document
}

/** Serves Swagger UI on /docs and the document on /docs/openapi.json. Not in production, where the API is not browsable. */
export const setupOpenApi = (app: INestApplication): void => {
  const document = createOpenApiDocument(app)

  SwaggerModule.setup(DOCS_PATH, app, document, { jsonDocumentUrl: OPENAPI_JSON_PATH, yamlDocumentUrl: `${DOCS_PATH}/openapi.yaml`, swaggerOptions: { withCredentials: true } })
}
