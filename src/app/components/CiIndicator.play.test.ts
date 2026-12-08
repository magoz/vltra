import { busyCi, quietCi } from '#domain/testing/CiFixtures'
import { layer } from '@effect/vitest'
import { Effect, Layer } from 'effect'
import { TestClock } from 'effect/testing'
import { HtmlLocator, HtmlPlay } from 'effect/ui/html/testing'
import { TestGlobalEvents, TestHtmlHost } from 'effect/ui/html/testing'
import { Locator, TestHost } from 'effect/ui/testing'
import { CiIndicator } from './CiIndicator.ts'

// The box's CI in the desktop header: the reading, and the popover a press or the mouse opens.

const reading = HtmlLocator.role('button', { name: /^CI:/ })

const popup = HtmlLocator.role('dialog', { name: 'CI on box' })

const region = (name: string | RegExp) => HtmlLocator.role('region', { name })

const within = (container: Locator.Locator, locator: Locator.Locator) =>
  Locator.inside(container, locator)

const platform = Layer.mergeAll(TestGlobalEvents.layer, TestHtmlHost.layer()).pipe(
  Layer.provideMerge(TestHost.layer())
)

layer(platform, { buildPerTest: true })('CiIndicator', it => {
  it.effect('reads running · waiting, the red mark after a failure, quiet when idle', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(CiIndicator, { ci: busyCi })

      yield* play
        .expect(reading)
        .toHaveAttribute('aria-label', 'CI: 3 running, 3 waiting, last run failed')
      yield* play.expect(reading).toHaveText('CI33')
      yield* play
        .expect(within(reading, Locator.attr('data-segment', 'failed')))
        .toHaveAttribute('class', /text-destructive/)
      yield* play.expect(popup).toBeAbsent()

      const idle = yield* HtmlPlay.make(CiIndicator, { ci: quietCi })

      yield* idle.expect(reading).toHaveAttribute('aria-label', 'CI: idle')
      yield* idle.expect(reading).toHaveText('CI')
      yield* idle.expect(Locator.attr('data-quiet', 'true')).toExist()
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

  it.effect('shows running with job chips, waiting, the queue, the box, the failure', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(CiIndicator, { ci: busyCi })

      yield* play.click(reading)

      yield* play.expect(popup).toHaveText(/^CI on box09:40 · slots 9\/16 · full 2\/2 · light 1\/1/)
      yield* play
        .expect(
          within(
            region('Running · 3'),
            Locator.attr('href', 'https://github.com/magoz/o-o/actions/runs/101')
          )
        )
        .toHaveText('o-ogate/pr-820· #820 Schedules')
      // Each run, its time, its jobs' chips (the state named for the screen reader).
      yield* play
        .expect(region('Running · 3'))
        .toHaveText(
          /#820 Schedules3mstatic successunit runningdb successe2e chromium running.*queued.*#64· Parcel import from GeoPackage5m.*e2e failure.*#831light· Agents list virtualization1mfast running/
        )
      yield* play
        .expect(within(region('Running · 3'), Locator.attr('data-state', 'failure')))
        .toHaveText('e2e failure')
      yield* play
        .expect(region('Waiting · 3'))
        .toHaveText(
          /oldest first1o-opush main· Inbox filters \(#827\)18m2prata#212· Ledger export to CSV12m3o-ogate\/pr-828· #828 Dropbox follow-up6m/
        )
      yield* play
        .expect(region('Merge queue · o-o'))
        .toHaveText(
          /4 PRs1#820Schedulesgate 3m2#828Dropbox follow-upwaiting 6m3#830Kitwaiting 4m\+2 more: #827, #825/
        )
      yield* play
        .expect(region('Box'))
        .toHaveText(
          'Boxpressure some · 10s · 1m · 5mcpu 9.4% · 12% · 18%mem 0.4% · 6.1% · 7.7%swap 18 GB'
        )
      // Memory past the load rule's 5%: red.
      yield* play
        .expect(within(region('Box'), Locator.text('0.4% · 6.1% · 7.7%')))
        .toHaveAttribute('class', 'text-destructive')
      yield* play
        .expect(region(/^Last failure/))
        .toHaveText(
          /o-o#829· e2e \(chromium\)e2e\/browser-run-runner\.chromium\.test\.ts:88 › stops waiting when a navigation endsexpected 5054 to be less than 5000/
        )
      yield* play
        .expect(within(region(/^Last failure/), HtmlLocator.role('link')))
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
      yield* play.expect(region('Running · 0')).toHaveText('Running · 0Nothing running')
      yield* play.expect(region('Waiting · 0')).toBeAbsent()
      yield* play.expect(region(/^Merge queue/)).toBeAbsent()
      yield* play.expect(region(/^Last failure/)).toBeAbsent()
    })
  )
})
