import { FastifyCorsOptions } from '@fastify/cors'

/**
 * The header that lets a request that changes data through CSRF prevention when its body is not JSON (it has none,
 * such as a logout). Browsers only add a custom header to a cross-site request after a CORS preflight, which only
 * allowed origins pass.
 */
export const CSRF_HEADER = 'x-csrf-protection'

/** The methods that only read, and so need no CSRF prevention. */
export const SAFE_METHODS = ['GET', 'HEAD', 'OPTIONS']

/** Largest request body the API accepts */
export const BODY_LIMIT = 1024 * 1024

/**
 * The origins (scheme, host and port, e.g. https://app.example.com) other than the gateway's own that browsers may
 * call the API from with the user's cookies, from the comma-separated CORS_ORIGINS. None by default.
 */
export const parseOrigins = (value = ''): string[] =>
  value
    .split(',')
    .map((origin) => origin.trim().replace(/\/+$/, ''))
    .filter(Boolean)

/**
 * Whether a request that changes data may go through CSRF prevention: it is JSON, which a page on another site can
 * only send after a CORS preflight, or it carries the CSRF header, which needs one too. HTML forms send neither.
 */
export const passesCsrfCheck = (method: string, headers: Record<string, string | string[] | undefined>): boolean => {
  if (SAFE_METHODS.includes(method)) return true

  if (headers[CSRF_HEADER] !== undefined) return true

  const contentType = String(headers['content-type'] ?? '')
    .split(';')[0]
    .trim()
    .toLowerCase()

  return contentType === 'application/json'
}

/**
 * The CORS options of the API: credentialed CORS for the allowed origins only. A request from any other origin gets
 * no CORS headers, so that the browser refuses to share the response.
 */
export const corsOptions = (allowedOrigins: string[]): FastifyCorsOptions => ({
  origin: (origin, callback) => callback(null, origin !== undefined && allowedOrigins.includes(origin)),
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
  allowedHeaders: ['content-type', CSRF_HEADER, 'x-request-id', 'last-event-id'],
  exposedHeaders: ['x-request-id', 'retry-after'],
  maxAge: 600
})
