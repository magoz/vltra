// `gh api -i <path>`'s output (the status line, the headers, a blank line, the body), for the
// conditional REST reads (`GitHub.rest`): an unchanged answer (304) costs no rate limit.

/** One REST answer as `gh api -i` prints it. */
export type RestAnswer = {
  readonly status: number
  /** The answer's `ETag`, to ask with next time (`If-None-Match`); absent when none. */
  readonly etag: string | undefined
  readonly body: string
}

/**
 * The API paths Vltra reads: `repos/<owner>/<name>/…` with a plain query, nothing that could pass
 * for one of `gh`'s flags or leave the API.
 */
export const isRestPath = (path: string) =>
  /^repos\/[\w.-]+\/[\w.-]+\/[\w./-]+(\?[\w=&.,-]*)?$/.test(path) && !path.includes('..')

/** `HTTP/2.0 304 Not Modified`, then `Name: value` lines, a blank line and the body. */
export const parseRestAnswer = (output: string): RestAnswer | undefined => {
  const text = output.replaceAll('\r\n', '\n')
  const end = text.indexOf('\n\n')
  const head = end === -1 ? text : text.slice(0, end)
  const body = end === -1 ? '' : text.slice(end + 2)
  const [statusLine = '', ...headers] = head.split('\n')
  const status = Number(/^HTTP\/[\d.]+ (\d{3})\b/.exec(statusLine)?.[1])

  if (!Number.isInteger(status)) return undefined

  const etag = headers
    .map(line => /^etag:\s*(.+)$/i.exec(line)?.[1]?.trim())
    .find(value => value !== undefined && value !== '')

  return { status, etag, body }
}

/** The kept answers, at most this many paths (the oldest asked go first). */
export const restCacheSize = 512

/**
 * The answers kept by path: `remember` puts one last (dropping the first past `restCacheSize`).
 * A Map keeps insertion order, so the first key is the least recently answered.
 */
export const remember = <A>(cache: Map<string, A>, path: string, value: A) => {
  cache.delete(path)
  cache.set(path, value)

  for (const key of cache.keys()) {
    if (cache.size <= restCacheSize) break

    cache.delete(key)
  }
}
