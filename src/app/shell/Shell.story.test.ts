import { assert, describe, it } from '@effect/vitest'
import { Effect, Predicate } from 'effect'
import { Component, Router } from 'effect/ui'
import { Story } from 'effect/ui/testing'
import type { VltraRow } from '#domain/Vltra'
import { now, row } from '../testing/Fixtures.ts'
import {
  CloseToast,
  SaveOpenSection,
  ShellNoDeps,
  ShowToast,
  undoWindow,
  WriteSession
} from './Shell.ts'
import { SessionWrite, ShellEvents, ShellMessage } from './ShellModel.ts'
import { loadedQueries, routeAt, rows, shellAt } from './testing/ShellFixtures.ts'

// The shell's update: Done, Undo, Reopen, Snooze and Wake as optimistic overrides with their toasts
// (the Next app's `use-handled.test.tsx`), the open session's moves and the dock's section.

const props = (url: string) => ({ route: routeAt(url), openSection: null })

/** A story at `url` with every query loaded (the vltra of `shown`). */
const storyAt = (
  url: string,
  fields: Parameters<typeof shellAt>[1] = {},
  shown: ReadonlyArray<VltraRow> = rows
) =>
  Effect.map(Story.make(ShellNoDeps, props(url)), story =>
    story.given(shellAt(url, fields), loadedQueries(shown))
  )

const doneWrite = (sessionID: string) =>
  WriteSession.make({
    sessionID,
    write: SessionWrite.MarkHandled(),
    target: 'handled',
    failure: 'Could not mark done',
    toast: `handled:${sessionID}`
  })

const doneToast = (sessionID: string, title: string) =>
  ShowToast.make({
    id: `handled:${sessionID}`,
    type: 'message-undo',
    title: 'Done',
    description: title,
    timeout: undoWindow
  })

const routerCommands = new Set(['effect/ui/Router/Push', 'effect/ui/Router/Replace'])

/** The routes the pending Router pushes and replaces go to. */
const pendingRoutes = (story: {
  readonly pending: ReadonlyArray<{
    readonly command: { readonly name: string; readonly args: unknown }
  }>
}) =>
  story.pending.flatMap(({ command }) =>
    routerCommands.has(command.name) && Predicate.hasProperty(command.args, 'route')
      ? [command.args.route]
      : []
  )

describe('Shell', () => {
  it.effect('Done shows at once, raises a toast with Undo, and Undo reopens after the write', () =>
    Effect.gen(function* () {
      const story = yield* storyAt('/')

      story.send(ShellMessage.ClickedDone({ sessionID: 'ses_a' }))
      assert.strictEqual(story.model.overrides.get('ses_a')?.target, 'handled')
      story.expectExact(doneWrite('ses_a'), doneToast('ses_a', 'Port the header'))
      story.resolve(ShowToast, Component.noop)

      // Undo while the write is still out: queued behind it, shown at once.
      story.send(ShellMessage.PressedToastAction({ id: 'handled:ses_a' }))
      assert.strictEqual(story.model.overrides.get('ses_a')?.target, 'finished')
      assert.strictEqual(story.model.undos.size, 0)
      story.expectExact(
        doneWrite('ses_a'),
        WriteSession.make({
          sessionID: 'ses_a',
          write: SessionWrite.Reopen(),
          target: 'finished',
          failure: 'Could not undo',
          toast: null
        })
      )
      story.resolve(WriteSession, ShellMessage.SucceededWriteSession({ sessionID: 'ses_a' }))
      story.resolve(WriteSession, ShellMessage.SucceededWriteSession({ sessionID: 'ses_a' }))

      // A second press of the same toast's Undo does nothing.
      story.send(ShellMessage.PressedToastAction({ id: 'handled:ses_a' }))
      story.expectNone()
    })
  )

  it.effect('a refused Done shows the row again, closes its toast and says why', () =>
    Effect.gen(function* () {
      const story = yield* storyAt('/')

      story.send(ShellMessage.ClickedDone({ sessionID: 'ses_a' }))
      story.resolve(ShowToast, Component.noop)
      story.resolve(
        WriteSession,
        ShellMessage.FailedWriteSession({
          sessionID: 'ses_a',
          target: 'handled',
          failure: 'Could not mark done',
          message: 'Session not found',
          toast: 'handled:ses_a'
        })
      )
      assert.isFalse(story.model.overrides.has('ses_a'))
      story.expectExact(
        ShowToast.make({
          id: 'error:1',
          type: 'error',
          title: 'Could not mark done: Session not found'
        }),
        CloseToast.make({ id: 'handled:ses_a' })
      )
      story.resolve(ShowToast, Component.noop)
      story.resolve(CloseToast, Component.noop)
    })
  )

  it.effect('Done on the open session opens the next one that needs me', () =>
    Effect.gen(function* () {
      const story = yield* storyAt('/?session=ses_a', { pushedOn: 'agents' })

      story.send(ShellMessage.ClickedDone({ sessionID: 'ses_a' }))
      assert.deepStrictEqual(pendingRoutes(story), [routeAt('/?session=ses_b')])
      story.resolve(ShowToast, Component.noop)
      story.resolve(Router.Replace, 'navigated')
      story.resolve(WriteSession, ShellMessage.SucceededWriteSession({ sessionID: 'ses_a' }))
      story.subscription(
        'effect/ui/Router',
        ShellMessage.ChangedRoute({ route: routeAt('/?session=ses_b') })
      )
      // Vltra pushed the session's entry on this tab: it stays the way back.
      assert.strictEqual(story.model.pushedOn, 'agents')

      // The last of the list: the one before it opens.
      story.send(ShellMessage.ClickedDone({ sessionID: 'ses_b' }))
      assert.deepStrictEqual(pendingRoutes(story), [routeAt('/?session=ses_blocked')])
      story.resolve(ShowToast, Component.noop)
      story.resolve(Router.Replace, 'navigated')
      story.resolve(WriteSession, ShellMessage.SucceededWriteSession({ sessionID: 'ses_b' }))
    })
  )

  it.effect('Done on the last session that needs me closes it: the empty state', () =>
    Effect.gen(function* () {
      const story = yield* storyAt('/?session=ses_a', { pushedOn: 'agents' }, [row('ses_a')])

      story.send(ShellMessage.ClickedDone({ sessionID: 'ses_a' }))
      story.expectExact(doneWrite('ses_a'), doneToast('ses_a', 'ses_a'), Router.Back)
      story.resolve(ShowToast, Component.noop)
      story.resolve(Router.Back, 'navigated')
      story.resolve(WriteSession, ShellMessage.SucceededWriteSession({ sessionID: 'ses_a' }))
    })
  )

  it.effect('Done on a row that is not open leaves the open session', () =>
    Effect.gen(function* () {
      const story = yield* storyAt('/?session=ses_busy')

      story.send(ShellMessage.ClickedDone({ sessionID: 'ses_a' }))
      story.expectExact(doneWrite('ses_a'), doneToast('ses_a', 'Port the header'))
      story.resolve(ShowToast, Component.noop)
      story.resolve(WriteSession, ShellMessage.SucceededWriteSession({ sessionID: 'ses_a' }))
    })
  )

  it.effect('Snooze picks a time in the picker; Undo wakes it, or restores a resnooze', () =>
    Effect.gen(function* () {
      const story = yield* storyAt('/')
      const until = now + 21 * 60 * 60_000

      story.send(ShellMessage.ClickedSnooze({ sessionID: 'ses_a' }))
      assert.strictEqual(story.model.snoozing, 'ses_a')
      story.send(ShellMessage.ChoseSnoozeDialog({ until }))
      assert.isNull(story.model.snoozing)
      assert.deepStrictEqual(story.model.overrides.get('ses_a')?.target, 'snoozed')
      story.expectExact(
        WriteSession.make({
          sessionID: 'ses_a',
          write: SessionWrite.Snooze({ until }),
          target: 'snoozed',
          failure: 'Could not snooze',
          toast: 'handled:ses_a'
        }),
        ShowToast.make({
          id: 'handled:ses_a',
          type: 'message-undo',
          title: 'Snoozed until tomorrow 9:00',
          description: 'Port the header',
          timeout: undoWindow
        })
      )
      story.resolve(ShowToast, Component.noop)
      story.resolve(WriteSession, ShellMessage.SucceededWriteSession({ sessionID: 'ses_a' }))
      assert.deepStrictEqual(story.model.undos.get('handled:ses_a'), {
        sessionID: 'ses_a',
        undo: 'unsnooze'
      })

      // A snoozed session snoozed again: Undo puts back its earlier time.
      story.send(ShellMessage.ClickedSnooze({ sessionID: 'ses_snoozed' }))
      story.send(ShellMessage.ChoseSnoozeDialog({ until }))
      assert.deepStrictEqual(story.model.undos.get('handled:ses_snoozed'), {
        sessionID: 'ses_snoozed',
        undo: 'resnooze',
        until: now + 60 * 60_000
      })
      story.resolve(ShowToast, Component.noop)
      story.send(ShellMessage.PressedToastAction({ id: 'handled:ses_snoozed' }))
      assert.deepStrictEqual(story.model.overrides.get('ses_snoozed'), {
        target: 'snoozed',
        until: now + 60 * 60_000,
        base: loadedQueries().live.rows.get('ses_snoozed') ?? assert.fail('listed')
      })
      story.resolve(WriteSession, ShellMessage.SucceededWriteSession({ sessionID: 'ses_snoozed' }))
      story.resolve(WriteSession, ShellMessage.SucceededWriteSession({ sessionID: 'ses_snoozed' }))
    })
  )

  it.effect('Reopen and Wake show at once, with no toast unless they fail', () =>
    Effect.gen(function* () {
      const story = yield* storyAt('/')

      story.send(ShellMessage.ClickedReopen({ sessionID: 'ses_done' }))
      story.send(ShellMessage.ClickedWake({ sessionID: 'ses_snoozed' }))
      assert.strictEqual(story.model.overrides.get('ses_done')?.target, 'finished')
      assert.strictEqual(story.model.overrides.get('ses_snoozed')?.target, 'awake')
      story.expectExact(
        WriteSession.make({
          sessionID: 'ses_done',
          write: SessionWrite.Reopen(),
          target: 'finished',
          failure: 'Could not reopen',
          toast: null
        }),
        WriteSession.make({
          sessionID: 'ses_snoozed',
          write: SessionWrite.Unsnooze(),
          target: 'awake',
          failure: 'Could not bring it back',
          toast: null
        })
      )
      story.resolve(WriteSession, ShellMessage.SucceededWriteSession({ sessionID: 'ses_done' }))
      story.resolve(
        WriteSession,
        ShellMessage.FailedWriteSession({
          sessionID: 'ses_snoozed',
          target: 'awake',
          failure: 'Could not bring it back',
          message: 'Vltra did not answer',
          toast: null
        })
      )
      assert.isFalse(story.model.overrides.has('ses_snoozed'))
      story.expectExact(
        ShowToast.make({
          id: 'error:1',
          type: 'error',
          title: 'Could not bring it back: Vltra did not answer'
        })
      )
      story.resolve(ShowToast, Component.noop)
    })
  )

  it.effect('opens a session in a history entry of its own, which Escape goes back from', () =>
    Effect.gen(function* () {
      const story = yield* storyAt('/')

      story.send(ShellMessage.ClickedSession({ sessionID: 'ses_a' }))
      assert.strictEqual(story.model.pushedOn, 'agents')
      assert.deepStrictEqual(pendingRoutes(story), [routeAt('/?session=ses_a')])
      story.resolve(Router.Push, 'navigated')
      story.subscription(
        'effect/ui/Router',
        ShellMessage.ChangedRoute({ route: routeAt('/?session=ses_a') })
      )

      // Another session takes its place.
      story.send(ShellMessage.PressedKey({ key: 'down' }))
      assert.deepStrictEqual(pendingRoutes(story), [routeAt('/?session=ses_b')])
      story.resolve(Router.Replace, 'navigated')
      story.subscription(
        'effect/ui/Router',
        ShellMessage.ChangedRoute({ route: routeAt('/?session=ses_b') })
      )

      story.send(ShellMessage.PressedKey({ key: 'escape' }))
      story.expectExact(Router.Back)
      story.resolve(Router.Back, 'navigated')
      assert.isNull(story.model.pushedOn)
    })
  )

  it.effect('closes in place a session it did not open (a link), and one that left the list', () =>
    Effect.gen(function* () {
      const story = yield* storyAt('/?session=ses_a')

      story.send(ShellMessage.RequestedCloseSessionPanel())
      assert.deepStrictEqual(pendingRoutes(story), [routeAt('/')])
      story.resolve(Router.Replace, 'navigated')

      const gone = yield* storyAt('/?session=ses_gone', { listedOpen: 'ses_gone' })

      gone.send(ShellMessage.LeftOpenSession({ sessionID: 'ses_gone' }))
      assert.isNull(gone.model.listedOpen)
      assert.deepStrictEqual(pendingRoutes(gone), [routeAt('/')])
      gone.resolve(Router.Replace, 'navigated')
    })
  )

  it.effect('j / k stop on a docked header; Enter folds it, kept for this browser', () =>
    Effect.gen(function* () {
      const story = yield* storyAt('/?session=ses_b')

      // The last needs-me row is open: `j` goes on to the Working header.
      story.send(ShellMessage.PressedKey({ key: 'down' }))
      assert.deepStrictEqual(story.model.cursor, {
        key: 'section:working',
        index: 3,
        under: 'ses_b'
      })
      story.expectNone()

      story.send(ShellMessage.PressedKey({ key: 'enter' }))
      assert.strictEqual(story.model.openSection, 'working')
      story.expectExact(SaveOpenSection.make({ section: 'working' }))
      story.resolve(SaveOpenSection, Component.noop)

      // Its rows follow its header: `j` opens the working session.
      story.send(ShellMessage.PressedKey({ key: 'down' }))
      assert.deepStrictEqual(pendingRoutes(story), [routeAt('/?session=ses_busy')])
      assert.isNull(story.model.cursor)
      story.resolve(Router.Replace, 'navigated')

      // A click folds it again.
      story.send(ShellMessage.ClickedSection({ section: 'working' }))
      assert.isNull(story.model.openSection)
      story.expectExact(SaveOpenSection.make({ section: null }))
      story.resolve(SaveOpenSection, Component.noop)
    })
  )

  it.effect('`e` marks the open session done and opens the next; `s` opens the picker', () =>
    Effect.gen(function* () {
      const story = yield* storyAt('/?session=ses_a')

      story.send(ShellMessage.PressedKey({ key: 'snooze' }))
      assert.strictEqual(story.model.snoozing, 'ses_a')
      story.send(ShellMessage.RequestedCloseSnoozeDialog())
      assert.isNull(story.model.snoozing)

      story.send(ShellMessage.PressedKey({ key: 'done' }))
      story.expectHas(doneWrite('ses_a'))
      assert.deepStrictEqual(pendingRoutes(story), [routeAt('/?session=ses_b')])
      story.resolve(ShowToast, Component.noop)
      story.resolve(Router.Replace, 'navigated')
      story.resolve(WriteSession, ShellMessage.SucceededWriteSession({ sessionID: 'ses_a' }))
    })
  )

  it.effect('the filter and its key: a pick replaces the URL, keeping the open session', () =>
    Effect.gen(function* () {
      const story = yield* storyAt('/?session=ses_a')

      story.send(ShellMessage.PressedKey({ key: 'filter' }))
      assert.isTrue(story.model.filterOpen)
      story.send(ShellMessage.PickedProjectFilter({ project: 'prj_vltra' }))
      assert.isFalse(story.model.filterOpen)
      assert.deepStrictEqual(pendingRoutes(story), [routeAt('/?project=prj_vltra&session=ses_a')])
      story.resolve(Router.Replace, 'navigated')
    })
  )

  it.effect('`+ New session` asks the root for the launcher', () =>
    Effect.gen(function* () {
      const story = yield* storyAt('/')

      story.send(ShellMessage.ClickedNewSession())
      story.emitted(ShellEvents.RequestedLauncher())
    })
  )
})
