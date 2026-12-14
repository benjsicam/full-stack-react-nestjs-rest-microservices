/** An open text/event-stream response, read one event at a time. */
export interface EventStreamReader {
  response: Response
  /** The next event (comments and the retry field are skipped), with its data parsed as JSON. */
  next(timeoutMs?: number): Promise<{ event: string; data: unknown }>
  close(): void
}

/** Opens a stream of Server-Sent Events, as EventSource would, and reads its events as they come. */
export const openEventStream = async (url: string, headers: Record<string, string> = {}): Promise<EventStreamReader> => {
  const controller = new AbortController()
  const response = await fetch(url, { headers: { accept: 'text/event-stream', ...headers }, signal: controller.signal })
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
  let buffer = ''

  const next = async (timeoutMs = 2000): Promise<{ event: string; data: unknown }> => {
    const deadline = Date.now() + timeoutMs

    for (;;) {
      const end = buffer.indexOf('\n\n')

      if (end >= 0) {
        const block = buffer.slice(0, end)

        buffer = buffer.slice(end + 2)

        const fields = Object.fromEntries(
          block
            .split('\n')
            .filter((line) => line && !line.startsWith(':'))
            .map((line) => [line.slice(0, line.indexOf(':')), line.slice(line.indexOf(':') + 1).trimStart()])
        )

        if (fields.event) return { event: fields.event, data: JSON.parse(fields.data) }

        continue
      }

      const timeout = new Promise<never>((_, reject) => setTimeout(() => reject(new Error('No event in time')), Math.max(0, deadline - Date.now())))
      const { value, done } = await Promise.race([reader.read(), timeout])

      if (done) throw new Error('The stream ended')

      buffer += value
    }
  }

  return { response, next, close: () => controller.abort() }
}
