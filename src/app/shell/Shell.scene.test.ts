import { wakeText } from '#domain/SnoozeTime'
import { describe, it } from '@effect/vitest'
import { Effect } from 'effect'
import { Component, Router } from 'effect/ui'
import { HtmlLocator, HtmlScene } from 'effect/ui/html/testing'
import { Locator } from 'effect/ui/testing'
import { now, row, working } from '../testing/Fixtures.ts'
import { ShellMessage } from './ShellModel.ts'
import { TrackSwipes } from '../kit/Swipe.ts'
import { ShellNoDeps, WriteSession } from './Shell.ts'
import { ReloadLauncherList, ShowToast } from './ShellCommands.ts'
import {
  liveOf,
  loadedQueries,
  routeAt,
  rows,
  shellAt,
  shellProps
} from './testing/ShellFixtures.ts'

// The Agents tab as the shell draws it (the Next app's `agents-tab.test.tsx` and
// `agent-card.test.tsx`): the counts, the rows, the dock, the empty states. A scene draws no
// child component: the panel, the picker and the filter have their own scenes, the shell's Play
// wires them.

const sceneAt = (url: string, fields: Parameters<typeof shellAt>[1] = {}, shown = rows) =>
  Effect.map(HtmlScene.make(ShellNoDeps, shellProps(url)), scene =>
    // The page's one swipe tracker (`TrackSwipes`) runs from the start.
    scene.given(shellAt(url, fields), loadedQueries(shown)).expectMount(TrackSwipes({}))
  )

const counts = Locator.attr('aria-label', 'Session counts')

const card = (sessionID: string) => Locator.attr('data-session', sessionID)

const inCard = (sessionID: string, locator: Locator.Locator) =>
  Locator.inside(card(sessionID), locator)

const needsYou = HtmlLocator.role('list', { name: 'Sessions' })

const section = (name: string) => HtmlLocator.role('region', { name })

const header = (name: string) =>
  Locator.inside(section(name), HtmlLocator.role('button', { name: new RegExp(name) }))

// Every count of the header's line: blocked and finished, working with one stuck (quiet 15 minutes,
// a subagent running), one waiting on a script, one done.
const counted = [
  row('ses_done'),
  row('ses_done_2'),
  row('ses_blocked', { state: 'blocked', ownState: 'blocked' }),
  working('ses_busy'),
  working('ses_quiet', {
    activityAt: now - 15 * 60_000,
    activeAt: now - 15 * 60_000,
    children: [{ ...working('ses_sub', { activityAt: now - 15 * 60_000 }), depth: 1 }]
  }),
  working('ses_waiting', {
    running: false,
    waits: [{ kind: 'script', id: 'w1', command: 'pnpm test', started: now - 60_000 }]
  }),
  row('ses_handled', { handled: now, state: 'handled', ownState: 'handled' })
]

describe('Shell', () => {
  it.effect('heads the page with the counts, read again on each tick of the clock', () =>
    Effect.gen(function* () {
      const s = yield* sceneAt('/', { now: now - 10 * 60_000 }, counted)

      s.expect(counts)
        .toHaveText('3 need you · 3 working (1 waiting, 1 subagent)')
        .subscription('clock', ShellMessage.TickedClock({ now }))
        .expect(counts)
        .toHaveText('3 need you · 3 working (1 waiting, 1 subagent) · 1 stuck')
        // The whole line in its title, for when the header cuts it short.
        .expect(counts)
        .toHaveAttribute('title', '3 need you · 3 working (1 waiting, 1 subagent) · 1 stuck')
        .expect(Locator.inside(counts, Locator.text('1 stuck')))
        .toHaveAttribute('class', 'text-destructive whitespace-nowrap')
        // The dock's Working counts it too.
        .expect(Locator.inside(section('Working'), Locator.text('1 stuck')))
        .toHaveAttribute('class', 'text-destructive')
    })
  )

  it.effect('follows the route: another tab shows, the open session docked beside it', () =>
    Effect.gen(function* () {
      const s = yield* sceneAt('/?session=ses_a')

      s.subscription(
        'effect/ui/Router',
        ShellMessage.ChangedRoute({ route: routeAt('/?view=stats&session=ses_a') })
      )
        .expect(HtmlLocator.role('link', { name: 'Stats' }))
        .toHaveAttribute('aria-current', 'page')
        .expect(HtmlLocator.role('region', { name: 'Session' }))
        .toExist()
        .expect(HtmlLocator.role('link', { name: 'Agents' }))
        .toHaveAttribute('href', '/?session=ses_a')
    })
  )

  it.effect('lists what needs me, each row as its card, the open one marked', () =>
    Effect.gen(function* () {
      const s = yield* sceneAt('/?session=ses_a')

      s.expect(counts)
        .toHaveText('3 need you · 1 working')
        .expect(Locator.inside(needsYou, Locator.tag('li')))
        .toHaveCount(3)
        .expect(inCard('ses_blocked', HtmlLocator.role('img', { name: 'Blocked' })))
        .toExist()
        .expect(inCard('ses_blocked', Locator.text('blocked', { exact: true })))
        .toExist()
        .expect(inCard('ses_b', HtmlLocator.role('img', { name: 'Finished · failed' })))
        .toExist()
        .expect(inCard('ses_a', HtmlLocator.role('link', { name: 'Port the header' })))
        .toHaveAttributes({ href: '/?session=ses_a', 'aria-current': 'true' })
        .expect(inCard('ses_b', HtmlLocator.role('link', { name: 'Fix the flaky test' })))
        .toHaveAttributes({ href: '/?session=ses_b', 'aria-current': false })
        .expect(inCard('ses_a', Locator.tag('time')))
        .toHaveText('5m')
        // Finished rows offer Done and Snooze (shown on hover); a blocked one neither.
        .expect(inCard('ses_a', HtmlLocator.role('button', { name: 'Done' })))
        .toHaveAttribute('title', 'Mark done (e)')
        .expect(inCard('ses_a', HtmlLocator.role('button', { name: 'Snooze' })))
        .toHaveAttribute('title', 'Snooze (s)')
        .expect(inCard('ses_blocked', HtmlLocator.role('button', { name: 'Snooze' })))
        .toBeAbsent()
    })
  )

  it.effect('shows a Done at once and the counts follow; a click opens a row in place', () =>
    Effect.gen(function* () {
      const s = yield* sceneAt('/')

      s.click(inCard('ses_a', HtmlLocator.role('button', { name: 'Done' })))
        .expect(card('ses_a'))
        .toBeAbsent()
        .expect(counts)
        .toHaveText('2 need you · 1 working')
        .resolve(ShowToast, Component.noop)
        .resolve(WriteSession, ShellMessage.SucceededWriteSession({ sessionID: 'ses_a' }))
        .click(inCard('ses_b', HtmlLocator.role('link', { name: 'Fix the flaky test' })))
        .expectExact(Router.Push)
        .resolve(Router.Push, 'navigated')
    })
  )

  it.effect('docks Working, Snoozed and Done, one open with its rows', () =>
    Effect.gen(function* () {
      const s = yield* sceneAt('/', { openSection: 'handled' })

      s.expect(header('Working'))
        .toHaveAttribute('aria-expanded', 'false')
        .expect(header('Working'))
        .toHaveText('▸ Working1')
        .expect(header('Snoozed'))
        .toHaveText('▸ Snoozed1')
        .expect(header('Done'))
        .toHaveAttribute('aria-expanded', 'true')
        .expect(header('Done'))
        .toHaveText('▾ Donelast 24h · 1')
        .expect(inCard('ses_done', HtmlLocator.role('button', { name: 'Reopen' })))
        .toExist()
        .expect(card('ses_busy'))
        .toBeAbsent()
    })
  )

  it.effect('a snoozed row says when it wakes, with Snooze and Wake', () =>
    Effect.gen(function* () {
      const s = yield* sceneAt('/', { openSection: 'snoozed' })

      s.expect(inCard('ses_snoozed', Locator.text(wakeText(now + 60 * 60_000, now))))
        .toExist()
        .expect(inCard('ses_snoozed', HtmlLocator.role('button', { name: 'Wake' })))
        .toExist()
        .expect(inCard('ses_snoozed', HtmlLocator.role('button', { name: 'Snooze' })))
        .toExist()
    })
  )

  it.effect('an open section with nothing in it says so; Snoozed only shows while any', () =>
    Effect.gen(function* () {
      const s = yield* sceneAt('/', { openSection: 'working' }, [row('ses_a')])

      s.expect(Locator.text('Nothing running.')).toExist().expect(section('Snoozed')).toBeAbsent()
    })
  )

  it.effect('with nothing open: "Pick a session on the left", or "Nothing needs you"', () =>
    Effect.gen(function* () {
      const s = yield* sceneAt('/')

      s.expect(Locator.text('Pick a session on the left'))
        .toExist()
        .given(shellAt('/'), { ...loadedQueries([]), live: liveOf([]) })
        .expectMount(TrackSwipes({}))
        .expect(Locator.text('Nothing needs you', { exact: true }))
        .toExist()
    })
  )

  it.effect('`+ New session` names its keys and opens the launcher, reading its list again', () =>
    Effect.gen(function* () {
      const s = yield* sceneAt('/?project=prj_vltra')

      s.expect(HtmlLocator.role('button', { name: /New session/ }))
        .toHaveAttribute('title', /\(⌘K, c\)$/)
        .click(HtmlLocator.role('button', { name: /New session/ }))
        .resolve(ReloadLauncherList, Component.noop)
    })
  )
})
