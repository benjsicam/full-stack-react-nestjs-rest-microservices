/**
 * The routes of the liveness and readiness probes. Kept apart from the controller, because tracing reads them before
 * Nest may be loaded (see tracing/instrument.ts).
 */
export const LIVENESS_PATH = 'healthz'
export const READINESS_PATH = 'readyz'
