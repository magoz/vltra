import { Context, Effect, Layer, Queue, Stream } from 'effect'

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
        )
    })
  )
}
