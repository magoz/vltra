import { assert, layer } from '@effect/vitest'
import { busyMerges, idleMerges } from '#domain/testing/MergesFixtures'
import { busyHost, busyUsage, hostHistoryUntil, quietHost } from '#domain/testing/HostFixtures'
import type { Launch, UsagePool, VltraRow } from '#domain/Vltra'
import { Effect, Layer, Option, Queue, Ref } from 'effect'
import { TestClock } from 'effect/testing'
import { KeyValueStore } from 'effect/persistence'
import { HtmlLocator, HtmlPlay } from 'effect/ui/html/testing'
import { Locator } from 'effect/ui/testing'
import type { SessionWrite } from '../sessions/testing/MemorySessions.ts'
import { changeOf, now, snapshotOf } from '../testing/Fixtures.ts'
import { drop } from '../vltra/testing/MemoryVltra.ts'
import { hostRangeKey } from './HostRangeStore.ts'
import { openSectionKey } from './OpenSection.ts'
import { makeMemoryLaunches } from '../launches/testing/MemoryLaunches.ts'
import { makeMemoryPage } from '../page/testing/MemoryPage.ts'
import { ShortcutsDialogLazy, SnoozeDialogLazy } from '../Pages.ts'
import { makeMemoryPush } from '../push/testing/MemoryPush.ts'
import { AppRoute } from '../routes.ts'
import { makeMemorySessions } from '../sessions/testing/MemorySessions.ts'
import { makeMemoryUserSettings } from '../settings/testing/MemoryUserSettings.ts'
import { makeMemoryProjects } from '../projects/testing/MemoryProjects.ts'
import { makeMemoryVltra } from '../vltra/testing/MemoryVltra.ts'
import type { MemoryVltra } from '../vltra/testing/MemoryVltra.ts'
import { rows } from './testing/ShellFixtures.ts'
import { card, currentUrl, harnessOf, shellPlatform } from './testing/ShellHarness.ts'

// The Agents tab with real Commands over memory services (the Next app's `agents-tab.test.tsx`
// and `use-handled.test.tsx` flows): the keys, Done with its toast and Undo, the snooze picker,
// the docked section kept for the browser.

const storedRange = Effect.gen(function* () {
  const store = yield* KeyValueStore.KeyValueStore

  return yield* store.get(hostRangeKey)
})

const hour = 60 * 60 * 1000

const claudePool: UsagePool = {
  provider: 'anthropic',
  name: 'Claude',
  reading: { left: 45, capacity: 100 },
  resetAt: now + 5.5 * 24 * hour,
  stale: false,
  activeAccounts: ['me@x.com'],
  loggedOutAccounts: [],
  windows: [{ account: 'me@x.com', label: 'Weekly', left: 45, resetsAt: now + 5 * 24 * hour }]
}

/** A busy host, who uses it as the design has it. */
const withHost = (vltra: MemoryVltra) =>
  Effect.andThen(
    Ref.set(vltra.host, busyHost),
    Ref.set(vltra.hostUsage, { ...busyUsage, history: hostHistoryUntil(now, undefined, '10m') })
  )

const hostTrigger = Locator.inside(HtmlLocator.label('Host load'), HtmlLocator.role('button'))

/** The pointer rests on the host's load past the tooltip's delay. */
const hoverHost = (play: Effect.Success<ReturnType<typeof mountShell>>['play']) =>
  Effect.andThen(
    play.fire(hostTrigger, 'pointerenter', { pointerType: 'mouse' }),
    TestClock.adjust('100 millis')
  )

const storedSection = Effect.gen(function* () {
  const store = yield* KeyValueStore.KeyValueStore

  return yield* store.get(openSectionKey)
})

/** The writes but OpenCode's read markers (`markViewed`, each chat opened unread). */
const changes = (sessions: { readonly writes: Ref.Ref<ReadonlyArray<SessionWrite>> }) =>
  Effect.map(Ref.get(sessions.writes), writes => writes.filter(write => write.op !== 'markViewed'))

/**
 * The shell at the router's URL over `shown` (the fixtures' rows), the clock at `now`, the live
 * stream connected and its first word sent; the dialogs' chunks loaded.
 */
const mountShell = (
  shown: ReadonlyArray<VltraRow> = rows,
  setup: (vltra: MemoryVltra) => Effect.Effect<void> = () => Effect.void,
  phone = false
) =>
  Effect.gen(function* () {
    yield* TestClock.setTime(now)
    yield* Effect.promise(() =>
      Promise.all([SnoozeDialogLazy.preload(), ShortcutsDialogLazy.preload()])
    )

    const vltra = yield* makeMemoryVltra(snapshotOf(shown))

    yield* setup(vltra)
    const sessions = yield* makeMemorySessions
    const launches = yield* makeMemoryLaunches
    const push = yield* makeMemoryPush
    const page = yield* makeMemoryPage
    const userSettings = yield* makeMemoryUserSettings(vltra)
    const projects = yield* makeMemoryProjects
    const route = Option.getOrThrow(AppRoute.parse(yield* currentUrl))

    const play = yield* HtmlPlay.make(
      harnessOf(
        Layer.mergeAll(
          vltra.layer,
          sessions.layer,
          launches.layer,
          push.layer,
          page.layer,
          userSettings.layer,
          projects.layer
        )
      ),
      { route, hostRange: '10m', phone }
    )

    const connection = yield* Queue.take(vltra.connections)

    yield* Queue.offer(connection, changeOf({ initial: true }))

    return { play, vltra, sessions, launches, push, page, connection }
  })

/** The shell at `/` with the fixtures' vltra loaded and shown. */
const mounted = Effect.gen(function* () {
  const shell = yield* mountShell()

  yield* shell.play.expect(card('ses_a')).toExist()

  return shell
})

layer(shellPlatform(), { buildPerTest: true })('Shell', it => {
  it.effect('j opens the next session, e marks it done and opens the next, Undo reopens', () =>
    Effect.gen(function* () {
      const { play, sessions } = yield* mounted

      yield* play.press('j')
      assert.strictEqual(yield* currentUrl, '/?session=ses_blocked')
      yield* play.expect(HtmlLocator.role('heading', { name: 'Needs a permission' })).toExist()

      yield* play.press('j')
      assert.strictEqual(yield* currentUrl, '/?session=ses_a')

      // Each chat opened unread marks its run viewed in OpenCode.
      assert.deepStrictEqual(
        (yield* Ref.get(sessions.writes)).map(write => `${write.op} ${write.sessionID}`),
        ['markViewed ses_blocked', 'markViewed ses_a']
      )

      yield* play.press('e')
      assert.strictEqual(yield* currentUrl, '/?session=ses_b')
      assert.deepStrictEqual(yield* changes(sessions), [{ op: 'markHandled', sessionID: 'ses_a' }])
      yield* play.expect(card('ses_a')).toBeAbsent()
      yield* play.expect(Locator.text('Done', { exact: true })).toExist()

      yield* play.click(HtmlLocator.role('button', { name: 'Undo' }))
      assert.deepStrictEqual(yield* changes(sessions), [
        { op: 'markHandled', sessionID: 'ses_a' },
        { op: 'reopen', sessionID: 'ses_a' }
      ])
      yield* play.expect(card('ses_a')).toExist()

      // Escape closes: back to the entry before the first session opened.
      yield* play.press('Escape')
      assert.strictEqual(yield* currentUrl, '/')
      yield* play.expect(Locator.text('Pick a session on the left')).toExist()
    })
  )

  it.effect('a refused Done shows the row again and says why', () =>
    Effect.gen(function* () {
      const { play, sessions } = yield* mounted

      yield* Ref.set(sessions.refusing, new Map([['markHandled', 'Session not found']]))
      yield* play.click(Locator.inside(card('ses_a'), HtmlLocator.role('button', { name: 'Done' })))
      yield* play.expect(Locator.text('Could not mark done: Session not found')).toExist()
      yield* play.expect(card('ses_a')).toExist()
    })
  )

  it.effect('s opens the snooze picker for the open session; a preset snoozes it', () =>
    Effect.gen(function* () {
      const { play, sessions } = yield* mounted

      yield* play.click(Locator.inside(card('ses_a'), HtmlLocator.role('link')))
      yield* play.press('s')

      const dialog = HtmlLocator.role('dialog', { name: 'Snooze until' })

      yield* play.expect(dialog).toExist()
      yield* play.click(HtmlLocator.role('button', { name: /^1Tomorrow/ }))
      yield* play.expect(dialog).toBeAbsent()

      const writes = yield* changes(sessions)

      assert.strictEqual(writes[0]?.op, 'snooze')
      assert.strictEqual(yield* currentUrl, '/?session=ses_b')
      yield* play.expect(Locator.text('Snoozed until ')).toExist()
    })
  )

  it.effect('the dock opens one section at a time, kept for this browser', () =>
    Effect.gen(function* () {
      const { play } = yield* mounted

      const header = (name: string) =>
        Locator.inside(
          HtmlLocator.role('region', { name }),
          HtmlLocator.role('button', { name: new RegExp(name) })
        )

      yield* play.click(header('Working'))
      yield* play.expect(card('ses_busy')).toExist()
      assert.strictEqual(yield* storedSection, 'working')

      yield* play.click(header('Done'))
      yield* play.expect(card('ses_busy')).toBeAbsent()
      yield* play.expect(card('ses_done')).toExist()
      assert.strictEqual(yield* storedSection, 'handled')
    })
  )
})

const failedLaunch: Launch = {
  id: 'launch_1',
  repo: '/home/me/dev/repos/vltra',
  repoName: 'vltra',
  branch: 'feat/keys',
  task: 'Port the keys',
  status: 'failed',
  error: 'The worktree already exists',
  startedAt: now - 60_000,
  updatedAt: now - 30_000
}

layer(shellPlatform(), { buildPerTest: true })('Shell keys and page', it => {
  it.effect('the leader then a key works while typing; ? lists the keys', () =>
    Effect.gen(function* () {
      const { play } = yield* mounted

      // Typing in a field: `j` is the field's, the leader then `j` Vltra's.
      yield* play.press('j', { editable: true })
      yield* play.expectIgnored()
      assert.strictEqual(yield* currentUrl, '/')
      yield* play.press('g', { code: 'KeyG', meta: true, editable: true, timeStamp: 1000 })
      yield* play.press('j', { editable: true, timeStamp: 1200 })
      assert.strictEqual(yield* currentUrl, '/?session=ses_blocked')

      // ? lists Agents' keys; Escape (the dialog's own) is the dialog's.
      yield* play.press('?', { shift: true })

      const dialog = HtmlLocator.role('dialog', { name: 'Keys · Agents' })

      yield* play.expect(dialog).toExist()
      yield* play.expect(Locator.inside(dialog, Locator.text('While typing, ⌘G first'))).toExist()
      yield* play.expect(Locator.inside(dialog, Locator.text('j k', { exact: true }))).toExist()
    })
  )

  it.effect('Enter on a focused link or button is that control’s, cursor or not', () =>
    Effect.gen(function* () {
      const { play, page } = yield* mounted

      // j past the last needs-me row: the cursor on the Working header.
      for (const _ of [1, 2, 3, 4]) yield* play.press('j')

      yield* page.focusControl(true)
      yield* play.press('Enter')
      yield* play.expectIgnored()
      yield* play.expect(card('ses_busy')).toBeAbsent()

      yield* page.focusControl(false)
      yield* play.press('Enter')
      yield* play.expect(card('ses_busy')).toExist()
    })
  )

  it.effect('a deploy while idle reloads; while typing, a toast offers Reload', () =>
    Effect.gen(function* () {
      const { play, vltra, page, connection } = yield* mounted

      // Reconnecting to a server that serves another build.
      yield* Ref.set(vltra.version, 'build-2')
      yield* Ref.set(page.busy, true)
      yield* drop(connection)
      yield* TestClock.adjust('1 minute')

      const next = yield* Queue.take(vltra.connections)

      yield* Queue.offer(next, changeOf({ initial: true }))
      yield* play.expect(Locator.text('Vltra was updated')).toExist()
      assert.strictEqual(yield* Ref.get(page.reloads), 0)

      yield* play.click(HtmlLocator.role('button', { name: 'Reload' }))
      assert.strictEqual(yield* Ref.get(page.reloads), 1)
    })
  )

  it.effect('a failed launch’s × dismisses it through Vltra', () =>
    Effect.gen(function* () {
      const shell = yield* mountShell()
      const { play, launches, connection } = shell

      yield* Queue.offer(connection, changeOf({ launches: [failedLaunch] }))
      yield* play.click(HtmlLocator.role('button', { name: 'Dismiss feat/keys' }))
      assert.deepStrictEqual(yield* Ref.get(launches.dismissed), ['launch_1'])
    })
  )

  it.effect('another tab’s docked section follows here', () =>
    Effect.gen(function* () {
      const { play, page } = yield* mounted

      yield* page.store(openSectionKey, 'working')
      yield* play.expect(card('ses_busy')).toExist()
      yield* page.store(openSectionKey, null)
      yield* play.expect(card('ses_busy')).toBeAbsent()
    })
  )

  it.effect('the header shows the usage line, a hairline and the host’s load once loaded', () =>
    Effect.gen(function* () {
      // Off Linux the host answers 503, and `usage` unreachable no pools: neither shows.
      const { play, vltra } = yield* mounted
      const usageLine = HtmlLocator.label('Usage left')
      const hostLoad = HtmlLocator.label('Host load')
      const hairline = Locator.and(Locator.attr('aria-hidden', 'true'), Locator.className('w-px'))

      yield* play.expect(usageLine).toBeAbsent()
      yield* play.expect(hostLoad).toBeAbsent()

      yield* Ref.set(vltra.usage, { pools: [claudePool] })
      yield* Ref.set(vltra.host, quietHost)
      yield* TestClock.adjust('1 minute')
      yield* play.expect(usageLine).toHaveText('Claude 45% 5d')
      yield* play.expect(hostLoad).toHaveText('CPU 41% · RAM 39%')
      yield* play.expect(hairline).toExist()

      // A failed read keeps the last.
      yield* Ref.set(vltra.usage, undefined)
      yield* Ref.set(vltra.host, undefined)
      yield* TestClock.adjust('1 minute')
      yield* play.expect(usageLine).toHaveText('Claude 45% 5d')
      yield* play.expect(hostLoad).toHaveText('CPU 41% · RAM 39%')
    })
  )

  it.effect(
    'the header shows the box’s merges between the usage line and the host, read every 15 s',
    () =>
      Effect.gen(function* () {
        // While merge-queue is down its read answers 503: `Merges` alone, named so.
        const { play, vltra } = yield* mounted
        const merges = HtmlLocator.role('button', { name: /^Merges:/ })

        yield* play.expect(merges).toHaveAttribute('aria-label', 'Merges: merge-queue unreachable')
        yield* play.expect(merges).toHaveText('Merges')

        yield* Ref.set(vltra.merges, busyMerges)
        yield* Ref.set(vltra.usage, { pools: [claudePool] })
        yield* TestClock.adjust('1 minute')
        yield* play.expect(merges).toHaveAttribute('aria-label', 'Merges: 3 running, 2 waiting')
        yield* play.expect(HtmlLocator.role('banner')).toHaveText(/Claude 45% 5dMerges 3·2$/)

        const reads = yield* Ref.get(vltra.mergesReads)

        yield* Ref.set(vltra.merges, idleMerges)
        yield* TestClock.adjust('15 seconds')
        assert.strictEqual(yield* Ref.get(vltra.mergesReads), reads + 1)
        yield* play.expect(merges).toHaveAttribute('aria-label', 'Merges: idle')

        // A failed read keeps the last.
        yield* Ref.set(vltra.merges, undefined)
        yield* TestClock.adjust('15 seconds')
        yield* play.expect(merges).toHaveAttribute('aria-label', 'Merges: idle')

        yield* play.click(merges)
        yield* play.expect(HtmlLocator.role('dialog', { name: 'Merges' })).toExist()
      })
  )

  it.effect('the host panel reads who uses the host only while open, afresh each open', () =>
    Effect.gen(function* () {
      const { play, vltra } = yield* mountShell(rows, withHost)

      yield* TestClock.adjust('30 seconds')
      assert.deepStrictEqual(yield* Ref.get(vltra.hostUsageReads), [])

      yield* play.click(hostTrigger)
      yield* play.expect(HtmlLocator.role('list', { name: 'Who' })).toExist()
      assert.deepStrictEqual(yield* Ref.get(vltra.hostUsageReads), ['10m'])

      // Every 10 s while open.
      yield* TestClock.adjust('10 seconds')
      assert.deepStrictEqual(yield* Ref.get(vltra.hostUsageReads), ['10m', '10m'])

      yield* play.click(hostTrigger)
      yield* play.expect(HtmlLocator.role('region', { name: 'Resources' })).toBeAbsent()
      yield* TestClock.adjust('1 minute')
      assert.deepStrictEqual(yield* Ref.get(vltra.hostUsageReads), ['10m', '10m'])

      yield* play.click(hostTrigger)
      yield* play.expect(HtmlLocator.role('list', { name: 'Who' })).toExist()
      assert.deepStrictEqual(yield* Ref.get(vltra.hostUsageReads), ['10m', '10m', '10m'])

      // Dropped on close: a later open never shows the last answer, even when its read fails.
      yield* play.click(hostTrigger)
      yield* Ref.set(vltra.hostUsage, undefined)
      yield* play.click(hostTrigger)
      yield* play.expect(Locator.text('Unavailable', { exact: true })).toExist()
      yield* play.expect(HtmlLocator.role('list', { name: 'Who' })).toBeAbsent()
    })
  )

  it.effect('a range picked is read at once and kept for the browser; another tab’s follows', () =>
    Effect.gen(function* () {
      const { play, vltra, page } = yield* mountShell(rows, withHost)

      const choice = (name: string) =>
        Locator.inside(
          HtmlLocator.role('group', { name: 'Range' }),
          HtmlLocator.role('button', { name })
        )

      yield* hoverHost(play)
      yield* play.click(choice('1h'))
      yield* play.expect(choice('1h')).toHaveAttribute('aria-pressed', 'true')
      assert.deepStrictEqual(yield* Ref.get(vltra.hostUsageReads), ['10m', '1h'])
      assert.strictEqual(yield* storedRange, '1h')

      yield* page.store(hostRangeKey, '24h')
      yield* play.expect(choice('24h')).toHaveAttribute('aria-pressed', 'true')
      assert.deepStrictEqual(yield* Ref.get(vltra.hostUsageReads), ['10m', '1h', '24h'])

      // Removed (or an old value): 10 minutes.
      yield* page.store(hostRangeKey, null)
      yield* play.expect(choice('10m')).toHaveAttribute('aria-pressed', 'true')
    })
  )

  it.effect('a session in the host panel opens in Agents and closes the panel', () =>
    Effect.gen(function* () {
      const { play } = yield* mountShell(rows, withHost)

      yield* hoverHost(play)
      yield* play.click(HtmlLocator.role('link', { name: 'EFFECT UI: feat/effect-ui-port' }))
      assert.strictEqual(yield* currentUrl, '/?session=ses_effect')
      yield* play.expect(HtmlLocator.role('list', { name: 'Who' })).toBeAbsent()
    })
  )
})
