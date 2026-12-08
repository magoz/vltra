import { busyCi, quietCi } from '#domain/testing/CiFixtures'
import { layer } from '@effect/vitest'
import { Effect, Layer } from 'effect'
import { TestClock } from 'effect/testing'
import { HtmlLocator, HtmlPlay } from 'effect/ui/html/testing'
import { TestGlobalEvents, TestHtmlHost } from 'effect/ui/html/testing'
import { Locator, TestHost } from 'effect/ui/testing'
import { CiIndicator } from './CiIndicator.ts'

// The box's CI in the desktop header: the reading, and the popover a press or the mouse opens,
// both in the host load's look.

const reading = HtmlLocator.role('button', { name: /^CI:/ })

const popup = HtmlLocator.role('dialog', { name: 'CI' })

const region = (name: string | RegExp) => HtmlLocator.role('region', { name })

const within = (container: Locator.Locator, locator: Locator.Locator) =>
  Locator.inside(container, locator)

/** No boxes, pills or underlines: what the host load's reading and panel never draw. */
const foreign = [
  Locator.className('border'),
  Locator.className('rounded-md'),
  Locator.className('underline'),
  Locator.className('hover:underline')
]

const noneOf = (
  play: {
    readonly expect: (locator: Locator.Locator) => {
      toBeAbsent: () => Effect.Effect<void, unknown>
    }
  },
  container: Locator.Locator
) => Effect.forEach(foreign, locator => play.expect(within(container, locator)).toBeAbsent())

const platform = Layer.mergeAll(TestGlobalEvents.layer, TestHtmlHost.layer()).pipe(
  Layer.provideMerge(TestHost.layer())
)

layer(platform, { buildPerTest: true })('CiIndicator', it => {
  it.effect('reads as the host load does: CI, the counts in ink; CI red after a failure', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(CiIndicator, { ci: busyCi })

      yield* play
        .expect(reading)
        .toHaveAttribute('aria-label', 'CI: 3 running, 3 waiting, last run failed')
      yield* play.expect(reading).toHaveText('CI 3 · 3')
      yield* play
        .expect(within(reading, Locator.text('CI', { exact: true })))
        .toHaveAttribute('class', 'text-destructive')
      yield* play.expect(within(reading, Locator.text('3', { exact: true }))).toHaveCount(2)
      // The muted line the button sits in, as the host load's.
      yield* play
        .expect(Locator.and(Locator.tag('p'), Locator.className('text-xs')))
        .toHaveAttribute('class', 'text-muted-foreground shrink-0 text-xs')
      yield* noneOf(play, reading)

      const idle = yield* HtmlPlay.make(CiIndicator, { ci: quietCi })

      yield* idle.expect(reading).toHaveAttribute('aria-label', 'CI: idle')
      yield* idle.expect(reading).toHaveText('CI idle')
      yield* idle.expect(within(reading, Locator.className('text-foreground'))).toBeAbsent()
    })
  )

  it.effect('a press opens it as a dialog, a second closes it; the mouse resting opens it', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(CiIndicator, { ci: busyCi })

      yield* play.expect(reading).toHaveAttribute('aria-haspopup', 'dialog')
      yield* play.click(reading)
      yield* play.expect(popup).toExist()
      yield* play.expect(reading).toHaveAttribute('aria-expanded', 'true')
      // The focus moving in is a mount's (a browser's): checked there, not in this host.
      // Its links are reachable: the first run's.
      yield* play
        .expect(Locator.attr('href', 'https://github.com/magoz/o-o/actions/runs/101'))
        .toExist()

      // A second press closes it (Escape and a press outside are the browser's mounts').
      yield* play.click(reading)
      yield* play.expect(popup).toBeAbsent()

      yield* play.fire(reading, 'pointerenter', { pointerType: 'mouse' })
      yield* TestClock.adjust('100 millis')
      yield* play.expect(popup).toExist()
    })
  )

  it.effect('shows running with its jobs, waiting, the queue, the box, the failure', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(CiIndicator, { ci: busyCi })

      yield* play.click(reading)

      // The host panel's header: the name, then its facts.
      yield* play.expect(popup).toHaveText(/^CIslots 9\/16 · full 2\/2 · light 1\/1/)
      yield* noneOf(play, popup)
      yield* play
        .expect(
          within(
            region('Running'),
            Locator.attr('href', 'https://github.com/magoz/o-o/actions/runs/101')
          )
        )
        .toHaveText('o-o gate/pr-820 · #820 Schedules')
      // Each run, its time, its jobs: a glyph and the name each, the state for the screen reader.
      yield* play
        .expect(region('Running'))
        .toHaveText(
          /^Running3o-o gate\/pr-820 · #820 Schedules3mstatic successunit runningdb successe2e chromium running.*queued.*#64 · Parcel import from GeoPackage5m.*e2e failure.*#831 · light · Agents list virtualization1mfast running/
        )
      yield* play
        .expect(within(region('Running'), Locator.attr('title', 'unit (all): running')))
        .toHaveAttribute('class', /text-foreground/)
      yield* play
        .expect(region('Waiting'))
        .toHaveText(
          /^Waiting3 · oldest firsto-o push main · Inbox filters \(#827\)18mprata #212 · Ledger export to CSV12mo-o gate\/pr-828 · #828 Dropbox follow-up6m/
        )
      yield* play
        .expect(region('o-o merge queue'))
        .toHaveText(
          /4 PRs#820 Schedulesgate 3m#828 Dropbox follow-upwaiting 6m#830 Kitwaiting 4m\+2 more: #827, #825/
        )
      yield* play
        .expect(region('Box'))
        .toHaveText('Boxpressure 10s · 1m · 5mcpu9.4% · 12% · 18%memory0.4% · 6.1% · 7.7%swap18 GB')
      // Memory past the load rule's 5%: red.
      yield* play
        .expect(within(region('Box'), Locator.text('0.4% · 6.1% · 7.7%')))
        .toHaveAttribute('class', /text-destructive/)
      yield* play
        .expect(region('Last failure'))
        .toHaveText(
          /o-o #829 · Browser run timeoutse2e \(chromium\)e2e\/browser-run-runner\.chromium\.test\.ts:88 › stops waiting when a navigation endsexpected 5054 to be less than 5000/
        )
      yield* play
        .expect(within(region('Last failure'), HtmlLocator.role('link')))
        .toHaveAttribute('href', 'https://github.com/magoz/o-o/actions/runs/99')
    })
  )

  it.effect('says when nothing runs, and leaves out what it does not have', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(CiIndicator, {
        ci: { ...quietCi, polledAt: quietCi.at - 3 * 60_000 }
      })

      yield* play.click(reading)

      yield* play.expect(Locator.text('minter polled 3m ago')).toExist()
      yield* play.expect(region('Running')).toHaveText('Running0Nothing running')
      yield* play.expect(region('Waiting')).toBeAbsent()
      yield* play.expect(region(/merge queue/)).toBeAbsent()
      yield* play.expect(region('Last failure')).toBeAbsent()
    })
  )
})
