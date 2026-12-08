import { assert, describe, it } from '@effect/vitest'
import { Effect } from 'effect'
import { Component, Router } from 'effect/ui'
import { Story } from 'effect/ui/testing'
import {
  CheckPageBusy,
  CheckVersion,
  DismissLaunch,
  RefreshPush,
  ReloadPage,
  ShellNoDeps
} from './Shell.ts'
import { ShowToast } from './ShellCommands.ts'
import { MoveLegacyWakeTime } from '../settings/Settings.ts'
import { ShellMessage } from './ShellModel.ts'
import { routeAt, shellProps } from './testing/ShellFixtures.ts'
import { pendingRoutes, storyAt } from './testing/ShellStories.ts'

// The shell's page-wide behaviour (the Next app's `use-reload-on-deploy.test.tsx`, `use-push.ts`'s
// refresh and notification opens, `use-open-section.ts`, `pending-launches.tsx`' dismissal).

describe('Shell page', () => {
  it.effect('tells Vltra this browser’s push subscription again on every app open', () =>
    Effect.gen(function* () {
      const story = yield* Story.make(ShellNoDeps, shellProps('/'))

      // And moves a wake time this browser kept for itself to the server, once.
      story
        .expectExact(RefreshPush.make({}), MoveLegacyWakeTime.make({}))
        .resolve(RefreshPush, Component.noop)
        .resolve(MoveLegacyWakeTime, Component.noop)
      story
        .keepPending('live')
        .keepPending('settings')
        .keepPending('launcher')
        .keepPending('usage')
        .keepPending('host')
        .keepPending('merges')
    })
  )

  it.effect('on each connect, asks for the build; another one reloads the idle page', () =>
    Effect.gen(function* () {
      const story = yield* storyAt('/', { linked: false })

      story.send(ShellMessage.ChangedLive())
      assert.isTrue(story.model.linked)
      story.expectExact(CheckVersion.make({}))

      // The same build: nothing.
      story.resolve(CheckVersion, ShellMessage.CheckedVersion({ build: 'build-1' }))
      story.expectNone()

      // Unreachable: the next connect asks again.
      story.send(ShellMessage.CheckedVersion({ build: null }))
      story.expectNone()

      story.send(ShellMessage.CheckedVersion({ build: 'build-2' }))
      story.expectExact(CheckPageBusy.make({}))
      story.resolve(CheckPageBusy, ShellMessage.CheckedPageBusy({ busy: false }))
      story.expectExact(ReloadPage.make({}))
      story.resolve(ReloadPage, Component.noop)
    })
  )

  it.effect('while the user might be typing, offers Reload, and reloads once the page hides', () =>
    Effect.gen(function* () {
      const story = yield* storyAt('/')

      story.send(ShellMessage.CheckedVersion({ build: 'build-2' }))
      story.resolve(CheckPageBusy, ShellMessage.CheckedPageBusy({ busy: true }))
      assert.isTrue(story.model.updateWaiting)
      story.expectExact(
        ShowToast.make({
          id: 'vltra-updated',
          type: 'message-reload',
          title: 'Vltra was updated',
          timeout: 0
        })
      )
      story.resolve(ShowToast, Component.noop)
      assert.include(story.subscriptions, 'effect/ui/html/visibility')

      // Its Reload, or the page hidden.
      story.send(ShellMessage.PressedToastAction({ id: 'vltra-updated' }))
      story.expectExact(ReloadPage.make({}))
      story.resolve(ReloadPage, Component.noop)
      story.send(ShellMessage.HidPage())
      story.expectExact(ReloadPage.make({}))
      story.resolve(ReloadPage, Component.noop)
    })
  )

  it.effect('a tapped notification moves to its session, in a history entry', () =>
    Effect.gen(function* () {
      const story = yield* storyAt('/?view=stats')

      story.send(ShellMessage.OpenedNotification({ url: '/?session=ses_b' }))
      assert.deepStrictEqual(pendingRoutes(story), [routeAt('/?session=ses_b')])
      story.resolve(Router.Push, 'navigated')

      // A page the app does not have: nothing.
      story.send(ShellMessage.OpenedNotification({ url: '/nope' }))
      story.expectNone()
    })
  )

  it.effect('another tab opening or folding a docked section follows here', () =>
    Effect.gen(function* () {
      const story = yield* storyAt('/')

      story.send(ShellMessage.ChangedStoredSection({ section: 'handled' }))
      assert.strictEqual(story.model.openSection, 'handled')
      story.send(ShellMessage.ChangedStoredSection({ section: null }))
      assert.isNull(story.model.openSection)
      // No save: the other tab stored it.
      story.expectNone()
    })
  )

  it.effect('a failed launch’s × dismisses it, and says why when Vltra refuses', () =>
    Effect.gen(function* () {
      const story = yield* storyAt('/')

      story.send(ShellMessage.ClickedDismissLaunch({ id: 'launch_1' }))
      assert.isTrue(story.model.dismissing.has('launch_1'))
      story.resolve(DismissLaunch, ShellMessage.SucceededDismissLaunch({ id: 'launch_1' }))
      assert.isFalse(story.model.dismissing.has('launch_1'))

      story.send(ShellMessage.ClickedDismissLaunch({ id: 'launch_2' }))
      story.resolve(
        DismissLaunch,
        ShellMessage.FailedDismissLaunch({ id: 'launch_2', message: 'The launch is still running' })
      )
      assert.isFalse(story.model.dismissing.has('launch_2'))
      story.expectExact(
        ShowToast.make({
          id: 'error:1',
          type: 'error',
          title: 'Could not dismiss: The launch is still running'
        })
      )
      story.resolve(ShowToast, Component.noop)
    })
  )
})
