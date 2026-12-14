import { describe, expect, it } from 'vitest'

import { CSRF_HEADER, corsOptions, parseOrigins, passesCsrfCheck } from './security'

describe('security', () => {
  it('reads the allowed origins, ignoring blanks and trailing slashes', () => {
    expect(parseOrigins(' https://a.example/, ,https://b.example:8443 ')).toEqual(['https://a.example', 'https://b.example:8443'])
    expect(parseOrigins()).toEqual([])
  })

  it.each([
    ['GET', {}, true],
    ['HEAD', {}, true],
    ['OPTIONS', {}, true],
    ['POST', { 'content-type': 'application/json' }, true],
    ['PATCH', { 'content-type': 'Application/JSON; charset=utf-8' }, true],
    ['DELETE', { [CSRF_HEADER]: '1' }, true],
    ['POST', {}, false],
    ['POST', { 'content-type': 'text/plain' }, false],
    ['PUT', { 'content-type': 'application/x-www-form-urlencoded' }, false],
    ['DELETE', { 'content-type': 'multipart/form-data; boundary=x' }, false]
  ])('lets %s with %j through CSRF prevention: %s', (method, headers, passes) => {
    expect(passesCsrfCheck(method, headers)).toBe(passes)
  })

  it('gives CORS headers to allowed origins only', () => {
    const { origin } = corsOptions(['https://a.example']) as { origin: (origin: string | undefined, callback: (error: Error | null, allow: boolean) => void) => void }
    const allows = (value?: string) => new Promise((resolve) => origin(value, (_, allow) => resolve(allow)))

    return Promise.all([expect(allows()).resolves.toBe(false), expect(allows('https://evil.example')).resolves.toBe(false), expect(allows('https://a.example')).resolves.toBe(true)])
  })
})
