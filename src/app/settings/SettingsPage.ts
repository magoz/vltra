import {
  bindingOf,
  chordActions,
  defaultKeymap,
  isChordAction,
  keyActions,
  leaderLabel,
  rebind,
  resetShortcut,
  resolveKeymap,
  shortcutLabel,
  shortcutLabels
} from '#domain/Keymap'
import { Rebind } from '#domain/Keymap'
import type { Keymap, ShortcutAction } from '#domain/Keymap'
import { defaultWakeTime, formatWakeTime, parseWakeTime } from '#domain/SnoozeTime'
import { defaultSettings } from '#domain/Vltra'
import type { PushSettings, VltraSettings } from '#domain/Vltra'
import { plural, relativeTime } from '#domain/VltraFormat'
import { Data, Predicate, Schema } from 'effect'
import { AsyncResult } from 'effect/reactivity'
import { Html, HtmlSubscription } from 'effect/ui/html'
import { buttonClass } from '../kit/Button.ts'
import { cn } from '../kit/ClassNames.ts'
import { inputClass } from '../kit/Input.ts'
import { PushStatus } from '../push/PushStatus.ts'
import { GetNotifications } from '../queries/GetNotifications.ts'
import { GetSettings } from '../queries/GetSettings.ts'
import { ReloadLauncherList } from '../shell/ShellCommands.ts'
import {
  LoadPush,
  RemovePushDevice,
  SaveSettings,
  SendTestPush,
  SettingsPageEvents,
  SettingsPageMessage,
  SettingsSection,
  ShortcutActionSchema,
  TurnPushOff,
  TurnPushOn
} from './Settings.ts'

// Settings (`?view=settings`; the Next app's `settings-page.tsx`, `shortcut-settings.tsx`,
// `time-field.tsx`, `use-push.ts` and `use-wake-time.ts`): this browser's notifications and every
// device that gets them, when snoozed sessions come back, and the keyboard shortcuts.

const SettingsPageModel = Schema.Struct({
  section: SettingsSection,
  /** This browser's notifications; `null` while checking. */
  push: Schema.NullOr(PushStatus),
  /** A notifications change is running (the buttons wait). */
  busy: Schema.Boolean,
  /** The shortcut whose new key the next press sets. */
  recording: Schema.NullOr(ShortcutActionSchema),
  /** What the last press while recording did (a refusal, a swap). */
  note: Schema.NullOr(Schema.String),
  /** The wake time as typed, while it is being typed. */
  wakeDraft: Schema.NullOr(Schema.String)
})

type SettingsPageModel = typeof SettingsPageModel.Type

/** This browser's notifications in words: a status, then what to do about it. */
export const pushStatusText = (
  status: PushStatus | null
): { readonly label: string; readonly detail: string; readonly on: boolean } =>
  status === null
    ? { label: 'Checking…', detail: '', on: false }
    : PushStatus.match(status, {
        Unsupported: ({ install }) =>
          install
            ? {
                label: 'Not in Safari',
                detail:
                  'On an iPhone or iPad, notifications come to the Home Screen app: Share → Add to Home Screen, then open Vltra from there.',
                on: false
              }
            : {
                label: 'Not available',
                detail: 'This browser cannot get notifications.',
                on: false
              },
        Denied: () => ({
          label: 'Blocked',
          detail:
            "The browser was told not to allow Vltra's notifications. Allow them in its site settings (on an iPhone: Settings → Notifications → Vltra), then come back.",
          on: false
        }),
        Off: () => ({
          label: 'Off on this device',
          detail:
            'Turn them on to hear about sessions that need you while Vltra is not in front of you.',
          on: false
        }),
        On: () => ({ label: 'On for this device', detail: '', on: true })
      })

/** Keys that only modify; recording waits for the key they come with. */
const modifierKeys: ReadonlyArray<string> = ['Shift', 'Meta', 'Control', 'Alt', 'CapsLock']

type RecordedKey = {
  readonly key: string
  readonly code: string
  readonly meta: boolean
  readonly ctrl: boolean
  readonly alt: boolean
}

/** A press while recording: the new binding, a modifier alone (wait), or why not. */
type Recorded = Data.TaggedEnum<{
  Binding: { readonly binding: string }
  Wait: Record<never, never>
  Refused: { readonly reason: string }
}>

const Recorded = Data.taggedEnum<Recorded>()

/** What a press means while recording `action`. */
export const recordedKey = (action: ShortcutAction, press: RecordedKey): Recorded => {
  if (modifierKeys.includes(press.key)) return Recorded.Wait()

  if (isChordAction(action)) {
    return press.meta || press.ctrl
      ? Recorded.Binding({ binding: press.code })
      : Recorded.Refused({ reason: 'Hold ⌘ (or Ctrl) with the key' })
  }

  return press.meta || press.ctrl || press.alt
    ? Recorded.Refused({ reason: 'A single key, without ⌘, Ctrl or ⌥' })
    : Recorded.Binding({ binding: press.key })
}

type SettingsQueries = {
  readonly settings: AsyncResult.AsyncResult<VltraSettings, unknown>
  readonly notifications: AsyncResult.AsyncResult<PushSettings, unknown>
}

const settingsOf = (queries: SettingsQueries): VltraSettings | undefined =>
  AsyncResult.isSuccess(queries.settings) ? queries.settings.value : undefined

const notificationsOf = (queries: SettingsQueries): PushSettings | undefined =>
  AsyncResult.isSuccess(queries.notifications) ? queries.notifications.value : undefined

const onDevice = (status: PushStatus | null) =>
  status !== null && Predicate.isTagged(status, 'On') ? status.deviceID : undefined

export const SettingsPage = Html.component({
  name: 'SettingsPage',
  props: Schema.Struct({ now: Schema.Number, oldBranches: Schema.NullOr(Schema.Number) }),
  model: SettingsPageModel,
  message: SettingsPageMessage,
  events: SettingsPageEvents,
  queries: {
    settings: { query: GetSettings, args: () => ({}) },
    notifications: { query: GetNotifications, args: () => ({}) }
  },
  restore: false
}).make({
  init: $ =>
    $.set({
      section: 'Notifications',
      push: null,
      busy: false,
      recording: null,
      note: null,
      wakeDraft: null
    }).run(LoadPush.make({})),
  update: {
    PickedSection: ($, { section }) => {
      if (section === $.model.section) return $.model

      const step = $.evolve({ section, recording: null, note: null, wakeDraft: null })

      const selected =
        $.model.recording === null
          ? step
          : step.emit(SettingsPageEvents.ChangedRecording({ recording: false }))

      return section === 'Maintenance' ? selected.run(ReloadLauncherList.make({})) : selected
    },
    ClickedCleanUpOldBranches: $ =>
      $.set($.model).emit(SettingsPageEvents.RequestedBranchCleanup()),
    LoadedPush: ($, { status }) => $.evolve({ push: status }),
    ClickedTurnOn: $ => {
      const loaded = notificationsOf($.queries)

      return loaded === undefined || $.model.busy
        ? $.model
        : $.evolve({ busy: true }).run(TurnPushOn.make({ publicKey: loaded.publicKey }))
    },
    TurnedOn: ($, { status }) => $.evolve({ busy: false, push: status }),
    FailedTurnOn: ($, { message }) =>
      $.evolve({ busy: false, push: PushStatus.Off() }).emit(
        SettingsPageEvents.Toasted({
          type: 'error',
          title: 'Could not turn notifications on',
          description: message
        })
      ),
    ClickedTurnOff: $ => {
      const deviceID = onDevice($.model.push)

      return deviceID === undefined || $.model.busy
        ? $.model
        : $.evolve({ busy: true }).run(TurnPushOff.make({ deviceID }))
    },
    TurnedOff: ($, { problem }) => {
      const off = $.evolve({ busy: false, push: PushStatus.Off() })

      return problem === null
        ? off
        : off.emit(
            SettingsPageEvents.Toasted({
              type: 'error',
              title: 'Could not turn notifications off',
              description: problem
            })
          )
    },
    ClickedTest: $ => {
      const deviceID = onDevice($.model.push)

      return deviceID === undefined || $.model.busy
        ? $.model
        : $.evolve({ busy: true }).run(SendTestPush.make({ deviceID }))
    },
    SentTest: $ =>
      $.evolve({ busy: false }).emit(
        SettingsPageEvents.Toasted({ type: 'message', title: 'Test sent' })
      ),
    FailedTest: ($, { message }) =>
      $.evolve({ busy: false }).emit(
        SettingsPageEvents.Toasted({
          type: 'error',
          title: 'Could not send a test',
          description: message
        })
      ),
    ClickedRemoveDevice: ($, { deviceID }) =>
      $.model.busy ? $.model : $.evolve({ busy: true }).run(RemovePushDevice.make({ deviceID })),
    RemovedDevice: $ => $.evolve({ busy: false }),
    FailedRemoveDevice: ($, { message }) =>
      $.evolve({ busy: false }).emit(
        SettingsPageEvents.Toasted({
          type: 'error',
          title: 'Could not remove the device',
          description: message
        })
      ),
    TypedWakeTime: ($, { text }) => {
      const settings = settingsOf($.queries)
      const time = parseWakeTime(text)
      const typed = $.evolve({ wakeDraft: text })

      return settings === undefined || time === undefined
        ? typed
        : typed.run(
            SaveSettings.make({ settings: { ...settings, wakeTime: formatWakeTime(time) } })
          )
    },
    LeftWakeTime: $ => $.evolve({ wakeDraft: null }),
    ClickedRecord: ($, { action }) => {
      const recording = $.model.recording === action ? null : action

      return $.evolve({ recording, note: null }).emit(
        SettingsPageEvents.ChangedRecording({ recording: recording !== null })
      )
    },
    PressedRecordKey: ($, press) => {
      const action = $.model.recording
      const settings = settingsOf($.queries)

      if (action === null || settings === undefined) return $.model

      if (press.key === 'Escape') {
        return $.evolve({ recording: null, note: null }).emit(
          SettingsPageEvents.ChangedRecording({ recording: false })
        )
      }

      return Recorded.$match(recordedKey(action, press), {
        Wait: () => $.model,
        Refused: ({ reason }) => $.evolve({ note: reason }),
        Binding: ({ binding }) => {
          const plan = rebound($.model, settings, action, rebind(settings.keymap, action, binding))
          const step = $.evolve(plan.fields)

          const saved =
            plan.save === undefined ? step : step.run(SaveSettings.make({ settings: plan.save }))

          return plan.ended
            ? saved.emit(SettingsPageEvents.ChangedRecording({ recording: false }))
            : saved
        }
      })
    },
    ClickedReset: ($, { action }) => {
      const settings = settingsOf($.queries)

      if (settings === undefined) return $.model

      const plan = rebound($.model, settings, action, resetShortcut(settings.keymap, action))
      const step = $.evolve(plan.fields)

      const saved =
        plan.save === undefined ? step : step.run(SaveSettings.make({ settings: plan.save }))

      return plan.ended
        ? saved.emit(SettingsPageEvents.ChangedRecording({ recording: false }))
        : saved
    },
    ClickedResetAll: $ => {
      const settings = settingsOf($.queries)

      if (settings === undefined) return $.model

      const reset = $.evolve({ recording: null, note: null }).run(
        SaveSettings.make({ settings: { ...settings, keymap: {} } })
      )

      return $.model.recording === null
        ? reset
        : reset.emit(SettingsPageEvents.ChangedRecording({ recording: false }))
    },
    SavedSettings: $ => $.model,
    FailedSaveSettings: ($, { message }) =>
      $.set($.model).emit(
        SettingsPageEvents.Toasted({
          type: 'error',
          title: `Could not save the settings: ${message}`
        })
      )
  },
  subscriptions: ({ model }) => [
    // While recording, every key is the recorder's, ahead of Vltra's own (which stand down).
    model.recording !== null &&
      HtmlSubscription.onDocument(
        'keydown',
        ({ key, code, meta, ctrl, alt }) =>
          SettingsPageMessage.PressedRecordKey({ key, code, meta, ctrl, alt }),
        { capture: true, preventDefault: true }
      )
  ],
  view: (h, model) => {
    const settings = settingsOf(h.queries) ?? defaultSettings
    const notifications = notificationsOf(h.queries)

    const panel = () => {
      switch (model.section) {
        case 'Notifications':
          return Notifications(h, model, notifications, h.props.now)
        case 'Snooze':
          return SnoozeTime(h, model, settings)
        case 'Keyboard shortcuts':
          return Shortcuts(h, model, settings)
        case 'Maintenance':
          return Maintenance(h, h.props.oldBranches)
      }
    }

    return h.div.class('flex min-h-0 flex-1 flex-col lg:flex-row').children(
      h.h2.class('sr-only').children('Settings'),
      h.nav
        .attr('aria-label', 'Settings sections')
        .class(
          'grid shrink-0 grid-cols-[auto_1fr] border-b sm:grid-cols-4 lg:flex lg:w-60 lg:flex-col lg:overflow-y-auto lg:border-r lg:border-b-0 lg:py-3'
        )
        .children(
          SettingsSection.literals.map(section =>
            h.button
              .key(section)
              .attrs({
                type: 'button',
                'aria-current': model.section === section ? 'true' : undefined
              })
              .class(
                cn(
                  'focus-visible:ring-ring/50 min-h-11 shrink-0 border-l-2 px-3 text-left text-xs outline-none focus-visible:ring-[3px] focus-visible:ring-inset lg:min-h-10 lg:px-4 lg:text-[13px]',
                  model.section === section
                    ? 'border-l-attention bg-card font-semibold'
                    : 'text-muted-foreground hover:bg-accent/40 hover:text-foreground border-l-transparent'
                )
              )
              .on('click', SettingsPageMessage.PickedSection({ section }))
              .children(section)
          )
        ),
      h.div
        .key(model.section)
        .class('min-h-0 min-w-0 flex-1 lg:overflow-y-auto')
        .children(h.div.class('max-w-3xl p-4 lg:px-8 lg:py-6').children(panel()))
    )
  }
})

type H = Html.H<SettingsPageMessage>

/**
 * A new binding (or why not), as a plan: saved for every device, the recording ended, the note
 * naming the action that took the old key, if any.
 */
/** What a new binding does: the Model's fields, the settings to save, whether recording ended. */
type ReboundPlan = {
  readonly fields: Partial<SettingsPageModel>
  readonly save: VltraSettings | undefined
  readonly ended: boolean
}

const rebound = (
  model: SettingsPageModel,
  settings: VltraSettings,
  action: ShortcutAction,
  result: Rebind
): ReboundPlan =>
  Rebind.$match(result, {
    Invalid: ({ reason }): ReboundPlan => ({
      fields: { note: reason },
      save: undefined,
      ended: false
    }),
    Rebound: ({ overrides, swapped }): ReboundPlan => ({
      fields: {
        recording: null,
        note:
          swapped === undefined
            ? null
            : `${shortcutLabels[swapped]} moved to ${shortcutLabel(resolveKeymap(settings.keymap), action)}`
      },
      save: { ...settings, keymap: overrides },
      ended: model.recording !== null
    })
  })

const sectionClass = 'bg-background'

const sectionTitleClass = 'border-b pb-3 text-lg font-semibold'

/** This browser: its status and the buttons for it. */
const ThisDevice = (h: H, model: SettingsPageModel, ready: boolean) => {
  const status = pushStatusText(model.push)
  const on = model.push !== null && Predicate.isTagged(model.push, 'On')
  const off = model.push !== null && Predicate.isTagged(model.push, 'Off')

  return h.div.class('flex flex-col gap-3').children(
    h.p
      .attr('role', 'status')
      .class('flex items-center gap-2')
      .children(
        h.span
          .attr('aria-hidden', 'true')
          .class(
            cn(
              'inline-block size-2 rounded-full',
              status.on ? 'bg-attention' : 'border-muted-foreground border'
            )
          ),
        h.span.class(cn('font-semibold', status.on && 'text-attention')).children(status.label)
      ),
    status.detail !== '' && h.p.class('text-muted-foreground').children(status.detail),
    h.div.class('flex flex-wrap gap-2').children(
      off &&
        h.button
          .key('turn-on')
          .attr('type', 'button')
          .disabled(!ready)
          .class(buttonClass({}))
          .on('click', SettingsPageMessage.ClickedTurnOn())
          .children('Turn on'),
      on &&
        h.button
          .key('test')
          .attr('type', 'button')
          .disabled(!ready)
          .class(buttonClass({ variant: 'outline' }))
          .on('click', SettingsPageMessage.ClickedTest())
          .children('Send a test'),
      on &&
        h.button
          .key('turn-off')
          .attr('type', 'button')
          .disabled(!ready)
          .class(buttonClass({ variant: 'outline' }))
          .on('click', SettingsPageMessage.ClickedTurnOff())
          .children('Turn off')
    )
  )
}

/** Every device that gets pushes, this one marked; the others can be removed from here. */
const Devices = (
  h: H,
  model: SettingsPageModel,
  notifications: PushSettings | undefined,
  now: number
) => {
  const devices = notifications?.devices ?? []
  const current = onDevice(model.push)

  if (devices.length === 0) {
    return h.p.class('text-muted-foreground').children('No device gets notifications yet.')
  }

  return h.ul
    .attr('aria-label', 'Devices')
    .class('border-t')
    .children(
      devices.map(device =>
        h.li
          .key(device.id)
          .class('flex min-h-10 items-center gap-3 border-b py-1.5')
          .children(
            h.span
              .class('min-w-0 flex-1 truncate')
              .children(
                device.label,
                device.id === current &&
                  h.span.class('text-muted-foreground').children(' · this device')
              ),
            h.span
              .class('text-muted-foreground shrink-0 text-xs')
              .children(`added ${relativeTime(device.createdAt, now)} ago`),
            device.id !== current &&
              h.button
                .attrs({ type: 'button', 'aria-label': `Remove ${device.label}` })
                .disabled(model.busy)
                .class(buttonClass({ variant: 'ghost', size: 'sm' }))
                .on('click', SettingsPageMessage.ClickedRemoveDevice({ deviceID: device.id }))
                .children('Remove')
          )
      )
    )
}

/** Vltra's notifications (DESIGN.md "Notifications"): this browser, then every device. */
const Notifications = (
  h: H,
  model: SettingsPageModel,
  notifications: PushSettings | undefined,
  now: number
) =>
  h.section
    .attr('aria-labelledby', 'settings-notifications')
    .class(sectionClass)
    .children(
      h.h3.attr('id', 'settings-notifications').class(sectionTitleClass).children('Notifications'),
      h.div
        .class('flex flex-col gap-5 py-4')
        .children(
          ThisDevice(h, model, notifications !== undefined && !model.busy),
          h.p
            .class('text-muted-foreground text-xs')
            .children(
              'A session blocked on a permission or a question for 45 seconds, or a run that ended 2 minutes ago and that you have not opened or marked done. Several at once come as one.'
            ),
          h.div
            .class('flex flex-col gap-2')
            .children(
              h.h4.class('text-xs font-semibold').children('Devices'),
              Devices(h, model, notifications, now)
            )
        )
    )

/**
 * When snoozed sessions come back on their day (the same on every device, 09:00 unless changed),
 * typed as `HH:MM` in Vltra's own field: each valid time is saved, an invalid draft is marked and
 * goes back to the last valid time when the field is left.
 */
const SnoozeTime = (h: H, model: SettingsPageModel, settings: VltraSettings) => {
  const time =
    (settings.wakeTime === undefined ? undefined : parseWakeTime(settings.wakeTime)) ??
    defaultWakeTime

  const invalid = model.wakeDraft !== null && parseWakeTime(model.wakeDraft) === undefined

  return h.section
    .attr('aria-labelledby', 'settings-snooze')
    .class(sectionClass)
    .children(
      h.h3.attr('id', 'settings-snooze').class(sectionTitleClass).children('Snooze'),
      h.div.class('flex flex-col gap-3 py-4').children(
        h.div.class('flex items-center gap-3').children(
          h.span.children('Back at'),
          h.input
            .attrs({
              'aria-label': 'Back at',
              'aria-invalid': invalid ? 'true' : 'false',
              inputmode: 'numeric',
              autocomplete: 'off',
              placeholder: 'HH:MM',
              maxlength: '5'
            })
            .value(model.wakeDraft ?? formatWakeTime(time))
            .class(cn(inputClass, 'w-20 text-center tabular-nums'))
            .on('input', ({ value }) => SettingsPageMessage.TypedWakeTime({ text: value }))
            .on('blur', SettingsPageMessage.LeftWakeTime())
        ),
        h.p
          .class('text-muted-foreground text-xs')
          .children(
            "A snoozed session comes back to Agents at this time on the day you pick, in this browser's time zone (or sooner, when its agent ends a new run). The same on every device."
          )
      )
    )
}

const maintenanceDetail = (count: number | null) => {
  if (count === null) return 'Waiting for the repository list…'

  if (count === 0) return 'No old branches to clean up.'

  return 'Only local branches with all commits on GitHub qualify. We skip checked-out branches and those used by sessions that are working, snoozed or need you.'
}

const Maintenance = (h: H, count: number | null) =>
  h.section
    .attr('aria-labelledby', 'settings-maintenance')
    .class(sectionClass)
    .children(
      h.h3.attr('id', 'settings-maintenance').class(sectionTitleClass).children('Maintenance'),
      h.div.class('flex flex-col items-start gap-3 py-4').children(
        h.button
          .attrs({ type: 'button', 'aria-haspopup': 'dialog' })
          .disabled(count === null || count === 0)
          .class(buttonClass({ variant: 'outline', className: 'max-lg:h-11' }))
          .on('click', SettingsPageMessage.ClickedCleanUpOldBranches())
          .children(
            count === null || count === 0
              ? 'Clean up old branches…'
              : `Clean up ${plural(count, 'old branch', 'old branches')}…`
          ),
        h.p.class('text-muted-foreground text-xs').children(maintenanceDetail(count))
      )
    )

/** One action: its name, Reset when changed, and its key (a press records a new one). */
const ShortcutRow = (h: H, keymap: Keymap, action: ShortcutAction, recording: boolean) => {
  const label = shortcutLabel(keymap, action)
  const changed = bindingOf(keymap, action) !== bindingOf(defaultKeymap, action)

  return h.li
    .key(action)
    .attr('data-action', action)
    .class('flex items-center gap-3 border-b py-1.5 last:border-b-0')
    .children(
      h.span.key('name').class('min-w-0 flex-1 truncate').children(shortcutLabels[action]),
      // Keyed: Reset appearing before the key must not take the key's element (and its focus).
      changed &&
        h.button
          .key('reset')
          .attrs({ type: 'button', 'aria-label': `Reset ${shortcutLabels[action]}` })
          .class(buttonClass({ variant: 'ghost', size: 'sm' }))
          .on('click', SettingsPageMessage.ClickedReset({ action }))
          .children('Reset'),
      h.button
        .key('key')
        .attrs({
          type: 'button',
          'aria-label': `${shortcutLabels[action]}: ${label}. Change`,
          'aria-pressed': recording ? 'true' : 'false'
        })
        .class(
          cn(
            'focus-visible:ring-ring/50 hover:bg-accent min-w-16 border px-2 py-0.5 text-center font-mono text-xs outline-none focus-visible:ring-[3px]',
            recording ? 'border-attention text-attention' : 'text-foreground'
          )
        )
        .on('click', SettingsPageMessage.ClickedRecord({ action }))
        .children(recording ? 'Press a key…' : label)
    )
}

/**
 * The keyboard shortcuts: every action's key, the same on every device (the settings file). Click
 * a key and press the new one (Escape cancels); an action already on it takes the old key instead,
 * and a note says so. The keys after the leader, then the `⌘` chords (the leader among them);
 * Enter, Escape, the arrows and `1`–`9` stay fixed; `⌘1`–`⌘9` are the browser's tabs.
 */
const Shortcuts = (h: H, model: SettingsPageModel, settings: VltraSettings) => {
  const keymap = resolveKeymap(settings.keymap)
  const changed = Object.keys(settings.keymap).length > 0
  const row = (action: ShortcutAction) => ShortcutRow(h, keymap, action, model.recording === action)
  const subheadClass = 'text-muted-foreground border-t pt-2 pb-1 text-xs'

  return h.section
    .attr('aria-labelledby', 'settings-shortcuts')
    .class(sectionClass)
    .children(
      h.div.class('flex items-center justify-between border-b pb-3').children(
        h.h3
          .attr('id', 'settings-shortcuts')
          .class('text-lg font-semibold')
          .children('Keyboard shortcuts'),
        changed &&
          h.button
            .attr('type', 'button')
            .class(buttonClass({ variant: 'ghost', size: 'sm' }))
            .on('click', SettingsPageMessage.ClickedResetAll())
            .children('Reset all')
      ),
      h.p
        .attr('role', 'status')
        .class('text-muted-foreground min-h-8 py-2 text-xs')
        .children(
          model.note ??
            (model.recording === null
              ? 'Click a key, then press the new one. The same on every device.'
              : 'Press the new key; Escape cancels.')
        ),
      h.h4.class(subheadClass).children(`Keys (while typing, after ${leaderLabel(keymap)})`),
      h.ul.attr('aria-label', 'Keys').children(keyActions.map(row)),
      h.h4.class(subheadClass).children('With ⌘ (or Ctrl)'),
      h.ul.attr('aria-label', 'With ⌘').children(chordActions.map(row)),
      h.p
        .class('text-muted-foreground border-t py-2 text-xs')
        .children(
          "Fixed: ↵ open, esc close, arrows move, the leader then 1–9 the Nth session. ⌘1–9 stay the browser's tabs."
        )
    )
}
