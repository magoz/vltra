import type { LauncherEntry, LauncherList, LauncherWorktree } from '#domain/Vltra'
import { assert, layer } from '@effect/vitest'
import { Effect, Layer, Option, Queue, Ref } from 'effect'
import { TestClock } from 'effect/testing'
import { HtmlLocator, HtmlPlay, TestMediaQueries } from 'effect/ui/html/testing'
import { Locator } from 'effect/ui/testing'
import { makeMemoryLaunches } from '../launches/testing/MemoryLaunches.ts'
import { phoneQuery } from '../page/PhoneLayout.ts'
import { makeMemoryPage } from '../page/testing/MemoryPage.ts'
import { LauncherDialogLazy, ShortcutsDialogLazy, SnoozeDialogLazy } from '../Pages.ts'
import { makeMemoryPush } from '../push/testing/MemoryPush.ts'
import { AppRoute } from '../routes.ts'
import { makeMemorySessions } from '../sessions/testing/MemorySessions.ts'
import { makeMemoryUserSettings } from '../settings/testing/MemoryUserSettings.ts'
import { makeMemoryProjects } from '../projects/testing/MemoryProjects.ts'
import { changeOf, now, snapshotOf } from '../testing/Fixtures.ts'
import { boxRepo, launcherList, scratch, vltraRepo } from '../testing/LauncherFixtures.ts'
import { makeMemoryVltra } from '../vltra/testing/MemoryVltra.ts'
import { rows } from './testing/ShellFixtures.ts'
import { card, currentUrl, harnessOf, shellPlatform } from './testing/ShellHarness.ts'

// The launcher on the phone (the Next app's `launcher-phone.test.tsx`): the full-screen list of
// repositories with their worktrees folded, the selection driving the dock, the flat search, and
// the new-worktree form. Android's back (form → list → close) is `LauncherDialog.story.test.ts`'s.

const hour = 60 * 60 * 1000

const tally = { blocked: 0, working: 0, finished: 0, handled: 0 }

const oo = '/home/me/dev/repos/o-o'

/** What differs on some o-o worktrees: w5 works, w9 finished, w12's PR merged. */
const ooChanges = new Map<number, Partial<LauncherWorktree>>([
  [5, { sessions: { ...tally, working: 1 } }],
  [9, { sessions: { ...tally, finished: 1 } }],
  [12, { pr: { state: 'merged', number: 3 } }]
])

/** An o-o worktree `feat/wN`, active `N` hours ago. */
const ooWorktree = (n: number): LauncherWorktree => ({
  directory: `${oo}-w${n}`,
  branch: `feat/w${n}`,
  owner: 'dotfiles',
  pr: { state: 'none' },
  sessions: tally,
  activeAt: now - n * hour,
  ...ooChanges.get(n)
})

/** o-o with 13 worktrees in the launcher's order (latest first). */
const ooEntry: LauncherEntry = {
  kind: 'repo',
  name: 'o-o',
  directory: oo,
  branch: 'main',
  sessions: tally,
  lastActivity: now - 10 * 60 * 1000,
  worktrees: Array.from({ length: 13 }, (_, index) => ooWorktree(index + 1))
}

/** vltra, o-o, box, then the plain folder `scratch`. */
const phoneList = (): LauncherList => {
  const list = launcherList()

  return { ...list, entries: [...list.entries.slice(0, 1), ooEntry, ...list.entries.slice(1)] }
}

const mounted = Effect.gen(function* () {
  yield* TestClock.setTime(now)
  yield* TestMediaQueries.set(phoneQuery, true)
  yield* Effect.promise(() =>
    Promise.all([
      SnoozeDialogLazy.preload(),
      ShortcutsDialogLazy.preload(),
      LauncherDialogLazy.preload()
    ])
  )

  const vltra = yield* makeMemoryVltra(snapshotOf(rows))

  yield* Ref.set(vltra.launcherList, phoneList())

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

  return { play, launches }
})

type Play = Effect.Success<typeof mounted>['play']

const launcher = Locator.attr('aria-label', 'Launcher')

const radio = HtmlLocator.role('radio')

const checked = Locator.and(radio, Locator.attr('aria-checked', 'true'))

/** A row (its whole line: the radio and the box right) by its directory. */
const line = (directory: string) => Locator.attr('data-key', directory)

/** A row's radio by its directory. */
const row = (directory: string) => Locator.inside(line(directory), radio)

const button = (name: string | RegExp) => HtmlLocator.role('button', { name })

const search = HtmlLocator.role('textbox', { name: 'Find a repo or worktree' })

const worktreeRows = Locator.attr('data-kind', 'worktree')

/** An unfolded o-o worktree's row: `feat/wN`. */
const worktree = (n: number) => line(`${oo}-w${n}`)

const repositories = HtmlLocator.role('radiogroup', { name: 'Repositories' })

/** The dock's `IN` line's target. */
const target = (play: Play, text: string) =>
  play.expect(Locator.and(Locator.tag('span'), Locator.text(text))).toExist()

const openLauncher = (play: Play) =>
  Effect.gen(function* () {
    yield* play.click(button('New (launcher)'))
    yield* play.expect(launcher).toExist()
  })

layer(Layer.merge(shellPlatform(), TestMediaQueries.layer), { buildPerTest: true })(
  'The launcher on the phone',
  it => {
    it.effect('lists repositories and folders with what goes on there, the first selected', () =>
      Effect.gen(function* () {
        const { play } = yield* mounted

        yield* openLauncher(play)
        yield* play.expect(HtmlLocator.role('heading', { name: 'New session' })).toExist()
        yield* play.expect(radio).toHaveCount(4)
        yield* play.expect(row(vltraRepo)).toHaveText('vltra4 need you · 2 working · 1m')
        yield* play.expect(row(oo)).toHaveText('o-o10m')
        yield* play.expect(row(scratch)).toHaveText('scratch')

        // Right of each: the worktree count (a fold button), the branch, or `folder`.
        yield* play.expect(button('3 worktrees in vltra')).toHaveText('3')
        yield* play.expect(button('13 worktrees in o-o')).toHaveAttribute('aria-expanded', 'false')
        yield* play.expect(line(boxRepo)).toHaveText('box5hmain')
        yield* play.expect(line(scratch)).toHaveText('scratchfolder')

        yield* play.expect(checked).toHaveCount(1)
        yield* play.expect(checked).toHaveText(/^vltra/)
        yield* target(play, 'vltra · main')
      })
    )

    it.effect(
      "unfolds a repository's worktrees, busy ones first, ten then the rest on demand",
      () =>
        Effect.gen(function* () {
          const { play } = yield* mounted

          yield* openLauncher(play)
          yield* play.click(button('13 worktrees in o-o'))
          yield* play.expect(button('13 worktrees in o-o')).toHaveAttribute('aria-expanded', 'true')
          // Unfolding does not select.
          yield* play.expect(checked).toHaveText(/^vltra/)
          yield* play.expect(worktreeRows).toHaveCount(10)
          yield* play.expect(worktree(5)).toHaveText('└feat/w55h1 working')
          yield* play.expect(worktree(9)).toHaveText('└feat/w99h1 needs you')
          yield* play
            .expect(repositories)
            .toHaveText(
              /└feat\/w5.*└feat\/w9.*└feat\/w1\d+h.*└feat\/w2\d+h.*└feat\/w10\d+h3 more · show/
            )
          yield* play.expect(worktree(11)).toBeAbsent()

          yield* play.click(button('3 more · show'))
          yield* play.expect(worktreeRows).toHaveCount(13)
          yield* play.expect(worktree(12)).toHaveText('└feat/w1212hmerged · retire')
          yield* play.expect(button(/more · show/)).toBeAbsent()

          yield* play.click(button('13 worktrees in o-o'))
          yield* play.expect(worktreeRows).toHaveCount(0)
        })
    )

    it.effect('selects a tapped row; the dock acts there', () =>
      Effect.gen(function* () {
        const { play, launches } = yield* mounted

        yield* openLauncher(play)
        yield* play.click(button('13 worktrees in o-o'))
        yield* play.click(row(`${oo}-w9`))
        yield* play.expect(checked).toHaveText(/^└feat\/w9/)
        yield* target(play, 'o-o · feat/w9')

        yield* play.click(row(scratch))
        yield* target(play, 'scratch')
        // A plain folder has no worktrees.
        yield* play.expect(button('New worktree…')).toBeDisabled()

        yield* play.click(row(oo))
        yield* target(play, 'o-o · main')
        yield* play.click(button('New session'))
        assert.deepStrictEqual(yield* Ref.get(launches.created), [oo])
        yield* play.expect(launcher).toBeAbsent()
        assert.strictEqual(yield* currentUrl, '/?session=ses_new_1')
      })
    )

    it.effect('folding the selected worktree away selects its repository', () =>
      Effect.gen(function* () {
        const { play } = yield* mounted

        yield* openLauncher(play)
        yield* play.click(button('13 worktrees in o-o'))
        yield* play.click(row(`${oo}-w3`))
        yield* play.click(button('13 worktrees in o-o'))
        yield* target(play, 'o-o · main')
        yield* play.expect(checked).toHaveText(/^o-o/)
      })
    )

    it.effect('searches into one flat list, the match marked, the first match selected', () =>
      Effect.gen(function* () {
        const { play } = yield* mounted

        yield* openLauncher(play)
        yield* play.type(search, 'done')
        yield* play.expect(HtmlLocator.role('radiogroup', { name: 'Matches' })).toExist()
        yield* play.expect(radio).toHaveCount(1)
        yield* play.expect(radio).toHaveText('vltrafeat/done')
        yield* play.expect(Locator.tag('mark')).toHaveText('done')
        yield* target(play, 'vltra · feat/done')

        // Repositories and worktrees together; a tap moves the selection.
        yield* play.type(search, 'w12')
        yield* play.expect(checked).toHaveCount(1)
        yield* play.expect(checked).toHaveText('o-o12hfeat/w12')
        yield* play.type(search, 'o-o')
        yield* play.expect(checked).toHaveText('main10mo-o')
        yield* play.click(row(`${oo}-w3`))
        yield* play.expect(checked).toHaveText('o-o3hfeat/w3')
        yield* target(play, 'o-o · feat/w3')
      })
    )

    it.effect('creates a worktree from the form: task, suggested branch, Create in the dock', () =>
      Effect.gen(function* () {
        const { play, launches } = yield* mounted

        yield* openLauncher(play)
        yield* play.click(row(oo))
        yield* play.click(button('New worktree…'))
        yield* play.expect(HtmlLocator.role('heading', { name: 'New worktree in o-o' })).toExist()

        const task = HtmlLocator.role('textbox', { name: 'Task' })

        yield* play.type(task, 'Port the worker')
        // Enter is a new line on the phone, never Create.
        yield* play.focus(task)
        yield* play.press('Enter')
        yield* play.expectIgnored()
        assert.deepStrictEqual(yield* Ref.get(launches.launched), [])

        yield* TestClock.adjust('600 millis')
        yield* play
          .expect(HtmlLocator.role('textbox', { name: 'Branch' }))
          .toHaveValue('feat/port-the-worker')
        yield* play.expect(Locator.text('suggested')).toExist()

        yield* play.click(button('Create worktree'))
        assert.deepStrictEqual(yield* Ref.get(launches.launched), [
          { repoDir: oo, branch: 'feat/port-the-worker', task: 'Port the worker' }
        ])
        yield* play.expect(launcher).toBeAbsent()
        yield* play.expect(Locator.text('Provisioning feat/port-the-worker…')).toExist()
      })
    )

    it.effect('back from the form returns to the list, the task kept; back there closes', () =>
      Effect.gen(function* () {
        const { play } = yield* mounted
        const task = HtmlLocator.role('textbox', { name: 'Task' })

        yield* openLauncher(play)
        yield* play.click(button('New worktree…'))
        yield* play.type(task, 'Keep me')
        yield* play.click(button('Back to the list'))
        yield* play.expect(task).toBeAbsent()
        yield* play.expect(HtmlLocator.role('heading', { name: 'New session' })).toExist()

        yield* play.click(button('New worktree…'))
        yield* play.expect(task).toHaveValue('Keep me')
        yield* play.click(button('Back to the list'))
        yield* play.click(button('Close'))
        yield* play.expect(launcher).toBeAbsent()
      })
    )
  }
)
