import type { Launch } from '#domain/Vltra'
import { LaunchRefused } from '#domain/LaunchRpcs'
import { assert, layer } from '@effect/vitest'
import { Effect, Layer, Option, Queue, Ref } from 'effect'
import { TestClock } from 'effect/testing'
import { HtmlLocator, HtmlPlay } from 'effect/ui/html/testing'
import { Locator } from 'effect/ui/testing'
import { makeMemoryLaunches } from '../launches/testing/MemoryLaunches.ts'
import { makeMemoryPage } from '../page/testing/MemoryPage.ts'
import { LauncherDialogLazy, ShortcutsDialogLazy, SnoozeDialogLazy } from '../Pages.ts'
import { makeMemoryPush } from '../push/testing/MemoryPush.ts'
import { AppRoute } from '../routes.ts'
import { makeMemorySessions } from '../sessions/testing/MemorySessions.ts'
import { makeMemoryUserSettings } from '../settings/testing/MemoryUserSettings.ts'
import { makeMemoryProjects } from '../projects/testing/MemoryProjects.ts'
import { changeOf, now, row, snapshotOf } from '../testing/Fixtures.ts'
import { launcherList, scratch, vltraRepo } from '../testing/LauncherFixtures.ts'
import { makeMemoryVltra } from '../vltra/testing/MemoryVltra.ts'
import { rows } from './testing/ShellFixtures.ts'
import { card, currentUrl, harnessOf, shellPlatform } from './testing/ShellHarness.ts'

// The launcher on the desktop (the Next app's `launcher.test.tsx` "launcher palette" and "pending
// launches", `launcher-actions.ts`): the palette, its keys and actions, the new-worktree form,
// and the launch opening once ready.

const mounted = Effect.gen(function* () {
  yield* TestClock.setTime(now)
  yield* Effect.promise(() =>
    Promise.all([
      SnoozeDialogLazy.preload(),
      ShortcutsDialogLazy.preload(),
      LauncherDialogLazy.preload()
    ])
  )

  const vltra = yield* makeMemoryVltra(snapshotOf(rows))

  yield* Ref.set(vltra.launcherList, launcherList())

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
    { route, hostRange: '10m', phone: false }
  )

  const connection = yield* Queue.take(vltra.connections)

  yield* Queue.offer(connection, changeOf({ initial: true }))
  yield* play.expect(card('ses_a')).toExist()

  return { play, vltra, launches, connection }
})

const palette = Locator.attr('aria-label', 'Launcher')

const option = HtmlLocator.role('option')

const highlighted = Locator.and(option, Locator.attr('aria-selected', 'true'))

const filter = HtmlLocator.role('textbox', { name: 'Filter repositories and worktrees' })

const action = (name: RegExp) => HtmlLocator.role('button', { name })

const task = HtmlLocator.role('textbox', { name: 'Task' })

const branch = HtmlLocator.role('textbox', { name: 'Branch' })

const openPalette = (play: Effect.Success<typeof mounted>['play']) =>
  Effect.gen(function* () {
    yield* play.press('c')
    yield* play.expect(palette).toExist()
    // The dialog focuses its filter in a browser (`initialFocus`); the test host has no focus moves.
    yield* play.focus(filter)
  })

const provisioning: Launch = {
  id: 'launch_1',
  repo: vltraRepo,
  repoName: 'vltra',
  branch: 'fix/flaky-test',
  task: 'Fix the flaky test',
  status: 'provisioning',
  startedAt: now,
  updatedAt: now
}

const ready = (sessionID: string): Launch => ({ ...provisioning, status: 'ready', sessionID })

layer(shellPlatform(), { buildPerTest: true })('Launcher', it => {
  it.effect('opens on c: repositories by activity, their worktrees, the first row’s actions', () =>
    Effect.gen(function* () {
      const { play } = yield* mounted

      yield* play.expect(palette).toBeAbsent()
      yield* openPalette(play)
      yield* play.expect(option).toHaveCount(6)
      yield* play.expect(highlighted).toHaveText(/^vltra/)
      // Under their repository, worktrees go by branch alone.
      yield* play
        .expect(Locator.and(option, Locator.attr('id', 'launcher-row-1')))
        .toHaveText(/^└ feat\/x#7 open1 working3h$/)
      yield* play
        .expect(Locator.and(option, Locator.attr('id', 'launcher-row-3')))
        .toHaveText(/pi\/thing.*pi/)
      yield* play.expect(action(/New session in vltra/)).toExist()
      yield* play.expect(action(/New worktree in vltra…/)).toExist()
    })
  )

  it.effect('moves with ↑ ↓ (and j k from the list); a click highlights; the actions follow', () =>
    Effect.gen(function* () {
      const { play } = yield* mounted

      yield* openPalette(play)
      yield* play.press('ArrowDown')
      yield* play.expect(highlighted).toHaveText(/^└ feat\/x/)
      yield* play.expect(action(/New session in vltra · feat\/x/)).toExist()
      yield* play.press('ArrowUp')
      yield* play.expect(highlighted).toHaveText(/^vltra/)

      // j and k from the list, not from the filter (there they are letters).
      yield* play.focus(HtmlLocator.role('listbox'))
      yield* play.press('j')
      yield* play.press('j')
      yield* play.expect(highlighted).toHaveText(/^└ feat\/done/)
      yield* play.press('k')
      yield* play.expect(highlighted).toHaveText(/^└ feat\/x/)

      yield* play.click(Locator.and(option, Locator.attr('id', 'launcher-row-4')))
      yield* play.expect(highlighted).toHaveText(/^box/)
      yield* play.expect(action(/New worktree in box…/)).toExist()
    })
  )

  it.effect('Enter starts a new session in the highlighted checkout and opens it', () =>
    Effect.gen(function* () {
      const { play, launches, connection } = yield* mounted

      yield* openPalette(play)
      yield* play.type(filter, 'done')
      yield* play.expect(option).toHaveCount(1)
      yield* play.expect(highlighted).toHaveText(/^└ vltra · feat\/done/)
      yield* play.press('Enter')
      assert.deepStrictEqual(yield* Ref.get(launches.created), [`${vltraRepo}-feat-done`])
      yield* play.expect(palette).toBeAbsent()
      assert.strictEqual(yield* currentUrl, '/?session=ses_new_1')
      yield* play.expect(Locator.text('New session in vltra · feat/done')).toExist()
      // The create response beat the live row: open Rune immediately with the confirmed ID.
      yield* play.expect(Locator.text('not listed in Vltra', { exact: false })).toBeAbsent()
      yield* play.expect(Locator.attr('title', 'New session')).toExist()
      yield* Queue.offer(connection, changeOf({ rows: [row('ses_new_1', { title: 'New task' })] }))
      yield* play.expect(Locator.attr('title', 'New task')).toExist()
      yield* play.expect(Locator.tag('iframe')).toHaveCount(1)
    })
  )

  it.effect('a refused new session says why and keeps the palette', () =>
    Effect.gen(function* () {
      const { play, launches } = yield* mounted

      yield* Ref.set(launches.refusing, Option.some('Not a checkout'))
      yield* openPalette(play)
      yield* play.press('Enter')
      yield* play.expect(Locator.text('Could not start a session: Not a checkout')).toExist()
      yield* play.expect(palette).toExist()
    })
  )

  it.effect('offers a plain folder a new session only', () =>
    Effect.gen(function* () {
      const { play, launches } = yield* mounted

      yield* openPalette(play)
      yield* play.type(filter, 'scratch')
      yield* play.expect(highlighted).toHaveText(/^scratchfolder/)
      yield* play.expect(action(/New worktree/)).toBeAbsent()
      yield* play.press('Enter', { shift: true })
      yield* play.expect(task).toBeAbsent()
      yield* play.click(action(/New session in scratch/))
      assert.deepStrictEqual(yield* Ref.get(launches.created), [scratch])
    })
  )

  it.effect('a new worktree: the task, a suggestion 600 ms after typing stops, Create', () =>
    Effect.gen(function* () {
      const { play, launches } = yield* mounted

      yield* openPalette(play)
      yield* play.press('Enter', { shift: true })
      yield* play.expect(HtmlLocator.role('heading', { name: 'New worktree in vltra' })).toExist()
      yield* play.type(task, 'Fix the flaky test')
      yield* play.expect(Locator.text('suggesting…')).toExist()
      yield* TestClock.adjust('599 millis')
      assert.deepStrictEqual(yield* Ref.get(launches.suggested), [])
      yield* TestClock.adjust('1 millis')
      assert.deepStrictEqual(yield* Ref.get(launches.suggested), ['Fix the flaky test'])
      yield* play.expect(branch).toHaveValue('fix/flaky-test')
      yield* play.expect(Locator.text('suggested (from the task)')).toExist()

      // A branch edited by hand: no more suggestions, and Create takes it.
      yield* play.type(branch, 'fix/flaky')
      yield* play.type(task, 'Fix the flaky test for good')
      yield* TestClock.adjust('1 second')
      assert.deepStrictEqual(yield* Ref.get(launches.suggested), ['Fix the flaky test'])
      yield* play.click(HtmlLocator.role('button', { name: 'Create' }))
      assert.deepStrictEqual(yield* Ref.get(launches.launched), [
        { repoDir: vltraRepo, branch: 'fix/flaky', task: 'Fix the flaky test for good' }
      ])
      yield* play.expect(palette).toBeAbsent()
      yield* play.expect(Locator.text('Provisioning fix/flaky…')).toExist()
    })
  )

  it.effect('Enter in the task creates at once, asking for the suggestion first', () =>
    Effect.gen(function* () {
      const { play, launches } = yield* mounted

      yield* Ref.set(launches.model, Option.some('fix/model-branch'))
      yield* openPalette(play)
      yield* play.press('Enter', { shift: true })
      yield* play.type(task, 'Fix the flaky test')
      yield* play.focus(task)
      yield* play.press('Enter')
      assert.deepStrictEqual(yield* Ref.get(launches.launched), [
        { repoDir: vltraRepo, branch: 'fix/model-branch', task: 'Fix the flaky test' }
      ])
    })
  )

  it.effect('Create shares a slow preview and sends only one launch', () =>
    Effect.gen(function* () {
      const { play, launches } = yield* mounted
      yield* Ref.set(launches.model, Option.some('fix/slow-preview'))
      yield* Ref.set(launches.beforeSuggestion, Effect.sleep('5 seconds'))
      yield* openPalette(play)
      yield* play.press('Enter', { shift: true })
      yield* play.type(task, 'Fix preview')
      yield* TestClock.adjust('1 second')
      yield* play.click(action(/^Create$/))
      yield* TestClock.adjust('5 seconds')
      assert.deepStrictEqual(yield* Ref.get(launches.suggested), ['Fix preview'])
      assert.deepStrictEqual(yield* Ref.get(launches.launched), [
        { repoDir: vltraRepo, task: 'Fix preview', branch: 'fix/slow-preview' }
      ])
    })
  )

  it.effect('a lost or stalled suggestion request settles on an editable branch', () =>
    Effect.gen(function* () {
      const { play, launches } = yield* mounted
      yield* Ref.set(
        launches.beforeSuggestion,
        Effect.fail(new LaunchRefused({ message: 'Offline' }))
      )
      yield* openPalette(play)
      yield* play.press('Enter', { shift: true })
      yield* play.type(task, 'Fix the row')
      yield* TestClock.adjust('600 millis')
      yield* play.expect(branch).toHaveValue('fix/row')
      assert.deepStrictEqual(yield* Ref.get(launches.suggested), ['Fix the row', 'Fix the row'])

      yield* Ref.set(launches.beforeSuggestion, Effect.never)
      yield* play.type(task, 'Fix the column')
      yield* play.expect(branch).toHaveValue('')
      yield* TestClock.adjust('16 seconds')
      yield* play.expect(branch).toHaveValue('fix/column')
      yield* play.expect(Locator.text('suggesting…')).toBeAbsent()
      yield* play.type(branch, 'fix/manual')
      yield* play.click(action(/^Create$/))
      assert.deepStrictEqual(yield* Ref.get(launches.launched), [
        { repoDir: vltraRepo, task: 'Fix the column', branch: 'fix/manual' }
      ])
    })
  )

  it.effect('a refused launch keeps the form with the reason', () =>
    Effect.gen(function* () {
      const { play, launches } = yield* mounted

      yield* openPalette(play)
      yield* play.press('Enter', { shift: true })
      yield* play.type(task, 'Fix the flaky test')
      yield* Ref.set(launches.refusing, Option.some('The branch exists'))
      yield* play.focus(task)
      yield* play.press('Enter')
      yield* play.expect(HtmlLocator.role('alert')).toHaveText('The branch exists')
      yield* play.expect(task).toExist()
    })
  )

  it.effect(
    'a launch started here opens once ready; not when something else opened meanwhile',
    () =>
      Effect.gen(function* () {
        const { play, connection } = yield* mounted

        yield* openPalette(play)
        yield* play.press('Enter', { shift: true })
        yield* play.type(task, 'Fix the flaky test')
        yield* play.focus(task)
        yield* play.press('Enter')
        yield* play.expect(Locator.text('Provisioning fix/flaky-test…')).toExist()
        yield* Queue.offer(connection, changeOf({ launches: [provisioning] }))
        yield* play.expect(Locator.text('provisioning…')).toExist()
        assert.strictEqual(yield* currentUrl, '/')
        yield* Queue.offer(connection, changeOf({ launches: [ready('ses_worktree')] }))
        yield* play.expect(Locator.text('provisioning…')).toBeAbsent()
        assert.strictEqual(yield* currentUrl, '/?session=ses_worktree')
        yield* play.expect(Locator.tag('iframe')).toExist()
        yield* play.expect(Locator.text('not listed in Vltra', { exact: false })).toBeAbsent()

        // Another launch, then the user opens a session: it stays listed to click.
        yield* openPalette(play)
        yield* play.press('Enter', { shift: true })
        yield* play.type(task, 'Second task')
        yield* play.focus(task)
        yield* play.press('Enter')
        yield* play.click(HtmlLocator.role('link', { name: 'Port the header' }))
        yield* Queue.offer(
          connection,
          changeOf({ launches: [{ ...provisioning, id: 'launch_2' }] })
        )
        yield* play.expect(Locator.text('provisioning…')).toExist()
        yield* Queue.offer(
          connection,
          changeOf({ launches: [{ ...ready('ses_busy'), id: 'launch_2' }] })
        )
        yield* play.expect(Locator.text('provisioning…')).toBeAbsent()
        assert.strictEqual(yield* currentUrl, '/?session=ses_a')
      })
  )
})
