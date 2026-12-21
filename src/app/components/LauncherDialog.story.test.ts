import { assert, describe, it } from '@effect/vitest'
import { Effect } from 'effect'
import { Story } from 'effect/ui/testing'
import {
  LauncherDialogEvents,
  LauncherDialogMessage,
  LauncherRequest
} from '../launches/Launcher.ts'
import { now } from '../testing/Fixtures.ts'
import { launcherList, vltraRepo } from '../testing/LauncherFixtures.ts'
import { LauncherDialog } from './LauncherDialog.ts'

// Android's back (the kit's `CloseWatcher`, a close request with `close-watcher`), as the Next
// app's `launcher-phone.test.tsx` "Android's back": on the phone the form returns to the list, the
// task kept, then the list closes; the desktop palette closes at once.

const props = (phone: boolean) => ({
  list: launcherList(),
  request: LauncherRequest.NewWorktree({ repo: vltraRepo }),
  now,
  phone
})

const back = LauncherDialogMessage.RequestedCloseDialog({ reason: 'close-watcher' })

describe('LauncherDialog', () => {
  it.effect('late suggestions cannot submit a previous task or replace a manual name', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(LauncherDialog, props(false))

      const late = LauncherDialogMessage.SuggestedBranch({
        task: 'Old task',
        branch: 'feat/old',
        source: 'model'
      })

      s.send(LauncherDialogMessage.TypedTask({ text: 'Old task' }))
      s.send(LauncherDialogMessage.TypedTask({ text: 'New task' }))
      s.send(LauncherDialogMessage.SubmittedWorktree())
      s.send(late)
      assert.isNull(s.model.suggestion)
      s.expectNone()

      s.send(LauncherDialogMessage.ClickedBack())
      assert.isFalse(s.model.pending)
      s.send(LauncherDialogMessage.ClickedNewWorktree({ repo: vltraRepo }))
      s.send(LauncherDialogMessage.TypedTask({ text: 'Old task' }))
      s.send(LauncherDialogMessage.TypedBranch({ text: 'feat/manual' }))
      s.send(late)
      assert.isNull(s.model.suggestion)
      assert.strictEqual(s.model.typed, 'feat/manual')
      s.expectNone()
    })
  )

  it.effect("Android's back on the phone: the form returns to the list, then it closes", () =>
    Effect.gen(function* () {
      const s = yield* Story.make(LauncherDialog, props(true))

      s.send(LauncherDialogMessage.TypedTask({ text: 'Keep me' }))
      s.send(back)
      assert.isNull(s.model.repo)
      assert.strictEqual(s.model.task, 'Keep me')

      s.send(back)
      s.emitted(LauncherDialogEvents.RequestedClose())
    })
  )

  it.effect('the desktop palette closes from its form', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(LauncherDialog, props(false))

      s.send(back)
      s.emitted(LauncherDialogEvents.RequestedClose())
    })
  )
})
