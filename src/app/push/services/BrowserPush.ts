import { deviceLabel, keyBytes } from '#domain/PushDevice'
import { BrowserSubscription, PushRefused, PushRpcs } from '#domain/PushRpcs'
import type { SavePushDeviceInput } from '#domain/PushRpcs'
import type { PushDevice, PushSettings } from '#domain/Vltra'
import { Context, Effect, Layer, Option, Predicate, Queue, Schema, Stream } from 'effect'
import { RpcClient } from 'effect/rpc'
import { isInstalledApp } from '../../keys/InstalledApp.ts'
import { AppRpcClient } from '../../rpc/AppRpcClient.ts'
import { Vltra } from '../../vltra/services/Vltra.ts'
import { PushStatus } from '../PushStatus.ts'

/**
 * This browser's side of Vltra's notifications (DESIGN.md "Notifications", the Next app's
 * `use-push.ts`): the service worker (`public/sw.js`), its push subscription and permission, and
 * the device the server keeps for it. The browser owns the subscription and its permission; the
 * server only keeps where to push. Every failure is a `PushRefused` with the words the user reads.
 */
export class BrowserPush extends Context.Service<
  BrowserPush,
  {
    /**
     * Where this browser stands, telling Vltra its subscription again when it has one (Settings
     * opening): registers the worker up front, so a later Turn on subscribes without waiting.
     */
    readonly status: Effect.Effect<PushStatus>
    /**
     * Refreshes this browser's subscription when notifications are on (each app open), so a
     * renewed one keeps getting pushes; drops one made with another key (the server's push file
     * was lost). Quiet: Settings shows what went wrong.
     */
    readonly refresh: Effect.Effect<void>
    /**
     * Asks the browser, subscribes with the server's key and tells Vltra: this device. The browser
     * is asked first, before anything is awaited (Safari asks only within the click), so run it
     * straight from the click. Not allowed: `Denied` or `Off`, as the browser answered.
     */
    readonly turnOn: (publicKey: string) => Effect.Effect<PushStatus, PushRefused>
    /** Drops this browser's subscription, then the device Vltra kept for it. */
    readonly turnOff: (deviceID: string) => Effect.Effect<void, PushRefused>
    /** Sends a device the test notification. */
    readonly test: (deviceID: string) => Effect.Effect<void, PushRefused>
    /** Stops pushes to another device (this one turns off with `turnOff`). */
    readonly removeDevice: (deviceID: string) => Effect.Effect<void, PushRefused>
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

      const call = <A, E>(effect: Effect.Effect<A, E>) =>
        guard(effect).pipe(
          Effect.mapError(error =>
            Predicate.isTagged(error, 'PushRefused')
              ? error
              : new PushRefused({ message: 'Vltra did not answer' })
          )
        )

      return makeBrowserPush({
        notifications: vltra.notifications,
        save: input => call(client.SavePushDevice(input)),
        remove: deviceID => call(client.RemovePushDevice({ deviceID })),
        test: deviceID => call(client.TestPush({ deviceID }))
      })
    })
  )
}

/** What the browser's side asks the server (`GET /api/vltra/notifications` and `PushRpcs`). */
export type PushServer = {
  readonly notifications: Effect.Effect<PushSettings, unknown>
  readonly save: (input: SavePushDeviceInput) => Effect.Effect<PushDevice, PushRefused>
  readonly remove: (deviceID: string) => Effect.Effect<void, PushRefused>
  readonly test: (deviceID: string) => Effect.Effect<void, PushRefused>
}

/** Whether this browser can get pushes: `install` on an iPhone or iPad outside the app. */
const supportOf = (): 'supported' | 'install' | 'unsupported' => {
  if (typeof navigator === 'undefined' || typeof window === 'undefined') return 'unsupported'

  if ('serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window) {
    return 'supported'
  }

  return /iPhone|iPad|iPod/.test(navigator.userAgent) && !isInstalledApp()
    ? 'install'
    : 'unsupported'
}

const browserRefused = () => new PushRefused({ message: 'The browser refused' })

/** A browser call; its rejection is the browser's refusal. */
const browser = <A>(run: () => PromiseLike<A>) =>
  Effect.tryPromise({ try: async () => await run(), catch: browserRefused })

/** Vltra's worker at `/`; `updateViaCache: 'none'` so a deploy's new `sw.js` is picked up. */
const registerWorker = browser(async () => {
  await navigator.serviceWorker.register('/sw.js', { scope: '/', updateViaCache: 'none' })

  return await navigator.serviceWorker.ready
})

/** This browser's subscription at `/`, if any. */
const currentSubscription = browser(async () => {
  const registration = await navigator.serviceWorker.getRegistration('/')

  return (await registration?.pushManager.getSubscription()) ?? null
})

/**
 * The browser side over `server` (the page's RPCs, or a test's fakes) and the window's
 * `navigator`, `Notification` and `PushManager`.
 */
export const makeBrowserPush = (server: PushServer) => {
  /** Hands the browser's subscription to Vltra (new, or refreshed): this device. */
  const save = (subscription: PushSubscription) =>
    Option.match(decodeSubscription(subscription.toJSON()), {
      onNone: () =>
        Effect.fail(new PushRefused({ message: 'The browser gave an unusable subscription' })),
      onSome: decoded =>
        server.save({
          subscription: decoded,
          label: deviceLabel(navigator.userAgent, isInstalledApp())
        })
    })

  /**
   * Where this browser stands, telling Vltra its subscription again when it has one; one made with
   * another key is dropped, as it can no longer be pushed to.
   */
  const sync = (publicKey: string): Effect.Effect<PushStatus, PushRefused> =>
    Effect.gen(function* () {
      if (supportOf() !== 'supported') return PushStatus.Off()

      if (Notification.permission === 'denied') return PushStatus.Denied()

      const subscription = yield* currentSubscription

      if (subscription === null || Notification.permission !== 'granted') return PushStatus.Off()

      if (!madeWith(subscription, publicKey)) {
        yield* browser(() => subscription.unsubscribe())

        return PushStatus.Off()
      }

      const device = yield* save(subscription)

      return PushStatus.On({ deviceID: device.id })
    })

  const status: Effect.Effect<PushStatus> = Effect.gen(function* () {
    const support = supportOf()

    if (support !== 'supported') return PushStatus.Unsupported({ install: support === 'install' })

    yield* registerWorker

    const { publicKey } = yield* server.notifications

    return yield* sync(publicKey)
  }).pipe(Effect.orElseSucceed(() => PushStatus.Off()))

  const refresh = Effect.gen(function* () {
    if (supportOf() !== 'supported' || Notification.permission !== 'granted') return

    const { publicKey } = yield* server.notifications

    yield* sync(publicKey)
  }).pipe(Effect.ignore)

  const turnOn = (publicKey: string): Effect.Effect<PushStatus, PushRefused> =>
    // First, before anything is awaited: Safari only asks within the click.
    Effect.try({ try: () => Notification.requestPermission(), catch: browserRefused }).pipe(
      Effect.flatMap(asked =>
        Effect.gen(function* () {
          const permission = yield* browser(() => asked)

          if (permission !== 'granted') {
            return permission === 'denied' ? PushStatus.Denied() : PushStatus.Off()
          }

          const registration = yield* registerWorker
          const existing = yield* browser(() => registration.pushManager.getSubscription())
          const reusable = existing !== null && madeWith(existing, publicKey)

          if (existing !== null && !reusable) yield* browser(() => existing.unsubscribe())

          const subscription =
            existing !== null && reusable
              ? existing
              : yield* browser(() =>
                  registration.pushManager.subscribe({
                    userVisibleOnly: true,
                    applicationServerKey: keyBytes(publicKey)
                  })
                )

          const device = yield* save(subscription)

          return PushStatus.On({ deviceID: device.id })
        })
      )
    )

  const turnOff = (deviceID: string) =>
    Effect.gen(function* () {
      const subscription = yield* currentSubscription

      if (subscription !== null) yield* browser(() => subscription.unsubscribe())

      yield* server.remove(deviceID)
    })

  const opened =
    supportOf() === 'supported'
      ? Stream.callback<string>(queue =>
          Effect.acquireRelease(
            Effect.sync(() => {
              const onMessage = (event: MessageEvent) => {
                Option.map(decodeOpen(event.data), message => Queue.offerUnsafe(queue, message.url))
              }

              navigator.serviceWorker.addEventListener('message', onMessage)

              return onMessage
            }),
            onMessage =>
              Effect.sync(() => navigator.serviceWorker.removeEventListener('message', onMessage))
          )
        )
      : Stream.empty

  return BrowserPush.of({
    status,
    refresh,
    turnOn,
    turnOff,
    test: server.test,
    removeDevice: server.remove,
    opened
  })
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
