import { describe, expect, it } from '@effect/vitest'
import { Duration, Effect, Option } from 'effect'
import { OpenCodeRequestError } from '@/lib/services/opencode/errors'
import { decodeModelRef, errorMessage } from '@/lib/services/opencode/live-layer'

describe('errorMessage', () => {
  it.live('gives a timeout a message, so the request error can be built', () =>
    Effect.gen(function* () {
      const cause = yield* Effect.flip(Effect.timeout(Effect.never, Duration.millis(1)))

      const error = new OpenCodeRequestError({
        operation: 'session.stats',
        message: errorMessage(cause),
        cause
      })

      expect(error.message).toBe('Timed out')
    })
  )

  it('keeps an error message, and stringifies anything else', () => {
    expect(errorMessage(new Error('socket hang up'))).toBe('socket hang up')
    expect(errorMessage('nope')).toBe('nope')
  })
})

describe('decodeModelRef', () => {
  it('reads provider/model with an optional #variant, the `opencode --model` form', () => {
    expect(decodeModelRef('opencode-go/qwen3.8-flash#none')).toEqual(
      Option.some({ providerID: 'opencode-go', id: 'qwen3.8-flash', variant: 'none' })
    )
    expect(decodeModelRef('subs-codex/gpt-6-astra')).toEqual(
      Option.some({ providerID: 'subs-codex', id: 'gpt-6-astra' })
    )
    // The model id may itself contain `/`.
    expect(decodeModelRef('openrouter/qwen/qwen3#low')).toEqual(
      Option.some({ providerID: 'openrouter', id: 'qwen/qwen3', variant: 'low' })
    )
  })

  it('rejects refs without a provider, a model or a variant after #', () => {
    for (const value of ['qwen3', '/qwen3', 'opencode-go/', 'opencode-go/qwen3#', '#none']) {
      expect(decodeModelRef(value), value).toEqual(Option.none())
    }
  })
})
