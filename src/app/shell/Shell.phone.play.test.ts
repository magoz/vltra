import { busyHost, busyUsage, swappingHost } from '#domain/testing/HostFixtures'
import { busyMerges } from '#domain/testing/MergesFixtures'
import type { UsagePool, VltraRow } from '#domain/Vltra'
import { assert, layer } from '@effect/vitest'
import { Effect, Layer, Option, Queue, Ref } from 'effect'
import { TestClock } from 'effect/testing'
import { HtmlLocator, HtmlPlay, TestMediaQueries } from 'effect/ui/html/testing'
import { Locator } from 'effect/ui/testing'
import { TrackSwipes } from '../kit/Swipe.ts'
import { makeMemoryLaunches } from '../launches/testing/MemoryLaunches.ts'
import { phoneQuery } from '../page/PhoneLayout.ts'
import { makeMemoryPage } from '../page/testing/MemoryPage.ts'
import { ShortcutsDialogLazy, SnoozeDialogLazy } from '../Pages.ts'
import { makeMemoryPush } from '../push/testing/MemoryPush.ts'
import { AppRoute } from '../routes.ts'
import { makeMemorySessions } from '../sessions/testing/MemorySessions.ts'
import { makeMemoryUserSettings } from '../settings/testing/MemoryUserSettings.ts'
import { makeMemoryProjects } from '../projects/testing/MemoryProjects.ts'
import { changeOf, now, row, snapshotOf } from '../testing/Fixtures.ts'
import { makeMemoryVltra } from '../vltra/testing/MemoryVltra.ts'
import type { MemoryVltra } from '../vltra/testing/MemoryVltra.ts'
import { rows } from './testing/ShellFixtures.ts'
import { card, currentUrl, harnessOf, shellPlatform } from './testing/ShellHarness.ts'

// The phone layout (the Next app's `agents-phone.test.tsx`, `chat-bar.test.tsx` and the phone
// parts of `vltra-shell.test.tsx`): one tree below `lg`, the Agents home, the cards, the meters
// and their sheets, the chat bar, the bottom tabs.

const hour = 60 * 60 * 1000

const claude: UsagePool = {
  provider: 'anthropic',
  name: 'Claude',
  reading: { left: 161, capacity: 200 },
  resetAt: now + 2.5 * 24 * hour,
  stale: false,
  activeAccounts: ['me@x.com'],
  loggedOutAccounts: [],
  windows: [
    { account: 'me@x.com', label: 'Weekly', left: 90, resetsAt: now + 2.5 * 24 * hour },
    { account: 'you@x.com', label: 'Weekly', left: 71, resetsAt: now + 3.5 * 24 * hour }
  ]
}

const codex: UsagePool = {
  provider: 'codex',
  name: 'Codex',
  // 8 of 100: low.
  reading: { left: 8, capacity: 100 },
  stale: false,
  activeAccounts: [],
  loggedOutAccounts: [],
  windows: [{ account: 'me@x.com', label: 'Weekly', left: 8 }]
}

/**
 * The shell on a phone at the router's URL over `shown`, the clock at `now`, the live stream's
 * first word sent; the dialogs' chunks loaded.
 */
const mountPhone = (
  shown: ReadonlyArray<VltraRow> = rows,
  setup: (vltra: MemoryVltra) => Effect.Effect<void> = () => Effect.void
) =>
  Effect.gen(function* () {
    yield* TestClock.setTime(now)
    yield* TestMediaQueries.set(phoneQuery, true)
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
      { route, hostRange: '10m', phone: true }
    )

    const connection = yield* Queue.take(vltra.connections)

    yield* Queue.offer(connection, changeOf({ initial: true }))
    yield* play.expect(card('ses_a')).toExist()

    return { play, vltra, sessions, page, connection }
  })

/** `ses_a` and `ses_b` answered; the quotas and the host loaded. */
const withReads = (vltra: MemoryVltra) =>
  Effect.all([
    Ref.set(
      vltra.answers,
      new Map([
        ['ses_a', '## Done\n\nPorted the **header**.'],
        ['ses_b', 'The flaky test is `reload`.']
      ])
    ),
    Ref.set(vltra.usage, { pools: [claude, codex] }),
    Ref.set(vltra.host, busyHost),
    Ref.set(vltra.hostUsage, busyUsage)
  ])

const region = (name: string) => HtmlLocator.role('region', { name })

const button = (name: string | RegExp) => HtmlLocator.role('button', { name })

const sheet = (name: string) => HtmlLocator.role('dialog', { name })

const within = (container: Locator.Locator, locator: Locator.Locator) =>
  Locator.inside(container, locator)

const platform = Layer.merge(shellPlatform(), TestMediaQueries.layer)

layer(platform, { buildPerTest: true })('Shell on a phone', it => {
  it.effect('draws the phone home instead of the header and sidebar, the tab bar at the foot', () =>
    Effect.gen(function* () {
      const { play } = yield* mountPhone()

      yield* play.expect(HtmlLocator.role('banner')).toBeAbsent()
      yield* play.expect(region('State')).toHaveText(/^3need you/)
      yield* play
        .expect(within(region('State'), HtmlLocator.label('Session counts')))
        .toHaveText('1 working')

      // The tab bar: Agents with the needs-you count (not in its name), the gear, `+`.
      const tabs = HtmlLocator.role('navigation', { name: 'Pages' })

      yield* play
        .expect(within(tabs, HtmlLocator.role('link', { name: 'Agents' })))
        .toHaveAttribute('aria-current', 'page')
      yield* play.expect(within(tabs, Locator.attr('data-count'))).toHaveText('3')
      yield* play.expect(within(tabs, HtmlLocator.role('link', { name: 'Settings' }))).toExist()
      yield* play.expect(within(tabs, button('New (launcher)'))).toExist()

      // No pools, no host: no meters.
      yield* play.expect(button('Usage left')).toBeAbsent()
    })
  )

  it.effect('follows the window: wider than lg, the desktop', () =>
    Effect.gen(function* () {
      const { play } = yield* mountPhone()

      yield* TestMediaQueries.set(phoneQuery, false)
      yield* play.expect(HtmlLocator.role('banner')).toExist()
      yield* play.expect(region('State')).toBeAbsent()
      yield* play.expect(HtmlLocator.role('navigation', { name: 'Pages' })).toExist()
    })
  )

  it.effect('cards show the latest answer of finished runs, read once per run', () =>
    Effect.gen(function* () {
      const { play, vltra } = yield* mountPhone(rows, withReads)

      yield* play
        .expect(within(card('ses_a'), Locator.text('Done Ported the header.', { exact: true })))
        .toExist()
      yield* play
        .expect(within(card('ses_b'), Locator.text('The flaky test is reload.', { exact: true })))
        .toExist()
      yield* TestClock.adjust('1 minute')
      assert.deepStrictEqual(
        [...(yield* Ref.get(vltra.summaryReads))].sort(),
        [`ses_a@${now - 5 * 60_000}`, `ses_b@${now - 10 * 60_000}`].sort()
      )
    })
  )

  it.effect('a blocked card keeps its badge, with no Done or Snooze', () =>
    Effect.gen(function* () {
      const { play } = yield* mountPhone()

      yield* play
        .expect(within(card('ses_blocked'), Locator.text('blocked', { exact: true })))
        .toExist()
      yield* play.expect(within(card('ses_blocked'), button('Done'))).toBeAbsent()
      yield* play.expect(within(card('ses_blocked'), button('Snooze'))).toBeAbsent()
    })
  )

  it.effect(
    'a card marks its run done; Snooze opens the sheet: presets, the first green, Cancel',
    () =>
      Effect.gen(function* () {
        const { play, sessions } = yield* mountPhone()

        yield* play.click(within(card('ses_a'), button('Done')))
        yield* play.expect(card('ses_a')).toBeAbsent()
        assert.deepStrictEqual(
          (yield* Ref.get(sessions.writes)).filter(write => write.op !== 'markViewed'),
          [{ op: 'markHandled', sessionID: 'ses_a' }]
        )

        yield* play.click(within(card('ses_b'), button('Snooze')))

        const snooze = sheet('Snooze until')
        const presets = within(snooze, HtmlLocator.role('list', { name: 'When' }))

        yield* play.expect(snooze).toExist()
        yield* play.expect(within(snooze, Locator.text('Fix the flaky test'))).toExist()
        yield* play
          .expect(within(presets, HtmlLocator.role('button', { name: /^Tomorrow/ })))
          .toHaveAttribute('class', /text-attention/)
        yield* play.click(within(snooze, button('Pick a day and time')))
        yield* play
          .expect(within(snooze, HtmlLocator.role('form', { name: 'Pick a day and time' })))
          .toExist()
        yield* play.click(within(snooze, button('Cancel')))
        yield* play.expect(snooze).toBeAbsent()

        yield* play.click(within(card('ses_b'), button('Snooze')))
        yield* play.click(within(presets, HtmlLocator.role('button', { name: /^Tomorrow/ })))
        yield* play.expect(card('ses_b')).toBeAbsent()
      })
  )

  it.effect('a swipe left marks a card done, right opens the snooze picker', () =>
    Effect.gen(function* () {
      const { play, sessions } = yield* mountPhone()

      yield* play
        .expect(card('ses_a'))
        .toHaveAttributes({ 'data-swipe-left': 'true', 'data-swipe-right': 'true' })
      yield* play
        .expect(card('ses_blocked'))
        .toHaveAttributes({ 'data-swipe-left': 'false', 'data-swipe-right': 'false' })

      yield* play.mounted(TrackSwipes, { row: 'ses_a', side: 'left' })
      yield* play.expect(card('ses_a')).toBeAbsent()
      assert.deepStrictEqual(
        (yield* Ref.get(sessions.writes)).filter(write => write.op !== 'markViewed'),
        [{ op: 'markHandled', sessionID: 'ses_a' }]
      )

      yield* play.mounted(TrackSwipes, { row: 'ses_b', side: 'right' })
      yield* play.expect(sheet('Snooze until')).toExist()
    })
  )

  it.effect('a tap opens the session full screen, its bar: back, title over state, Done, ⋯', () =>
    Effect.gen(function* () {
      const { play } = yield* mountPhone()

      yield* play.click(
        within(card('ses_a'), HtmlLocator.role('link', { name: 'Port the header' }))
      )
      assert.strictEqual(yield* currentUrl, '/?session=ses_a')

      const panel = region('Session')

      yield* play.expect(panel).toHaveAttribute('class', /max-lg:fixed max-lg:inset-0/)
      yield* play
        .expect(within(panel, HtmlLocator.role('heading', { name: 'Port the header' })))
        .toExist()
      yield* play.expect(within(panel, Locator.text('finished 5m · vltra'))).toExist()
      yield* play.expect(within(panel, button('Close panel'))).toBeAbsent()

      yield* play.click(within(panel, button('Back to Vltra')))
      assert.strictEqual(yield* currentUrl, '/')
    })
  )

  it.effect('the chat bar marks the run done, and the next that needs you opens', () =>
    Effect.gen(function* () {
      const { play } = yield* mountPhone()

      yield* play.click(
        within(card('ses_a'), HtmlLocator.role('link', { name: 'Port the header' }))
      )
      yield* play.click(within(region('Session'), button(/Done/)))
      assert.strictEqual(yield* currentUrl, '/?session=ses_b')
    })
  )

  it.effect('the chat bar’s ⋯: Snooze…, a new tab, Copy link; Reopen for a done session', () =>
    Effect.gen(function* () {
      const { play, page } = yield* mountPhone()

      yield* play.click(
        within(card('ses_a'), HtmlLocator.role('link', { name: 'Port the header' }))
      )
      yield* play.click(button('More'))

      const menu = sheet('Session')
      const actions = within(menu, HtmlLocator.role('navigation', { name: 'Session actions' }))

      yield* play.expect(actions).toHaveText('Snooze…Open in a new tabCopy link')
      yield* play
        .expect(within(actions, HtmlLocator.role('link', { name: 'Open in a new tab' })))
        .toHaveAttributes({ target: '_blank', href: '/?session=ses_a' })

      yield* play.click(within(actions, button('Copy link')))
      yield* play.expect(menu).toBeAbsent()
      assert.deepStrictEqual(yield* Ref.get(page.copied), ['/?session=ses_a'])
      yield* play.expect(Locator.text('Link copied', { exact: true })).toExist()

      yield* play.click(button('More'))
      yield* play.click(within(actions, button('Snooze…')))
      yield* play.expect(menu).toBeAbsent()
      yield* play.expect(sheet('Snooze until')).toExist()
    })
  )

  it.effect('a done session’s ⋯ offers Reopen', () =>
    Effect.gen(function* () {
      const { play, sessions } = yield* mountPhone()

      yield* play.click(button(/in the last 24 h/))
      yield* play.click(HtmlLocator.role('link', { name: 'Ship the usage line' }))
      yield* play.click(button('More'))
      yield* play.click(
        within(HtmlLocator.role('navigation', { name: 'Session actions' }), button('Reopen'))
      )
      assert.deepStrictEqual(
        (yield* Ref.get(sessions.writes)).filter(write => write.op === 'reopen'),
        [{ op: 'reopen', sessionID: 'ses_done' }]
      )
    })
  )

  it.effect('lists what is working, one line each, with where it runs', () =>
    Effect.gen(function* () {
      const { play } = yield* mountPhone()

      yield* play
        .expect(within(region('Working'), card('ses_busy')))
        .toHaveText(/Wait for CI.*vltra/)
    })
  )

  it.effect('says what wakes first when nothing needs you; tiles fold Snoozed and Done', () =>
    Effect.gen(function* () {
      const quiet = rows.filter(item => ['ses_busy', 'ses_snoozed', 'ses_done'].includes(item.id))
      const { play } = yield* mountPhone([...quiet, row('ses_a', { title: 'Port the header' })])

      yield* play.click(within(card('ses_a'), button('Done')))
      yield* play
        .expect(region('Next up'))
        .toHaveText(/^Next upReview the stats wakes at \d\d:\d\d\.$/)

      const snoozedTile = button(/Snoozed/)

      yield* play.expect(snoozedTile).toHaveAttribute('aria-expanded', 'false')
      yield* play.click(snoozedTile)
      yield* play.expect(snoozedTile).toHaveAttribute('aria-expanded', 'true')
      yield* play.expect(card('ses_snoozed')).toExist()

      yield* play.click(button(/in the last 24 h/))
      yield* play.expect(snoozedTile).toHaveAttribute('aria-expanded', 'false')
      yield* play.expect(card('ses_done')).toExist()
      yield* play.expect(card('ses_snoozed')).toBeAbsent()
    })
  )

  it.effect('the meters: a column per pool and the CPU; their sheets', () =>
    Effect.gen(function* () {
      const { play, vltra } = yield* mountPhone(rows, withReads)
      const usage = button('Usage left')

      yield* play.expect(usage).toHaveText(/Claude161%2d.*Codex8%/)
      yield* play
        .expect(within(usage, HtmlLocator.role('meter', { name: 'Codex' })))
        .toHaveAttribute('data-low', 'true')
      yield* play
        .expect(
          within(
            within(usage, HtmlLocator.role('meter', { name: 'Claude' })),
            Locator.attr('data-filled', 'true')
          )
        )
        .toHaveCount(8)
      yield* play.expect(button('Host load')).toHaveText(/CPU163%/)

      yield* play.click(usage)

      const usageSheet = sheet('Usage left')

      yield* play.expect(within(usageSheet, region('Claude'))).toHaveText(/Claude 161%\/ 200%/)
      yield* play.expect(within(usageSheet, region('Claude'))).toHaveText(/2 accounts · resets 2d/)
    })
  )

  it.effect('the CPU column opens the host’s sheet: every group, read while open', () =>
    Effect.gen(function* () {
      const { play, vltra } = yield* mountPhone(rows, withReads)

      // The host's sheet: panel B with every group, read while open; a session link opens it.
      yield* play.click(button('Host load'))

      const hostSheet = sheet('box')

      yield* play.expect(within(hostSheet, region('Resources'))).toExist()
      assert.deepStrictEqual(yield* Ref.get(vltra.hostUsageReads), ['10m'])
      yield* play.click(
        within(hostSheet, HtmlLocator.role('link', { name: 'EFFECT UI: feat/effect-ui-port' }))
      )
      yield* play.expect(hostSheet).toBeAbsent()
      assert.strictEqual(yield* currentUrl, '/?session=ses_effect')
    })
  )

  it.effect('while merge-queue does not answer the merges column says so', () =>
    Effect.gen(function* () {
      const { play } = yield* mountPhone(rows, withReads)

      const merges = button('Merges: merge-queue unreachable')

      yield* play.expect(merges).toHaveText('Merges—')
      yield* play.click(merges)
      yield* play.expect(sheet('Merges')).toHaveText(/merge-queue unreachable/)
    })
  )

  it.effect('the box’s merges are a column of the meters; a tap opens their sheet', () =>
    Effect.gen(function* () {
      const { play } = yield* mountPhone(rows, vltra =>
        Effect.andThen(withReads(vltra), Ref.set(vltra.merges, busyMerges))
      )

      const merges = button('Merges: 3 running, 2 waiting')

      yield* play.expect(merges).toHaveText('Merges3·2')
      // Between the quotas and the CPU, as in the desktop header.
      yield* play.expect(Locator.tag('main')).toHaveText(/Codex.*Merges3·2.*CPU/)
      yield* play
        .expect(within(merges, HtmlLocator.role('meter', { name: 'Slots' })))
        .toHaveAttribute('aria-valuenow', '50')
      yield* play.click(merges)

      const mergesSheet = sheet('Merges')

      yield* play.expect(mergesSheet).toHaveText(/o-o · prata · 5 merged this hour/)
      yield* play.expect(within(mergesSheet, region('Box'))).toHaveText(/Slots8 of 16/)
      yield* play
        .expect(within(mergesSheet, HtmlLocator.role('list', { name: 'Running' })))
        .toHaveText(/#850 kit lows from #808/)
      yield* play.expect(within(mergesSheet, region('Waiting'))).toExist()
      yield* play.expect(within(mergesSheet, region('Merged · last hour'))).toExist()
    })
  )

  it.effect('the CPU column shows the swap figure in red while OpenCode stalls on memory', () =>
    Effect.gen(function* () {
      const { play } = yield* mountPhone(rows, vltra => Ref.set(vltra.host, swappingHost))

      yield* play.expect(button('Host load')).toHaveText('CPU79%swap')
      yield* play
        .expect(within(button('Host load'), Locator.text('79%', { exact: true })))
        .toHaveAttribute('class', /text-destructive/)
      yield* play
        .expect(within(button('Host load'), HtmlLocator.role('meter', { name: 'CPU' })))
        .toHaveAttribute('aria-valuenow', '93')
    })
  )
})
