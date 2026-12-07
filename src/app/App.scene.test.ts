import { fromSnapshot } from '#domain/Board'
import { describe, it } from '@effect/vitest'
import { Effect, Option } from 'effect'
import { HtmlLocator, HtmlScene } from 'effect/ui/html/testing'
import { Locator } from 'effect/ui/testing'
import { AppMessage, AppNoDeps } from './App.ts'
import { AppRoute } from './routes.ts'
import { connected, now, row, snapshotOf, working } from './testing/Fixtures.ts'

const routeAt = (url: string) => Option.getOrThrow(AppRoute.parse(url))

const counts = Locator.attr('aria-label', 'Session counts')

const tab = (name: string) => HtmlLocator.role('link', { name })

const live = fromSnapshot(
  snapshotOf([
    row('ses_done'),
    row('ses_done_2'),
    row('ses_blocked', { state: 'blocked', ownState: 'blocked' }),
    working('ses_busy'),
    // Quiet for 15 minutes (10 make it stuck), with a subagent running.
    working('ses_quiet', {
      activityAt: now - 15 * 60_000,
      activeAt: now - 15 * 60_000,
      children: [{ ...working('ses_sub', { activityAt: now - 15 * 60_000 }), depth: 1 }]
    }),
    // Nothing runs: it only waits on a script.
    working('ses_waiting', {
      running: false,
      waits: [{ kind: 'script', id: 'w1', command: 'pnpm test', started: now - 60_000 }]
    }),
    row('ses_handled', { handled: now, state: 'handled', ownState: 'handled' })
  ])
)

describe('App', () => {
  it.effect('shows the header with the counts of the live vltra', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(AppNoDeps, {
        route: routeAt('/?project=prj_a&session=ses_1')
      })

      s.given({ route: routeAt('/?project=prj_a&session=ses_1'), now }, { live })
        .expect(counts)
        .toHaveText('3 need you · 3 working (1 waiting, 1 subagent) · 1 stuck')
        .expect(Locator.text('3 need you'))
        .toHaveAttribute('class', 'text-attention font-semibold whitespace-nowrap')
        .expect(Locator.text('1 stuck'))
        .toHaveAttribute('class', 'text-destructive whitespace-nowrap')
        .expect(tab('Agents'))
        .toHaveAttributes({ href: '/?project=prj_a&session=ses_1', 'aria-current': 'page' })
        .expect(tab('Projects'))
        .toHaveAttributes({ href: '/?view=projects&session=ses_1', 'aria-current': false })
        .expect(tab('Stats'))
        .toHaveAttribute('href', '/?view=stats&project=prj_a&session=ses_1')
        .expect(tab('Settings'))
        .toHaveAttribute('href', '/?view=settings&session=ses_1')
        .expect(Locator.attr('data-placeholder', 'agents'))
        .toExist()
    })
  )

  it.effect('reads the clock again for the counts (a working row going quiet is stuck)', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(AppNoDeps, { route: routeAt('/') })

      s.given({ route: routeAt('/'), now: now - 10 * 60_000 }, { live })
        .expect(counts)
        .toHaveText('3 need you · 3 working (1 waiting, 1 subagent)')
        .subscription('clock', AppMessage.TickedClock({ now }))
        .expect(counts)
        .toHaveText('3 need you · 3 working (1 waiting, 1 subagent) · 1 stuck')
    })
  )

  it.effect('is empty with nothing going on, and before the vltra loads', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(AppNoDeps, { route: routeAt('/?view=stats') })

      s.expect(counts)
        .toHaveText('')
        .expect(tab('Stats'))
        .toHaveAttribute('aria-current', 'page')
        .given({ route: routeAt('/?view=stats'), now }, { live: fromSnapshot(snapshotOf([])) })
        .expect(counts)
        .toHaveText('')
    })
  )

  it.effect('follows the route', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(AppNoDeps, { route: routeAt('/') })

      s.given({ route: routeAt('/'), now }, { live })
        .subscription(
          `effect/ui/Router`,
          AppMessage.ChangedRoute({ route: routeAt('/?view=settings') })
        )
        .expect(tab('Settings'))
        .toHaveAttribute('aria-current', 'page')
        .expect(Locator.attr('data-placeholder', 'settings'))
        .toExist()
    })
  )

  it.effect('says when a page does not exist', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(AppNoDeps, { route: routeAt('/nope') })

      s.given(
        { route: routeAt('/nope'), now: null },
        { live: fromSnapshot(snapshotOf([], connected)) }
      )
        .expect(HtmlLocator.role('heading', { name: 'This page could not be found.' }))
        .toExist()
        .expect(HtmlLocator.role('link', { name: 'Back to Vltra' }))
        .toHaveAttribute('href', '/')
    })
  )
})
