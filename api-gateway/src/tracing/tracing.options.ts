import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { Attributes } from '@opentelemetry/api'
import { AlwaysOffSampler, AlwaysOnSampler, ParentBasedSampler, Sampler, TraceIdRatioBasedSampler } from '@opentelemetry/sdk-trace'
import { ATTR_DEPLOYMENT_ENVIRONMENT_NAME, ATTR_SERVICE_NAME, ATTR_SERVICE_NAMESPACE, ATTR_SERVICE_VERSION } from '@opentelemetry/semantic-conventions'

import { SERVICE_NAME } from '../commons/service.constants'
import { LIVENESS_PATH, READINESS_PATH } from '../health/health.constants'

// This module and tracing.ts run before the instrumented libraries are loaded (see instrument.ts): they must not import
// Nest, gRPC, ioredis or pino, directly or through another module of the gateway

export type Env = Record<string, string | undefined>

/** The service.namespace of every service of the application, which groups them in a trace viewer. */
export const SERVICE_NAMESPACE = 'react-nestjs-rest-microservices'

/** The attribute that carries the request id (X-Request-Id) on the spans of a request, to go from a trace to its logs and back. */
export const ATTR_REQUEST_ID = 'app.request.id'

/**
 * The OpenTelemetry settings that differ from the SDK's defaults unless the environment sets them: no log or metric
 * exporters, because the logs go to stdout, where the platform collects them with their trace and span ids, and
 * metrics are not collected yet. OTEL_LOGS_EXPORTER=otlp or OTEL_METRICS_EXPORTER=otlp turns them on.
 */
export const OTEL_DEFAULTS: Env = {
  OTEL_LOGS_EXPORTER: 'none',
  OTEL_METRICS_EXPORTER: 'none'
}

/** Sets the OTEL_DEFAULTS that the environment leaves unset, in place: the SDK reads them from process.env. */
export const applyOtelDefaults = (env: Env): Env => {
  for (const [name, value] of Object.entries(OTEL_DEFAULTS)) if (!env[name]?.trim()) env[name] = value

  return env
}

/** Whether OTEL_SDK_DISABLED turns tracing off, as the SDK reads it. */
export const isTracingDisabled = (env: Env): boolean => env.OTEL_SDK_DISABLED?.trim().toLowerCase() === 'true'

/** The version in the package's package.json, or "unknown". */
export const packageVersion = (path = join(__dirname, '..', '..', 'package.json')): string => {
  try {
    return JSON.parse(readFileSync(path, 'utf8')).version ?? 'unknown'
  } catch {
    return 'unknown'
  }
}

/**
 * What the spans of the service say about it: its name and namespace, its version (SERVICE_VERSION, which the image
 * build sets to its commit, else the package's), and the environment it runs in (DEPLOYMENT_ENVIRONMENT, else
 * NODE_ENV). OTEL_SERVICE_NAME and OTEL_RESOURCE_ATTRIBUTES take precedence over all of them.
 */
export const resourceAttributes = (env: Env): Attributes => ({
  [ATTR_SERVICE_NAME]: SERVICE_NAME,
  [ATTR_SERVICE_NAMESPACE]: SERVICE_NAMESPACE,
  [ATTR_SERVICE_VERSION]: env.SERVICE_VERSION?.trim() || packageVersion(),
  [ATTR_DEPLOYMENT_ENVIRONMENT_NAME]: env.DEPLOYMENT_ENVIRONMENT?.trim() || env.NODE_ENV?.trim() || 'development'
})

/** OTEL_TRACES_SAMPLER_ARG, the ratio of traces to sample, if it is a number from 0 to 1, or 1. */
export const samplerRatio = (value?: string): number => {
  const ratio = Number(value)

  return value?.trim() && ratio >= 0 && ratio <= 1 ? ratio : 1
}

/**
 * The sampler that OTEL_TRACES_SAMPLER and OTEL_TRACES_SAMPLER_ARG name, as the specification defines them, or
 * parentbased_always_on. The parent-based samplers follow the decision of the caller, so that a trace is kept or
 * dropped as a whole across the services: the ratio applies where a trace starts, at the gateway.
 */
export const configuredSampler = (env: Env): Sampler => {
  const ratio = samplerRatio(env.OTEL_TRACES_SAMPLER_ARG)

  switch (env.OTEL_TRACES_SAMPLER?.trim().toLowerCase()) {
    case 'always_on':
      return new AlwaysOnSampler()
    case 'always_off':
      return new AlwaysOffSampler()
    case 'traceidratio':
      return new TraceIdRatioBasedSampler(ratio)
    case 'parentbased_always_off':
      return new ParentBasedSampler({ root: new AlwaysOffSampler() })
    case 'parentbased_traceidratio':
      return new ParentBasedSampler({ root: new TraceIdRatioBasedSampler(ratio) })
    default:
      return new ParentBasedSampler({ root: new AlwaysOnSampler() })
  }
}

/** The paths that the probes call every few seconds, which are not traced (nor are the calls they make). */
export const UNTRACED_PATHS = [`/${LIVENESS_PATH}`, `/${READINESS_PATH}`]

/** Whether a request to this URL is a probe's, and so is not traced. */
export const isUntracedRequest = (url = ''): boolean => UNTRACED_PATHS.includes(url.split('?')[0])
