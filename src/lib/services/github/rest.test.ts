import { describe, expect, it } from 'vitest'
import { isRateLimited, parseRestAnswer, restBackoff } from '@/lib/services/github/rest'

const answer = (head: string) => {
  const parsed = parseRestAnswer(`${head}\r\n\r\n{}`)

  if (parsed === undefined) throw new Error('unreadable')

  return parsed
}

const spentHead = 'HTTP/2.0 403 Forbidden\r\nX-Ratelimit-Remaining: 0\r\nX-Ratelimit-Reset: 1000600'

describe('rate limits', () => {
  const now = 1_000_000_000

  it('reads the limit headers; a 403 without them is a permission, not a limit', () => {
    const spent = answer(spentHead)

    expect(spent).toMatchObject({ status: 403, remaining: 0, reset: 1_000_600, body: '{}' })
    expect(isRateLimited(spent)).toBe(true)
    expect(isRateLimited(answer('HTTP/2.0 403 Forbidden'))).toBe(false)
    expect(isRateLimited(answer('HTTP/2.0 429 Too Many Requests'))).toBe(true)
  })

  it('backs off until the reset, else the retry-after, else a minute doubling to 15', () => {
    expect(restBackoff(answer(spentHead), now, undefined).until).toBe(1_000_605_000)
    expect(restBackoff(answer('HTTP/2.0 429 x\r\nRetry-After: 30'), now, undefined).until).toBe(
      now + 30_000
    )

    const first = restBackoff(answer('HTTP/2.0 429 x'), now, undefined)
    const second = restBackoff(answer('HTTP/2.0 429 x'), now, first)

    expect([first.delay, second.delay]).toEqual([60_000, 120_000])
    expect(restBackoff(answer('HTTP/2.0 429 x'), now, { until: now, delay: 600_000 }).delay).toBe(
      900_000
    )
  })
})
