/**
 * The name of the service: in every log line, and the service.name of its traces. Kept apart from the modules that
 * load Nest or pino, because tracing reads it before they may be loaded (see tracing/instrument.ts).
 */
export const SERVICE_NAME = 'api-gateway'
