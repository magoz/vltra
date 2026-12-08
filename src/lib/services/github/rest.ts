// `gh api -i <path>`'s output (the status line, the headers, a blank line, the body), for the
// conditional REST reads (`GitHub.rest`): an unchanged answer (304) costs no rate limit.

/** One REST answer as `gh api -i` prints it. */
export type RestAnswer = {
  readonly status: number
  /** The answer's `ETag`, to ask with next time (`If-None-Match`); absent when none. */
  readonly etag: string | undefined
  /** `x-ratelimit-remaining`, `x-ratelimit-reset` (unix s) and `retry-after` (s), when sent. */
  readonly remaining: number | undefined
  readonly reset: number | undefined
  readonly retryAfter: number | undefined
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

  const header = (name: string) =>
    headers
      .map(line => new RegExp(`^${name}:\\s*(.+)$`, 'i').exec(line)?.[1]?.trim())
      .find(value => value !== undefined && value !== '')

  const number = (name: string) => {
    const text = header(name)
    const value = Number(text)

    return text !== undefined && Number.isFinite(value) ? value : undefined
  }

  return {
    status,
    etag: header('etag'),
    remaining: number('x-ratelimit-remaining'),
    reset: number('x-ratelimit-reset'),
    retryAfter: number('retry-after'),
    body
  }
}

/** GitHub's own backoff after a refused call: until when, and how long the last one was. */
export type RestBackoff = { readonly until: number; readonly delay: number }

const backoffFloor = 60_000

const backoffCeiling = 15 * 60_000

/**
 * Whether an answer says the rate limit refused it: a 429, or a 403 with the limit spent or a
 * `retry-after` (a 403 without either is a permission, not a limit).
 */
export const isRateLimited = (answer: RestAnswer) =>
  answer.status === 429 ||
  (answer.status === 403 && (answer.remaining === 0 || answer.retryAfter !== undefined))

/**
 * How long to stop asking after a refusal, as the minter backs off: until GitHub's reset when the
 * limit is spent, else its `retry-after`, else a minute doubling to 15 (from the last backoff).
 */
export const restBackoff = (
  answer: RestAnswer,
  now: number,
  last: RestBackoff | undefined
): RestBackoff => {
  if (answer.remaining === 0 && answer.reset !== undefined && answer.reset * 1000 > now) {
    return { until: answer.reset * 1000 + 5000, delay: answer.reset * 1000 + 5000 - now }
  }

  if (answer.retryAfter !== undefined && answer.retryAfter > 0) {
    return { until: now + answer.retryAfter * 1000, delay: answer.retryAfter * 1000 }
  }

  const delay =
    last === undefined
      ? backoffFloor
      : Math.min(backoffCeiling, Math.max(backoffFloor, last.delay * 2))

  return { until: now + delay, delay }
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
