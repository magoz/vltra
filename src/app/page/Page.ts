import { Context, Effect, Layer, Queue, Schema, Stream } from 'effect'

/** What Enter activates when focused (the Next app's `use-keys.ts` `isControl`). */
const controlSelector = 'a, button, summary, [role="button"], [role="tab"]'

/** The browser refused the clipboard (no permission, not focused). */
export class ClipboardRefused extends Schema.TaggedError<ClipboardRefused>()('ClipboardRefused', {
  message: Schema.String
}) {}

/**
 * The browser window as the shell needs it beyond rendering: a reload (a deploy), whether the user
 * might be typing (a reload would lose it), and the localStorage changes other tabs make. A
 * service, so tests play them without a window.
 */
export class Page extends Context.Service<
  Page,
  {
    readonly reload: Effect.Effect<void>
    /**
     * Whether reloading now could lose input: the page shows and focus is in the OpenCode chat (an
     * iframe), a field, or an open dialog.
     */
    readonly busy: Effect.Effect<boolean>
    /** The values another tab stores under `key` (`null` when it removes it). */
    readonly storageChanges: (key: string) => Stream.Stream<string | null>
    /**
     * Whether the keyboard's focus is on a control (a link, a button), each time it moves: Enter
     * there is the control's, not the page's.
     */
    readonly controlFocus: Stream.Stream<boolean>
    /** Copies `path` as a full link on this page's origin; fails when the clipboard refuses. */
    readonly copyLink: (path: string) => Effect.Effect<void, ClipboardRefused>
  }
>()('page/Page') {
  static readonly layerBrowser = Layer.succeed(
    Page,
    Page.of({
      reload: Effect.sync(() => window.location.reload()),
      busy: Effect.sync(() => {
        if (document.visibilityState === 'hidden') return false

        const active = document.activeElement

        return (
          active instanceof HTMLIFrameElement ||
          (active instanceof HTMLElement && active.isContentEditable) ||
          active?.closest('input, textarea, select') != null ||
          document.querySelector('[role="dialog"], [role="alertdialog"]') !== null
        )
      }),
      storageChanges: key =>
        Stream.callback<string | null>(queue =>
          Effect.acquireRelease(
            Effect.sync(() => {
              const onStorage = (event: StorageEvent) => {
                if (event.storageArea === window.localStorage && event.key === key) {
                  Queue.offerUnsafe(queue, event.newValue)
                }
              }

              window.addEventListener('storage', onStorage)

              return onStorage
            }),
            onStorage => Effect.sync(() => window.removeEventListener('storage', onStorage))
          )
        ),
      controlFocus: Stream.callback<boolean>(queue =>
        Effect.acquireRelease(
          Effect.sync(() => {
            const onFocus = () => {
              // After `focusout` the next element is not focused yet: read it once it is.
              window.setTimeout(() => {
                Queue.offerUnsafe(queue, document.activeElement?.closest(controlSelector) != null)
              })
            }

            document.addEventListener('focusin', onFocus)
            document.addEventListener('focusout', onFocus)

            return onFocus
          }),
          onFocus =>
            Effect.sync(() => {
              document.removeEventListener('focusin', onFocus)
              document.removeEventListener('focusout', onFocus)
            })
        )
      ),
      copyLink: path =>
        Effect.tryPromise({
          try: () => navigator.clipboard.writeText(new URL(path, window.location.href).href),
          catch: error => new ClipboardRefused({ message: String(error) })
        })
    })
  )
}
