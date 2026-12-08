import { assert, describe, it } from '@effect/vitest'
import { Effect, Schema } from 'effect'
import { Component, UiSchema } from 'effect/ui'
import { BrowserHost, Html } from 'effect/ui/html'
import { Toaster, ToastProvider } from 'effect/ui/kit'
import { addToast, Toasts } from './Toast.ts'
import { ToastActions } from './ToastAction.ts'
import { container, popovers, until } from '../testing/TestDocument.ts'

// Toasts while the chat's OpenCode iframe has focus (patches/README.md): focus that moves into a
// frame of the page blurs the window, yet `document.hasFocus()` stays true, so the timers run on.

const PosterMessage = UiSchema.TaggedEnum({ ClickedPost: {} })

const Poster = Html.component({ name: 'Poster', model: Schema.Null, message: PosterMessage }).make({
  init: () => null,
  update: {
    ClickedPost: $ =>
      $.send(ToastProvider, addToast({ id: 'done', type: 'message', title: 'Done', timeout: 300 }))
  },
  view: h =>
    h.button.attr('type', 'button').on('click', PosterMessage.ClickedPost()).children('Post')
})

const App = Html.component({ name: 'App', model: Schema.Null, message: Schema.Never })
  .make({
    init: () => null,
    update: $ => $.model,
    view: h => Toasts(h, { children: [Poster(h, {})] })
  })
  .pipe(Component.provide(ToastActions.layer))

/** `document.hasFocus()` answers `focused()` for the scope. */
const pageFocus = (focused: () => boolean) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const saved = document.hasFocus.bind(document)

      document.hasFocus = focused

      return saved
    }),
    saved => Effect.sync(() => (document.hasFocus = saved))
  )

const toastIn = (root: Element) => root.querySelector('[data-toast-root]')

const posted = Effect.gen(function* () {
  yield* popovers

  const root = yield* container

  yield* BrowserHost.mountEffect(App, {}, root)
  yield* until('mounted', () => root.querySelector('button') !== null)
  root.querySelector('button')?.click()
  yield* until('posted', () => toastIn(root) !== null)

  return root
})

describe('toasts while a frame of the page has focus', () => {
  it.live('keep counting down when focus moves into a frame', () =>
    Effect.gen(function* () {
      yield* pageFocus(() => true)

      const root = yield* posted

      window.dispatchEvent(new FocusEvent('blur'))
      yield* until('closed', () => toastIn(root) === null)
    }).pipe(Effect.scoped, Effect.provide(Toaster.layer))
  )

  it.live('pause while the window is blurred, and go on once focus is back in a frame', () =>
    Effect.gen(function* () {
      let focused = false

      yield* pageFocus(() => focused)

      const root = yield* posted

      window.dispatchEvent(new FocusEvent('blur'))
      yield* Effect.sleep('700 millis')
      assert.isNotNull(toastIn(root))

      // Back straight into the frame: this window gets no focus event.
      focused = true
      yield* until('closed', () => toastIn(root) === null)
    }).pipe(Effect.scoped, Effect.provide(Toaster.layer))
  )
})
