import { assert, layer } from '@effect/vitest'
import { Effect, Layer, Predicate, Queue, Ref, Schema } from 'effect'
import { KeyValueStore } from 'effect/persistence'
import { TestClock } from 'effect/testing'
import { Component, Router } from 'effect/ui'
import { Html } from 'effect/ui/html'
import { HtmlLocator, HtmlPlay, TestGlobalEvents, TestHtmlHost } from 'effect/ui/html/testing'
import { Toaster } from 'effect/ui/kit'
import { Locator, TestHost } from 'effect/ui/testing'
import { Toasts } from '../kit/Toast.ts'
import { ToastActions } from '../kit/ToastAction.ts'
import { AppRoute } from '../routes.ts'
import type { Sessions } from '../sessions/services/Sessions.ts'
import { makeMemorySessions } from '../sessions/testing/MemorySessions.ts'
import type { SessionWrite } from '../sessions/testing/MemorySessions.ts'
import type { Vltra } from '../vltra/services/Vltra.ts'
import { changeOf, now, snapshotOf } from '../testing/Fixtures.ts'
import { makeMemoryVltra } from '../vltra/testing/MemoryVltra.ts'
import { openSectionKey, shellLayer, ShellNoDeps } from './Shell.ts'
import { rows } from './testing/ShellFixtures.ts'

// The Agents tab with real Commands over memory services (the Next app's `agents-tab.test.tsx`
// and `use-handled.test.tsx` flows): the keys, Done with its toast and Undo, the snooze picker,
// the docked section kept for the browser.

/** The shell as the root draws it: inside the toasts, the toasts' actions and their Toaster. */
const harness = (services: Layer.Layer<Sessions | Vltra>) => {
  const Shell = ShellNoDeps.pipe(Component.provide(shellLayer(services)))

  return Html.component({
    name: 'ShellHarness',
    props: Schema.Struct({ route: AppRoute }),
    model: Schema.Null,
    message: Schema.Never
  })
    .make({
      init: () => null,
      update: $ => $.model,
      view: h =>
        Toasts(h, {
          children: [
            Predicate.isTagged(h.props.route, 'Dashboard') &&
              Shell(h, {
                props: { route: h.props.route, openSection: null },
                onEmit: { RequestedLauncher: () => undefined }
              })
          ]
        })
    })
    .pipe(Component.provide(Layer.mergeAll(Toaster.layer, ToastActions.layer)))
}

/** What the entry module provides: the memory router at `/`, storage, the host, document keys. */
const platform = Layer.mergeAll(
  Router.memory({ routes: AppRoute, url: '/' }),
  KeyValueStore.layerMemory,
  TestGlobalEvents.layer,
  TestHtmlHost.layer()
).pipe(Layer.provideMerge(TestHost.layer()))

const storedSection = Effect.gen(function* () {
  const store = yield* KeyValueStore.KeyValueStore

  return yield* store.get(openSectionKey)
})

const currentUrl = Effect.map(Router.Router, router => router.location().url)

/** The writes but OpenCode's read markers (`markViewed`, each chat opened unread). */
const changes = (sessions: { readonly writes: Ref.Ref<ReadonlyArray<SessionWrite>> }) =>
  Effect.map(Ref.get(sessions.writes), writes => writes.filter(write => write.op !== 'markViewed'))

const card = (sessionID: string) => Locator.attr('data-session', sessionID)

/** The shell at `/` with the fixtures' vltra loaded, the clock at `now`. */
const mounted = Effect.gen(function* () {
  yield* TestClock.setTime(now)

  const vltra = yield* makeMemoryVltra(snapshotOf(rows))
  const sessions = yield* makeMemorySessions

  const play = yield* HtmlPlay.make(harness(Layer.mergeAll(vltra.layer, sessions.layer)), {
    route: AppRoute.Dashboard({ search: {} })
  })

  const connection = yield* Queue.take(vltra.connections)

  yield* Queue.offer(connection, changeOf({ initial: true }))
  yield* play.expect(card('ses_a')).toExist()

  return { play, sessions }
})

layer(platform, { buildPerTest: true })('Shell', it => {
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
