import { deviceLabel, keyBytes } from '#domain/PushDevice'
import { BrowserSubscription, PushRpcs } from '#domain/PushRpcs'
import { Context, Effect, Layer, Option, Queue, Schema, Stream } from 'effect'
import { RpcClient } from 'effect/rpc'
import { isInstalledApp } from '../../keys/InstalledApp.ts'
import { AppRpcClient } from '../../rpc/AppRpcClient.ts'
import { Vltra } from '../../vltra/services/Vltra.ts'

/**
 * This browser's side of Vltra's notifications that every page needs (DESIGN.md "Notifications";
 * Settings' turn on and off come with its tab): its subscription told to Vltra again on each app
 * open, and the notifications tapped while a Vltra window is open (`public/sw.js` focuses it and
 * says where).
 */
export class BrowserPush extends Context.Service<
  BrowserPush,
  {
    /**
     * Refreshes this browser's subscription when notifications are on, so a renewed one keeps
     * getting pushes; drops one made with another key (the server's push file was lost). Quiet:
     * Settings shows what went wrong.
     */
    readonly refresh: Effect.Effect<void>
    /** The page (`/?session=…`) of each notification tapped while this window is open. */
    readonly opened: Stream.Stream<string>
  }
>()('push/BrowserPush') {
  /** Over the browser's service worker, `GET /api/vltra/notifications` and `PushRpcs`. */
  static readonly layerBrowser = Layer.effect(
    BrowserPush,
    Effect.gen(function* () {
      const vltra = yield* Vltra
      const client = yield* RpcClient.make(PushRpcs)
      const { guard } = yield* AppRpcClient

      const supported =
        typeof navigator !== 'undefined' &&
        'serviceWorker' in navigator &&
        'PushManager' in window &&
        'Notification' in window

      const save = (subscription: PushSubscription) =>
        Effect.gen(function* () {
          const decoded = decodeSubscription(subscription.toJSON())

          if (Option.isNone(decoded)) return

          yield* guard(
            client.SavePushDevice({
              subscription: decoded.value,
              label: deviceLabel(navigator.userAgent, isInstalledApp())
            })
          )
        })

      const refresh = Effect.gen(function* () {
        if (!supported || Notification.permission !== 'granted') return

        const { publicKey } = yield* vltra.notifications

        const subscription = yield* Effect.tryPromise(async () => {
          const registration = await navigator.serviceWorker.getRegistration('/')

          return (await registration?.pushManager.getSubscription()) ?? null
        })

        if (subscription === null) return

        if (!madeWith(subscription, publicKey)) {
          yield* Effect.tryPromise(() => subscription.unsubscribe())

          return
        }

        yield* save(subscription)
      }).pipe(Effect.ignore)

      const opened = supported
        ? Stream.callback<string>(queue =>
            Effect.acquireRelease(
              Effect.sync(() => {
                const onMessage = (event: MessageEvent) => {
                  Option.map(decodeOpen(event.data), message =>
                    Queue.offerUnsafe(queue, message.url)
                  )
                }

                navigator.serviceWorker.addEventListener('message', onMessage)

                return onMessage
              }),
              onMessage =>
                Effect.sync(() => navigator.serviceWorker.removeEventListener('message', onMessage))
            )
          )
        : Stream.empty

      return BrowserPush.of({ refresh, opened })
    })
  )
}

const decodeSubscription = Schema.decodeUnknownOption(BrowserSubscription)

/** What `sw.js` posts when a tapped notification focuses this window. */
const decodeOpen = Schema.decodeUnknownOption(
  Schema.Struct({ type: Schema.Literal('vltra.open'), url: Schema.String })
)

/** Whether the subscription was made with this key (a new server key needs a new one). */
const madeWith = (subscription: PushSubscription, key: string) => {
  const own = subscription.options.applicationServerKey

  if (own === null) return false

  const expected = keyBytes(key)
  const actual = new Uint8Array(own)

  return actual.length === expected.length && actual.every((byte, i) => byte === expected[i])
}
