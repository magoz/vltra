'use client'

import { Data } from 'effect'
import { useEffect, useState } from 'react'
import { useSettings } from '@/app/use-settings'
import { Button } from '@/components/ui/button'
import {
  bindingOf,
  chordActions,
  defaultKeymap,
  goActions,
  isChordAction,
  keyActions,
  rebind,
  resetShortcut,
  shortcutLabel,
  shortcutLabels
} from '@/lib/data/vltra/keymap'
import { Rebind } from '@/lib/data/vltra/keymap'
import type { ShortcutAction } from '@/lib/data/vltra/keymap'
import { cn } from '@/lib/utils'

/** Keys that only modify; recording waits for the key they come with. */
const modifierKeys: ReadonlyArray<string> = ['Shift', 'Meta', 'Control', 'Alt', 'CapsLock']

/** A key press while recording: the new binding, a modifier alone (wait), or why not. */
type Recorded = Data.TaggedEnum<{
  Binding: { readonly binding: string }
  Wait: Record<never, never>
  Refused: { readonly reason: string }
}>

const Recorded = Data.taggedEnum<Recorded>()

/** What a key press means while recording `action`. */
const recorded = (action: ShortcutAction, event: KeyboardEvent): Recorded => {
  if (modifierKeys.includes(event.key)) return Recorded.Wait()

  if (isChordAction(action)) {
    return event.metaKey || event.ctrlKey
      ? Recorded.Binding({ binding: event.code })
      : Recorded.Refused({ reason: 'Hold ⌘ (or Ctrl) with the key' })
  }

  return event.metaKey || event.ctrlKey || event.altKey
    ? Recorded.Refused({ reason: 'A plain key, without ⌘, Ctrl or ⌥' })
    : Recorded.Binding({ binding: event.key })
}

function ShortcutRow({
  action,
  recording,
  onRecord,
  onReset
}: {
  readonly action: ShortcutAction
  readonly recording: boolean
  readonly onRecord: () => void
  readonly onReset: () => void
}) {
  const { keymap } = useSettings()
  const label = shortcutLabel(keymap, action)
  const changed = bindingOf(keymap, action) !== bindingOf(defaultKeymap, action)

  return (
    <li
      data-action={action}
      className="flex items-center gap-3 border-b px-3 py-1.5 last:border-b-0"
    >
      <span className="min-w-0 flex-1 truncate">{shortcutLabels[action]}</span>
      {changed ? (
        <Button
          variant="ghost"
          size="sm"
          onClick={onReset}
          aria-label={`Reset ${shortcutLabels[action]}`}
        >
          Reset
        </Button>
      ) : null}
      <button
        type="button"
        aria-label={`${shortcutLabels[action]}: ${label}. Change`}
        aria-pressed={recording}
        onClick={onRecord}
        className={cn(
          'focus-visible:ring-ring/50 hover:bg-accent min-w-16 border px-2 py-0.5 text-center font-mono text-xs outline-none focus-visible:ring-[3px]',
          recording ? 'border-attention text-attention' : 'text-foreground'
        )}
      >
        {recording ? 'Press a key…' : label}
      </button>
    </li>
  )
}

/**
 * Settings → Keyboard shortcuts: every action's key, the same on every device (the settings
 * file). Click a key and press the new one (Escape cancels); an action already on it takes the
 * old key instead, and a note says so. Plain keys, the tab keys after `g`, and `⌘` chords (the
 * leader among them); Enter, Escape, the arrows and
 * `1`–`9` stay fixed; `⌘1`–`⌘9` are the browser's tabs.
 */
export function ShortcutSettings() {
  const { settings, keymap, save } = useSettings()
  const [recording, setRecording] = useState<ShortcutAction>()
  const [note, setNote] = useState<string>()

  /** Saves `action`'s new binding; the note names the action that took its old one, if any. */
  const apply = (action: ShortcutAction, result: Rebind) =>
    Rebind.$match(result, {
      Invalid: ({ reason }) => setNote(reason),
      Rebound: ({ overrides, swapped }) => {
        save({ ...settings, keymap: overrides })
        setRecording(undefined)
        setNote(
          swapped === undefined
            ? undefined
            : `${shortcutLabels[swapped]} moved to ${shortcutLabel(keymap, action)}`
        )
      }
    })

  // While recording, every key is the recorder's: taken on the window, ahead of Vltra's own keys.
  useEffect(() => {
    if (recording === undefined) return

    const onKey = (event: KeyboardEvent) => {
      event.preventDefault()
      event.stopImmediatePropagation()

      if (event.key === 'Escape') {
        setRecording(undefined)
        setNote(undefined)

        return
      }

      Recorded.$match(recorded(recording, event), {
        Wait: () => undefined,
        Refused: ({ reason }) => setNote(reason),
        Binding: ({ binding }) => apply(recording, rebind(settings.keymap, recording, binding))
      })
    }

    window.addEventListener('keydown', onKey, { capture: true })

    return () => window.removeEventListener('keydown', onKey, { capture: true })
  })

  const changed = Object.keys(settings.keymap).length > 0

  const row = (action: ShortcutAction) => (
    <ShortcutRow
      key={action}
      action={action}
      recording={recording === action}
      onRecord={() => {
        setNote(undefined)
        setRecording(current => (current === action ? undefined : action))
      }}
      onReset={() => {
        setRecording(undefined)
        apply(action, resetShortcut(settings.keymap, action))
      }}
    />
  )

  return (
    <section aria-labelledby="settings-shortcuts" className="bg-background border">
      <div className="flex items-center justify-between border-b px-3 py-2">
        <h3 id="settings-shortcuts" className="font-semibold">
          Keyboard shortcuts
        </h3>
        {changed ? (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setRecording(undefined)
              setNote(undefined)
              save({ ...settings, keymap: {} })
            }}
          >
            Reset all
          </Button>
        ) : null}
      </div>
      <p role="status" className="text-muted-foreground min-h-8 px-3 py-2 text-xs">
        {note ??
          (recording === undefined
            ? 'Click a key, then press the new one. The same on every device.'
            : 'Press the new key; Escape cancels.')}
      </p>
      <h4 className="text-muted-foreground border-t px-3 pt-2 pb-1 text-xs">Keys</h4>
      <ul aria-label="Keys">{keyActions.map(row)}</ul>
      <h4 className="text-muted-foreground border-t px-3 pt-2 pb-1 text-xs">
        Go to: {shortcutLabel(keymap, 'go')} then
      </h4>
      <ul aria-label="Go to">{goActions.map(row)}</ul>
      <h4 className="text-muted-foreground border-t px-3 pt-2 pb-1 text-xs">
        With ⌘ (Ctrl), also while typing
      </h4>
      <ul aria-label="With ⌘">{chordActions.map(row)}</ul>
      <p className="text-muted-foreground border-t px-3 py-2 text-xs">
        Fixed: ↵ open, esc close, arrows move, 1–9 the Nth session. While typing, the leader then
        any key above acts as if you were not. ⌘1–9 stay the browser&apos;s tabs.
      </p>
    </section>
  )
}
