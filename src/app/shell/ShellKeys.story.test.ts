import { assert, describe, it } from '@effect/vitest'
import { Effect } from 'effect'
import { Component, Router } from 'effect/ui'
import { FocusComposer, ScrollChat, ScrollChatToEnd } from './Shell.ts'
import { ReloadLauncherList } from './ShellCommands.ts'
import { ShellMessage } from './ShellModel.ts'
import { LauncherRequest } from '../launches/Launcher.ts'
import { routeAt } from './testing/ShellFixtures.ts'
import { pendingRoutes, storyAt } from './testing/ShellStories.ts'

// What the shell's keys do (the Next app's `vltra-shell.tsx` and `session-panel.tsx` bindings):
// the leader, the tabs, the shortcuts, the launcher, the chat's keys, `1`–`9` from another tab.

describe('Shell keys', () => {
  it.effect('the leader waits for its key, which ends it; Escape cancels it', () =>
    Effect.gen(function* () {
      const story = yield* storyAt('/')

      story.send(ShellMessage.PressedLeader({ at: 1000 }))
      assert.strictEqual(story.model.leaderAt, 1000)
      story.send(ShellMessage.PressedKey({ key: 'help' }))
      assert.isNull(story.model.leaderAt)
      assert.isTrue(story.model.helpOpen)
      story.send(ShellMessage.RequestedCloseShortcutsDialog())
      assert.isFalse(story.model.helpOpen)

      story.send(ShellMessage.PressedLeader({ at: 2000 }))
      story.send(ShellMessage.EndedLeader())
      assert.isNull(story.model.leaderAt)
    })
  )

  it.effect('a / p / t / , show a tab in a history entry of its own, keeping the session', () =>
    Effect.gen(function* () {
      const story = yield* storyAt('/?project=prj_vltra&session=ses_a')

      story.send(ShellMessage.PressedKey({ key: 'goStats' }))
      assert.deepStrictEqual(pendingRoutes(story), [
        routeAt('/?view=stats&project=prj_vltra&session=ses_a')
      ])
      story.resolve(Router.Push, 'navigated')
      story.send(ShellMessage.PressedKey({ key: 'goProjects' }))
      assert.deepStrictEqual(pendingRoutes(story), [routeAt('/?view=projects&session=ses_a')])
      story.resolve(Router.Push, 'navigated')
    })
  )

  it.effect('c and ⌘K open the launcher', () =>
    Effect.gen(function* () {
      const story = yield* storyAt('/')

      story.send(ShellMessage.PressedKey({ key: 'new' }))
      assert.deepStrictEqual(story.model.launcher, LauncherRequest.Pick())
      story.resolve(ReloadLauncherList, Component.noop)
    })
  )

  it.effect('i, u, d and G act in the open chat', () =>
    Effect.gen(function* () {
      const story = yield* storyAt('/?session=ses_a')

      story.send(ShellMessage.PressedKey({ key: 'insert' }))
      story.expectExact(FocusComposer.make({}))
      story.resolve(FocusComposer, Component.noop)
      story.send(ShellMessage.PressedKey({ key: 'scrollUp' }))
      story.expectExact(ScrollChat.make({ direction: -1 }))
      story.resolve(ScrollChat, Component.noop)
      story.send(ShellMessage.PressedKey({ key: 'scrollDown' }))
      story.expectExact(ScrollChat.make({ direction: 1 }))
      story.resolve(ScrollChat, Component.noop)
      story.send(ShellMessage.PressedKey({ key: 'scrollEnd' }))
      story.expectExact(ScrollChatToEnd.make({}))
      story.resolve(ScrollChatToEnd, Component.noop)
    })
  )

  it.effect('1–9 on another tab open the Nth that needs me in Agents, unfiltered', () =>
    Effect.gen(function* () {
      const story = yield* storyAt('/?view=stats&project=prj_other')

      story.send(ShellMessage.PressedSessionKey({ index: 1 }))
      assert.deepStrictEqual(pendingRoutes(story), [routeAt('/?session=ses_a')])
      story.resolve(Router.Push, 'navigated')

      // Past the list: nothing.
      story.send(ShellMessage.PressedSessionKey({ index: 8 }))
      story.expectNone()
    })
  )
})
