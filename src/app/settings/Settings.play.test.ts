import { defaultSettings } from '#domain/Vltra'
import type { PushDevice, VltraSettings } from '#domain/Vltra'
import { assert, layer } from '@effect/vitest'
import { Effect, Layer, Option, Queue, Ref } from 'effect'
import { KeyValueStore } from 'effect/persistence'
import { TestClock } from 'effect/testing'
import { HtmlLocator, HtmlPlay } from 'effect/ui/html/testing'
import { Locator } from 'effect/ui/testing'
import { makeMemoryLaunches } from '../launches/testing/MemoryLaunches.ts'
import { makeMemoryPage } from '../page/testing/MemoryPage.ts'
import {
  LauncherDialogLazy,
  SettingsPageLazy,
  ShortcutsDialogLazy,
  SnoozeDialogLazy
} from '../Pages.ts'
import { PushStatus } from '../push/PushStatus.ts'
import { makeMemoryPush } from '../push/testing/MemoryPush.ts'
import type { MemoryVltra } from '../vltra/testing/MemoryVltra.ts'
import { AppRoute } from '../routes.ts'
import { makeMemorySessions } from '../sessions/testing/MemorySessions.ts'
import { rows } from '../shell/testing/ShellFixtures.ts'
import { currentUrl, harnessOf, shellPlatform } from '../shell/testing/ShellHarness.ts'
import { changeOf, now, snapshotOf } from '../testing/Fixtures.ts'
import { makeMemoryVltra } from '../vltra/testing/MemoryVltra.ts'
import { legacyWakeTimeKey } from './Settings.ts'
import { makeMemoryUserSettings } from './testing/MemoryUserSettings.ts'
import { makeMemoryProjects } from '../projects/testing/MemoryProjects.ts'

// Settings (the Next app's `settings-page.test.tsx`, `shortcut-settings.test.tsx`,
// `use-wake-time.test.tsx` and `use-settings.tsx`): this browser's notifications and the devices,
// the snooze wake time, and the keyboard shortcuts editor, each saved for every device.

const hour = 60 * 60 * 1000

/** The shell on Settings, the live vltra loaded, Settings' chunk and the dialogs' loaded. */
const mountSettings = (setup: (vltra: MemoryVltra) => Effect.Effect<void> = () => Effect.void) =>
  Effect.gen(function* () {
    yield* TestClock.setTime(now)
    yield* Effect.promise(() =>
      Promise.all([
        SnoozeDialogLazy.preload(),
        ShortcutsDialogLazy.preload(),
        LauncherDialogLazy.preload(),
        SettingsPageLazy.preload()
      ])
    )

    const vltra = yield* makeMemoryVltra(snapshotOf(rows))

    yield* setup(vltra)

    const sessions = yield* makeMemorySessions
    const launches = yield* makeMemoryLaunches
    const push = yield* makeMemoryPush
    const page = yield* makeMemoryPage
    const userSettings = yield* makeMemoryUserSettings(vltra)
    const projects = yield* makeMemoryProjects
    const route = Option.getOrThrow(AppRoute.parse(yield* currentUrl))

    return {
      vltra,
      push,
      userSettings,
      start: Effect.gen(function* () {
        const play = yield* HtmlPlay.make(
          harnessOf(
            Layer.mergeAll(
              vltra.layer,
              sessions.layer,
              launches.layer,
              push.layer,
              page.layer,
              userSettings.layer,
              projects.layer
            )
          ),
          { route, hostRange: '10m', phone: false }
        )

        const connection = yield* Queue.take(vltra.connections)

        yield* Queue.offer(connection, changeOf({ initial: true }))
        yield* play.expect(HtmlLocator.role('heading', { name: 'Settings' })).toExist()

        return play
      })
    }
  })

type Play = Effect.Success<Effect.Success<ReturnType<typeof mountSettings>>['start']>

const notifications = HtmlLocator.role('region', { name: 'Notifications' })

const shortcuts = HtmlLocator.role('region', { name: 'Keyboard shortcuts' })

const sectionButton = (name: string) =>
  Locator.inside(
    HtmlLocator.role('navigation', { name: 'Settings sections' }),
    HtmlLocator.role('button', { name })
  )

const openSnooze = (play: Play) => play.click(sectionButton('Snooze'))

const openShortcuts = (play: Play) => play.click(sectionButton('Keyboard shortcuts'))

const inSection = (section: Locator.Locator, locator: Locator.Locator) =>
  Locator.inside(section, locator)

const pushButton = (name: string) => inSection(notifications, HtmlLocator.role('button', { name }))

const pushState = inSection(notifications, HtmlLocator.role('status'))

const note = inSection(shortcuts, HtmlLocator.role('status'))

/** A key's button, after the leader (in the `Keys` list). */
const keyButton = (label: string) =>
  inSection(
    HtmlLocator.role('list', { name: 'Keys' }),
    HtmlLocator.role('button', { name: new RegExp(`^${label}: .*\\. Change$`) })
  )

/** A chord's button (in the `With ⌘` list). */
const chordButton = (label: string) =>
  inSection(
    HtmlLocator.role('list', { name: 'With ⌘' }),
    HtmlLocator.role('button', { name: new RegExp(`^${label}: .*\\. Change$`) })
  )

const wakeField = HtmlLocator.role('textbox', { name: 'Back at' })

const saves = (memory: { readonly saves: Ref.Ref<ReadonlyArray<VltraSettings>> }) =>
  Ref.get(memory.saves)

const withSettings = (settings: VltraSettings) => (vltra: MemoryVltra) =>
  Ref.set(vltra.settings, settings)

const thisDevice: PushDevice = { id: 'device-1', label: 'Mac · Chrome', createdAt: now - 3 * hour }

const phone: PushDevice = { id: 'phone', label: 'iPhone · app', createdAt: now - 48 * hour }

const toast = (play: Play, text: string) => play.expect(Locator.text(text)).toExist()

layer(shellPlatform('/?view=settings'), { buildPerTest: true })('Settings', it => {
  it.effect('shows one section at a time and releases the shortcut recorder on navigation', () =>
    Effect.gen(function* () {
      const { start } = yield* mountSettings()
      const play = yield* start

      yield* play.expect(sectionButton('Notifications')).toHaveAttribute('aria-current', 'true')
      yield* play.expect(shortcuts).toBeAbsent()
      yield* openShortcuts(play)
      yield* play.expect(HtmlLocator.role('heading', { name: 'Notifications' })).toBeAbsent()
      yield* play.click(keyButton('Snooze'))
      yield* play.click(sectionButton('Maintenance'))
      yield* play.expect(sectionButton('Maintenance')).toHaveAttribute('aria-current', 'true')
      yield* play
        .expect(HtmlLocator.role('button', { name: 'Clean up old branches…' }))
        .toBeDisabled()
      yield* play.expect(Locator.text('No old branches to clean up.')).toExist()
      yield* play.press('a')
      assert.strictEqual(yield* currentUrl, '/')
    })
  )

  it.effect('turns notifications on from a click, then sends a test and turns them off', () =>
    Effect.gen(function* () {
      const { push, start } = yield* mountSettings()
      const play = yield* start

      yield* play.expect(pushState).toHaveText('Off on this device')
      yield* play.click(pushButton('Turn on'))
      yield* play.expect(pushState).toHaveText('On for this device')
      assert.deepStrictEqual(yield* Ref.get(push.changes), [{ op: 'turnOn', publicKey: 'BKey' }])

      yield* play.click(pushButton('Send a test'))
      yield* toast(play, 'Test sent')
      yield* play.click(pushButton('Turn off'))
      yield* play.expect(pushState).toHaveText('Off on this device')
      assert.deepStrictEqual((yield* Ref.get(push.changes)).slice(1), [
        { op: 'test', deviceID: 'device-1' },
        { op: 'turnOff', deviceID: 'device-1' }
      ])
    })
  )

  it.effect('stays off, blocked, when the browser is not allowed to ask', () =>
    Effect.gen(function* () {
      const { push, start } = yield* mountSettings()

      yield* Ref.set(push.answer, 'denied')

      const play = yield* start

      yield* play.click(pushButton('Turn on'))
      yield* play.expect(pushState).toHaveText('Blocked')
      yield* play.expect(pushButton('Turn on')).toBeAbsent()
      assert.deepStrictEqual(yield* Ref.get(push.changes), [])
    })
  )

  it.effect('lists the devices that get them, this one marked, the others removable', () =>
    Effect.gen(function* () {
      const { push, start } = yield* mountSettings(vltra =>
        Ref.set(vltra.notifications, { publicKey: 'BKey', devices: [thisDevice, phone] })
      )

      yield* Ref.set(push.status, PushStatus.On({ deviceID: 'device-1' }))

      const play = yield* start
      const devices = HtmlLocator.role('list', { name: 'Devices' })

      yield* play.expect(inSection(devices, Locator.text('· this device'))).toExist()
      yield* play.expect(inSection(devices, Locator.text('added 2d ago'))).toExist()
      yield* play.expect(pushButton('Remove Mac · Chrome')).toBeAbsent()
      yield* play.click(pushButton('Remove iPhone · app'))
      assert.deepStrictEqual(yield* Ref.get(push.changes), [
        { op: 'removeDevice', deviceID: 'phone' }
      ])
    })
  )

  it.effect('says why a change failed', () =>
    Effect.gen(function* () {
      const { push, start } = yield* mountSettings()

      yield* Ref.set(push.status, PushStatus.On({ deviceID: 'device-1' }))

      const play = yield* start

      yield* Ref.set(push.refusing, Option.some('The push service refused: gone'))
      yield* play.click(pushButton('Send a test'))
      yield* toast(play, 'Could not send a test')
      yield* toast(play, 'The push service refused: gone')
      yield* play.expect(pushButton('Send a test')).toBeDisabled(false)
    })
  )

  it.effect('says where they work when this browser cannot get them', () =>
    Effect.gen(function* () {
      const { push, start } = yield* mountSettings()

      yield* Ref.set(push.status, PushStatus.Unsupported({ install: false }))

      const play = yield* start

      yield* play.expect(pushState).toHaveText('Not available')
      yield* play.expect(pushButton('Turn on')).toBeAbsent()
    })
  )

  it.effect('on an iPhone outside the app, points to the Home Screen', () =>
    Effect.gen(function* () {
      const { push, start } = yield* mountSettings()

      yield* Ref.set(push.status, PushStatus.Unsupported({ install: true }))

      const play = yield* start

      yield* play.expect(pushState).toHaveText('Not in Safari')
      yield* play.expect(Locator.text('Share → Add to Home Screen', { exact: false })).toExist()
    })
  )

  it.effect('the wake time is 09:00 until one is saved, then the saved one for every device', () =>
    Effect.gen(function* () {
      const { userSettings, start } = yield* mountSettings()
      const play = yield* start

      yield* openSnooze(play)
      yield* play.expect(wakeField).toHaveValue('09:00')
      yield* play.focus(wakeField)
      yield* play.type(wakeField, '7:3')
      assert.deepStrictEqual(yield* saves(userSettings), [])
      yield* play.type(wakeField, '07:30')
      assert.deepStrictEqual(yield* saves(userSettings), [{ keymap: {}, wakeTime: '07:30' }])
      yield* play.blur(wakeField)
      yield* play.expect(wakeField).toHaveValue('07:30')
    })
  )

  it.effect("the wake time is the server's", () =>
    Effect.gen(function* () {
      const { start } = yield* mountSettings(withSettings({ keymap: {}, wakeTime: '06:15' }))
      const play = yield* start

      yield* openSnooze(play)
      yield* play.expect(wakeField).toHaveValue('06:15')
    })
  )

  it.effect('a failed save goes back and says so', () =>
    Effect.gen(function* () {
      const { userSettings, start } = yield* mountSettings()
      const play = yield* start

      yield* openSnooze(play)
      yield* Ref.set(userSettings.refusing, Option.some('Vltra could not save the settings'))
      yield* play.focus(wakeField)
      yield* play.type(wakeField, '07:30')
      yield* toast(play, 'Could not save the settings: Vltra could not save the settings')
      yield* play.blur(wakeField)
      yield* play.expect(wakeField).toHaveValue('09:00')
    })
  )

  it.effect('moves a wake time this browser kept to the server, once', () =>
    Effect.gen(function* () {
      const store = yield* KeyValueStore.KeyValueStore

      yield* store.set(legacyWakeTimeKey, '08:45')

      const { userSettings, start } = yield* mountSettings()
      const play = yield* start

      yield* openSnooze(play)
      yield* play.expect(wakeField).toHaveValue('08:45')
      assert.deepStrictEqual(yield* saves(userSettings), [{ keymap: {}, wakeTime: '08:45' }])
      assert.isUndefined(yield* store.get(legacyWakeTimeKey))
    })
  )

  it.effect("drops this browser's old wake time when the server already has one", () =>
    Effect.gen(function* () {
      const store = yield* KeyValueStore.KeyValueStore

      yield* store.set(legacyWakeTimeKey, '08:45')

      const { userSettings, start } = yield* mountSettings(
        withSettings({ keymap: {}, wakeTime: '06:15' })
      )

      const play = yield* start

      yield* openSnooze(play)
      yield* play.expect(wakeField).toHaveValue('06:15')
      assert.deepStrictEqual(yield* saves(userSettings), [])
      assert.isUndefined(yield* store.get(legacyWakeTimeKey))
    })
  )

  it.effect('lists every action with its key, then the ⌘ chords', () =>
    Effect.gen(function* () {
      const { start } = yield* mountSettings()
      const play = yield* start

      yield* openShortcuts(play)
      yield* play
        .expect(HtmlLocator.role('heading', { name: 'Keys (while typing, after ⌘G)' }))
        .toExist()
      yield* play.expect(keyButton('Move down')).toHaveText('j')
      yield* play.expect(keyButton('Shortcuts')).toHaveText('?')
      yield* play.expect(keyButton('Stats tab')).toHaveText('t')
      yield* play.expect(chordButton('Leader')).toHaveText('⌘G')
      yield* play.expect(chordButton('New session')).toHaveText('⌘K')
      yield* play.expect(chordButton('Shortcuts')).toHaveText('⌘/')
    })
  )

  it.effect('swaps a tab key with the action on its key, and refuses 1–9', () =>
    Effect.gen(function* () {
      const { userSettings, start } = yield* mountSettings()
      const play = yield* start

      yield* openShortcuts(play)
      yield* play.click(keyButton('Stats tab'))
      yield* play.expect(keyButton('Stats tab')).toHaveText('Press a key…')
      yield* play.press('s')
      yield* play.expect(keyButton('Stats tab')).toHaveText('s')
      yield* play.expect(keyButton('Snooze')).toHaveText('t')
      yield* play.expect(note).toHaveText('Snooze moved to t')
      assert.deepStrictEqual(yield* saves(userSettings), [
        { keymap: { goStats: 's', snooze: 't' } }
      ])

      yield* play.click(keyButton('Snooze'))
      yield* play.press('3')
      yield* play.expect(note).toHaveText('1–9 open the Nth session')
    })
  )

  it.effect('records a new key, swaps the action that had it, and the keys follow at once', () =>
    Effect.gen(function* () {
      const { userSettings, start } = yield* mountSettings()
      const play = yield* start
      const launcher = Locator.attr('aria-label', 'Launcher')

      yield* openShortcuts(play)
      yield* play.click(keyButton('Move down'))
      // Taken by the recorder: `c` does not open the launcher meanwhile.
      yield* play.press('c')
      yield* play.expect(launcher).toBeAbsent()
      yield* play.expect(keyButton('Move down')).toHaveText('c')
      yield* play.expect(keyButton('New session')).toHaveText('j')
      yield* play.expect(note).toHaveText('New session moved to j')
      assert.deepStrictEqual(yield* saves(userSettings), [{ keymap: { down: 'c', new: 'j' } }])

      // On Agents, `c` moves now and `j` opens the launcher.
      yield* play.press('a')
      assert.strictEqual(yield* currentUrl, '/')
      yield* play.press('c')
      assert.notStrictEqual(yield* currentUrl, '/')
      yield* play.press('j')
      yield* play.expect(launcher).toExist()
    })
  )

  it.effect('records chords by the physical key, refusing the browser’s', () =>
    Effect.gen(function* () {
      const { userSettings, start } = yield* mountSettings()
      const play = yield* start

      yield* openShortcuts(play)
      yield* play.click(chordButton('New session'))
      yield* play.press('o')
      yield* play.expect(note).toHaveText('Hold ⌘ (or Ctrl) with the key')
      yield* play.press('w', { code: 'KeyW', meta: true })
      yield* play.expect(note).toHaveText('⌘W belongs to the browser')
      yield* play.press('o', { code: 'KeyO', meta: true })
      yield* play.expect(chordButton('New session')).toHaveText('⌘O')
      assert.deepStrictEqual(yield* saves(userSettings), [{ keymap: { launcher: 'KeyO' } }])
    })
  )

  it.effect('Escape cancels without saving', () =>
    Effect.gen(function* () {
      const { userSettings, start } = yield* mountSettings()
      const play = yield* start

      yield* openShortcuts(play)
      yield* play.click(keyButton('Snooze'))
      yield* play.press('Escape')
      yield* play.expect(keyButton('Snooze')).toHaveText('s')
      assert.deepStrictEqual(yield* saves(userSettings), [])

      // The shell's keys are back: `a` goes to Agents.
      yield* play.press('a')
      assert.strictEqual(yield* currentUrl, '/')
    })
  )

  it.effect('resets one action, or all of them', () =>
    Effect.gen(function* () {
      const { userSettings, start } = yield* mountSettings(
        withSettings({ ...defaultSettings, keymap: { snooze: 'z', down: 'n' } })
      )

      const play = yield* start
      const resetSnooze = inSection(shortcuts, HtmlLocator.role('button', { name: 'Reset Snooze' }))
      const resetAll = inSection(shortcuts, HtmlLocator.role('button', { name: 'Reset all' }))

      yield* openShortcuts(play)
      yield* play.expect(keyButton('Snooze')).toHaveText('z')
      yield* play.click(resetSnooze)
      yield* play.expect(keyButton('Snooze')).toHaveText('s')
      yield* play.expect(resetSnooze).toBeAbsent()

      yield* play.click(resetAll)
      yield* play.expect(keyButton('Move down')).toHaveText('j')
      yield* play.expect(resetAll).toBeAbsent()
      assert.deepStrictEqual(
        (yield* saves(userSettings)).map(saved => saved.keymap),
        [{ down: 'n' }, {}]
      )
    })
  )
})
