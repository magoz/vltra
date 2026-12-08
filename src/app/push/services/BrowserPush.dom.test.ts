import { deviceLabel, keyBytes } from '#domain/PushDevice'
import type { SavePushDeviceInput } from '#domain/PushRpcs'
import { Effect, Exit, Fiber } from 'effect'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PushStatus } from '../PushStatus.ts'
import { makeBrowserPush } from './BrowserPush.ts'

// This browser's side of the notifications in jsdom (the Next app's `settings-page.test.tsx`
// notifications, `use-push.ts`): a fake service worker, push manager and permission.

const publicKey = 'BFakeKey'

const endpoint = 'https://push.example.com/this-browser'

/** A browser's push subscription, made with `key`. */
class FakeSubscription {
  readonly endpoint = endpoint
  readonly options: { readonly applicationServerKey: ArrayBuffer }
  readonly #browser: FakeBrowser

  constructor(browser: FakeBrowser, key: Uint8Array<ArrayBuffer>) {
    this.#browser = browser
    this.options = { applicationServerKey: key.slice().buffer }
  }

  toJSON() {
    return { endpoint, expirationTime: null, keys: { p256dh: 'p256dh', auth: 'auth' } }
  }

  unsubscribe() {
    this.#browser.subscription = null

    return Promise.resolve(true)
  }
}

/** Service worker, push manager and notification permission, as a browser that has them. */
class FakeBrowser {
  subscription: FakeSubscription | null = null
  permission: NotificationPermission
  /** Each permission request, as it happened (`asked` before any await). */
  asked = 0
  readonly #answer: NotificationPermission

  constructor(permission: NotificationPermission, answer: NotificationPermission = 'granted') {
    this.permission = permission
    this.#answer = answer
  }

  readonly registration = {
    pushManager: {
      getSubscription: () => Promise.resolve(this.subscription),
      subscribe: (options: { readonly applicationServerKey: Uint8Array<ArrayBuffer> }) => {
        this.subscription = new FakeSubscription(this, options.applicationServerKey)

        return Promise.resolve(this.subscription)
      }
    }
  }

  install() {
    const registration = Promise.resolve(this.registration)
    const permission = () => this.permission

    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: {
        register: () => registration,
        ready: registration,
        getRegistration: () => registration,
        addEventListener: () => undefined,
        removeEventListener: () => undefined
      }
    })
    vi.stubGlobal('PushManager', class {})
    vi.stubGlobal('matchMedia', () => ({ matches: false }))
    vi.stubGlobal('Notification', {
      get permission() {
        return permission()
      },
      requestPermission: () => {
        this.asked += 1
        this.permission = this.#answer

        return Promise.resolve(this.#answer)
      }
    })

    return this
  }
}

/** The server's side in memory: the devices saved and removed. */
const fakeServer = () => {
  const saved: Array<SavePushDeviceInput> = []
  const removed: Array<string> = []

  return {
    saved,
    removed,
    server: {
      notifications: Effect.succeed({ publicKey, devices: [] }),
      save: (input: SavePushDeviceInput) =>
        Effect.sync(() => {
          saved.push(input)

          return { id: 'device-1', label: input.label, createdAt: 0 }
        }),
      remove: (deviceID: string) => Effect.sync(() => void removed.push(deviceID)),
      test: () => Effect.void
    }
  }
}

afterEach(() => {
  Reflect.deleteProperty(navigator, 'serviceWorker')
})

describe('BrowserPush', () => {
  it('turns on from a click: asks first, before anything is awaited, then subscribes and tells Vltra', async () => {
    const browser = new FakeBrowser('default').install()
    const { server, saved } = fakeServer()
    const push = makeBrowserPush(server)

    const fiber = Effect.runFork(push.turnOn(publicKey))

    // Safari asks only within the click: the request went out as the run started.
    expect(browser.asked).toBe(1)

    const exit = await Effect.runPromise(Fiber.await(fiber))

    expect(exit).toEqual(Exit.succeed(PushStatus.On({ deviceID: 'device-1' })))
    expect(saved).toEqual([
      {
        subscription: { endpoint, keys: { p256dh: 'p256dh', auth: 'auth' } },
        label: deviceLabel(navigator.userAgent, false)
      }
    ])
  })

  it('stays off, blocked, when the browser is not allowed to ask', async () => {
    new FakeBrowser('default', 'denied').install()

    const { server, saved } = fakeServer()

    expect(await Effect.runPromise(makeBrowserPush(server).turnOn(publicKey))).toEqual(
      PushStatus.Denied()
    )
    expect(saved).toEqual([])
  })

  it('on open, tells Vltra the subscription again; one made with another key is dropped', async () => {
    const browser = new FakeBrowser('granted').install()
    const { server, saved } = fakeServer()

    await browser.registration.pushManager.subscribe({ applicationServerKey: keyBytes(publicKey) })

    expect(await Effect.runPromise(makeBrowserPush(server).status)).toEqual(
      PushStatus.On({ deviceID: 'device-1' })
    )
    expect(saved).toHaveLength(1)

    await browser.registration.pushManager.subscribe({ applicationServerKey: keyBytes('BOther') })

    expect(await Effect.runPromise(makeBrowserPush(server).status)).toEqual(PushStatus.Off())
    expect(browser.subscription).toBeNull()
    expect(saved).toHaveLength(1)
  })

  it('turns off: the subscription, then the device', async () => {
    const browser = new FakeBrowser('granted').install()
    const { server, removed } = fakeServer()

    await browser.registration.pushManager.subscribe({ applicationServerKey: keyBytes(publicKey) })
    await Effect.runPromise(makeBrowserPush(server).turnOff('device-1'))

    expect(browser.subscription).toBeNull()
    expect(removed).toEqual(['device-1'])
  })

  it('says where they work when this browser cannot get them', async () => {
    const { server } = fakeServer()

    expect(await Effect.runPromise(makeBrowserPush(server).status)).toEqual(
      PushStatus.Unsupported({ install: false })
    )

    vi.stubGlobal('navigator', {
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari/604.1'
    })
    vi.stubGlobal('matchMedia', () => ({ matches: false }))

    expect(await Effect.runPromise(makeBrowserPush(server).status)).toEqual(
      PushStatus.Unsupported({ install: true })
    )
  })
})
