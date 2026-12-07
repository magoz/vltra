import { Command, Component, UiSchema } from 'effect/ui'
import { ToastProvider } from 'effect/ui/kit'
import { Html } from 'effect/ui/html'
import { Context, Effect, Layer, PubSub, Schema, Stream } from 'effect'

/**
 * Where a toast's action goes. A toast is drawn by the root, where the toasts are (`Toasts`), far
 * from the feature that posted it, and a component can't send to one that isn't above it: the
 * action reports the toast's `id` here, and the feature that posted it listens with a
 * Subscription on `pressed`. The root provides it, so every listener shares one instance. An action
 * that must work after its page is left listens where it stays mounted: the shell (Done's and
 * Snooze's Undo). From o-o's `kit/ToastAction.ts`.
 */
export class ToastActions extends Context.Service<
  ToastActions,
  {
    /** The id of each toast whose action the owner pressed. */
    readonly pressed: Stream.Stream<string>
    readonly press: (id: string) => Effect.Effect<void>
  }
>()('vltra/ToastActions') {
  static readonly layer = Layer.effect(
    ToastActions,
    Effect.map(PubSub.unbounded<string>(), pubsub =>
      ToastActions.of({
        pressed: Stream.fromPubSub(pubsub),
        press: id => PubSub.publish(pubsub, id).pipe(Effect.asVoid)
      })
    )
  )
}

/** Tells the listeners of `ToastActions` that the owner pressed this toast's action. */
export class AnnounceToastAction extends Command.Service<AnnounceToastAction>()(
  'toasts/AnnounceToastAction',
  { args: { id: Schema.String }, success: Component.Noop }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const actions = yield* ToastActions

      return ({ id }) => actions.press(id).pipe(Effect.as(Component.noop))
    })
  )
}

/** A request to close a toast that shows, for `$.send(ToastProvider, ...)`. */
export const closeToast = (id: string) => ({ _tag: 'RequestedClose' as const, id })

const ToastActionMessage = UiSchema.TaggedEnum({ ClickedAction: {} })

/** Sonner's action button (`[data-button]`): 24px, the toast's colours reversed, at the end. */
const actionClass = [
  'relative ml-auto flex h-6 shrink-0 cursor-pointer items-center rounded-[4px] border-0',
  'bg-popover-foreground',
  'px-2 text-xs leading-normal font-medium text-popover outline-none transition-[opacity,box-shadow]',
  // The app's keyboard ring, not sonner's near-invisible one (`Toasts` lists the difference).
  'focus-visible:ring-[3px] focus-visible:ring-ring/50'
].join(' ')

/**
 * A toast's action button, Undo or Open: closes the toast and reports its id to `ToastActions`. A
 * component of its own inside the toasts, so it can send to the `ToastProvider` above it.
 */
export const ToastActionNoDeps = Html.component({
  name: 'ToastAction',
  props: Schema.Struct({ id: Schema.String, label: Schema.String }),
  model: Schema.Null,
  message: ToastActionMessage
}).make({
  init: () => null,
  update: {
    ClickedAction: $ =>
      $.run(AnnounceToastAction.make({ id: $.props.id })).send(
        ToastProvider,
        closeToast($.props.id)
      )
  },
  view: h =>
    h.button
      .attr('type', 'button')
      .class(actionClass)
      .on('click', ToastActionMessage.ClickedAction())
      .children(h.props.label)
})

export const ToastAction = ToastActionNoDeps.pipe(Component.provide(AnnounceToastAction.layer))
