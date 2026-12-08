import type { UsagePool, UsageSummary } from '#domain/Vltra'
import { layer } from '@effect/vitest'
import { Effect, Layer } from 'effect'
import { HtmlLocator, HtmlPlay } from 'effect/ui/html/testing'
import { TestGlobalEvents, TestHtmlHost } from 'effect/ui/html/testing'
import { Locator, TestHost } from 'effect/ui/testing'
import { UsageLine } from './UsageLine.ts'

// The desktop header's usage line (the Next app's `vltra-header.test.tsx` "usage line").

const hour = 60 * 60 * 1000

const usage: UsageSummary = {
  pools: [
    {
      provider: 'anthropic',
      name: 'Claude',
      reading: { left: 45, capacity: 100 },
      resetAt: 5 * 24 * hour,
      stale: false,
      activeAccounts: ['me@x.com'],
      loggedOutAccounts: [],
      windows: [
        { account: 'me@x.com', label: '5-hour', left: 89, resetsAt: 3 * hour },
        { account: 'me@x.com', label: 'Weekly', left: 45, resetsAt: 5 * 24 * hour }
      ]
    },
    {
      provider: 'codex',
      name: 'Codex',
      // 15% of 200% is 7.5% of the pool: low.
      reading: { left: 15, capacity: 200 },
      stale: false,
      // No resets known: on the tie, b (the account the proxy routes Codex to) comes first.
      activeAccounts: ['b@x.com'],
      loggedOutAccounts: [],
      windows: [
        { account: 'b@x.com', label: 'Weekly', left: 15 },
        { account: 'a@x.com', label: 'Weekly', left: 0 }
      ]
    },
    {
      provider: 'opencode-go',
      name: 'Go',
      reading: undefined,
      stale: true,
      activeAccounts: [],
      loggedOutAccounts: [],
      windows: []
    }
  ]
}

const line = HtmlLocator.label('Usage left')

const popup = Locator.and(Locator.attr('data-slot', 'tooltip-content'), Locator.attr('data-open'))

const region = (name: string) => HtmlLocator.role('region', { name })

const within = (container: Locator.Locator, locator: Locator.Locator) =>
  Locator.inside(container, locator)

const platform = Layer.mergeAll(TestGlobalEvents.layer, TestHtmlHost.layer()).pipe(
  Layer.provideMerge(TestHost.layer())
)

layer(platform, { buildPerTest: true })('UsageLine', it => {
  it.effect("reads each pool's % left and first reset, a low one in red", () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(UsageLine, { usage, now: 0 })

      yield* play.expect(line).toHaveText('Claude 45% 5d · Codex 15% · Go –')
      yield* play
        .expect(within(line, Locator.text('45%', { exact: true })))
        .toHaveAttribute('class', 'text-foreground')
      yield* play
        .expect(within(line, Locator.text('15%', { exact: true })))
        .toHaveAttribute('class', 'text-destructive')
    })
  )

  it.effect("shows a pool's accounts on hover, the routed one first, each window a bar", () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(UsageLine, { usage, now: 0 })

      yield* play.expect(region('b@x.com')).toBeAbsent()
      yield* play.focus(HtmlLocator.role('button', { name: /Codex/ }))

      yield* play.expect(Locator.text('15% of 200% left')).toExist()
      yield* play
        .expect(within(region('b@x.com'), HtmlLocator.role('heading')))
        .toHaveText('b@x.comactive')
      yield* play
        .expect(within(region('b@x.com'), HtmlLocator.role('meter', { name: 'Weekly' })))
        .toHaveAttribute('aria-valuenow', '15')
      yield* play
        .expect(within(region('b@x.com'), Locator.text('15% left', { exact: true })))
        .toHaveAttribute('class', false)
      yield* play
        .expect(within(region('a@x.com'), HtmlLocator.role('heading')))
        .toHaveText('a@x.com')
      yield* play
        .expect(within(region('a@x.com'), Locator.text('0% left', { exact: true })))
        .toHaveAttribute('class', 'text-destructive')
      yield* play.expect(popup).toHaveText(/b@x\.com.*a@x\.com/)

      yield* play.blur(HtmlLocator.role('button', { name: /Codex/ }))
      yield* play.expect(region('b@x.com')).toBeAbsent()
    })
  )

  it.effect('flags logged-out accounts in red, on the line and in the details', () =>
    Effect.gen(function* () {
      const claude: UsagePool = {
        provider: 'anthropic',
        name: 'Claude',
        reading: { left: 78, capacity: 100 },
        resetAt: 4 * 24 * hour,
        stale: false,
        activeAccounts: ['me@x.com'],
        loggedOutAccounts: ['gone@x.com'],
        windows: [
          { account: 'me@x.com', label: 'Weekly', left: 78 },
          { account: 'gone@x.com', label: 'Weekly', left: 90 }
        ]
      }

      const play = yield* HtmlPlay.make(UsageLine, { usage: { pools: [claude] }, now: 0 })

      yield* play.expect(line).toHaveText('Claude 78% 4d (1 logged out)')
      yield* play
        .expect(within(line, Locator.text('(1 logged out)')))
        .toHaveAttribute('class', 'text-destructive')

      yield* play.focus(HtmlLocator.role('button', { name: /Claude/ }))

      yield* play
        .expect(within(region('gone@x.com'), HtmlLocator.role('heading')))
        .toHaveText('gone@x.comlogged out')
      yield* play
        .expect(within(region('gone@x.com'), Locator.text('logged out', { exact: true })))
        .toHaveAttribute('class', /text-destructive/)
      yield* play
        .expect(within(region('me@x.com'), HtmlLocator.role('heading')))
        .toHaveText('me@x.comactive')
      yield* play.expect(popup).toHaveText(/me@x\.com.*gone@x\.com/)
    })
  )

  it.effect('names each window with its time to reset, and says when a pool has no reading', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(UsageLine, { usage, now: 0 })

      yield* play.focus(HtmlLocator.role('button', { name: /Claude/ }))
      yield* play.expect(popup).toHaveText(/5-hour3h89% left.*Weekly5d45% left/)

      yield* play.blur(HtmlLocator.role('button', { name: /Claude/ }))
      yield* play.focus(HtmlLocator.role('button', { name: /Go/ }))
      yield* play.expect(Locator.text('unavailable (last reading)')).toExist()
    })
  )
})
