import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { NestFastifyApplication } from '@nestjs/platform-fastify'

import { startApp } from '../testing/app'
import { createOpenApiDocument } from './openapi'

/**
 * The OpenAPI document is code first, built from the decorated controllers and classes when the gateway starts. It is
 * kept in api-gateway/openapi.json, where clients (the web app's openapi-typescript) read it: this test fails when
 * the file no longer matches the code. Update it with `npm run openapi:update`.
 */
describe('OpenAPI document', () => {
  let app: NestFastifyApplication

  beforeAll(async () => {
    ;({ app } = await startApp())
  })

  afterAll(async () => {
    await app.close()
  })

  it('matches openapi.json', async () => {
    await expect(`${JSON.stringify(createOpenApiDocument(app), null, 2)}\n`).toMatchFileSnapshot('../../openapi.json')
  })
})
