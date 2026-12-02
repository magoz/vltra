'use client'

import { ChevronRightIcon } from 'lucide-react'
import { createContext, useContext, useMemo, useState } from 'react'
import type { KeyboardEvent, ReactNode } from 'react'
import {
  dayAt,
  formatWakeTime,
  nextDayFor,
  presetText,
  snoozePresets,
  startOfDay,
  wakeText
} from '@/app/snooze-time'
import type { WakeTime } from '@/app/snooze-time'
import { TimeField } from '@/app/time-field'
import { sessionTitle } from '@/app/vltra-format'
import { useVltra } from '@/app/vltra-context'
import { useHandled } from '@/app/use-handled'
import { usePhoneLayout } from '@/app/use-phone-layout'
import { useKeymap } from '@/app/use-settings'
import { useWakeTime } from '@/app/use-wake-time'
import { Button } from '@/components/ui/button'
import { Calendar } from '@/components/ui/calendar'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  sheetRow
} from '@/components/ui/sheet'
import { shortcutLabel } from '@/lib/data/vltra/keymap'
import { cn } from '@/lib/utils'

/** Opens the snooze picker for a session. */
export type SnoozePicker = { readonly pick: (sessionID: string) => void }

const SnoozeContext = createContext<SnoozePicker | undefined>(undefined)

export function useSnoozePicker(): SnoozePicker {
  const picker = useContext(SnoozeContext)

  if (picker === undefined) throw new Error('useSnoozePicker needs a SnoozeProvider')

  return picker
}

/**
 * The snooze picker for what is inside: one dialog (a bottom sheet on the phone), opened by `pick`
 * (a card's or the toolbar's Snooze, a right swipe, the `s` key). It snoozes through the nearest
 * `HandledProvider`, so inside Agents the next session opens, as after Done.
 */
export function SnoozeProvider({ children }: { readonly children: ReactNode }) {
  const [target, setTarget] = useState<string>()
  const picker = useMemo(() => ({ pick: (sessionID: string) => setTarget(sessionID) }), [])
  const phone = usePhoneLayout()
  const close = () => setTarget(undefined)

  return (
    <SnoozeContext value={picker}>
      {children}
      {target === undefined ? null : phone ? (
        <SnoozeSheet sessionID={target} onClose={close} />
      ) : (
        <SnoozeDialog sessionID={target} onClose={close} />
      )}
    </SnoozeContext>
  )
}

/**
 * A day of the calendar at a typed time (the wake time unless changed): the next day that time
 * comes (today while it is ahead) until another is clicked; `onChoose` gets the instant.
 */
function PickDay({ onChoose }: { readonly onChoose: (until: number) => void }) {
  const { now } = useVltra()
  const [wakeTime] = useWakeTime()
  const [day, setDay] = useState<Date>()
  const [time, setTime] = useState<WakeTime>()
  const at = time ?? wakeTime
  // Until a day is clicked, the next time `at` comes: today if still ahead, else tomorrow.
  const shownDay = day ?? nextDayFor(now, at)
  const picked = dayAt(shownDay, at)
  const ready = picked > now

  return (
    <form
      aria-label="Pick a day and time"
      className="flex flex-col items-center gap-3"
      onSubmit={event => {
        event.preventDefault()

        if (ready) onChoose(picked)
      }}
    >
      <Calendar
        mode="single"
        selected={shownDay}
        onSelect={setDay}
        today={startOfDay(now)}
        defaultMonth={startOfDay(now)}
        disabled={{ before: startOfDay(now) }}
      />
      <div className="flex w-full items-center gap-2">
        <TimeField label="Time" value={at} onChange={setTime} />
        <Button type="submit" variant="solid" className="flex-1" disabled={!ready}>
          {ready ? `Snooze until ${wakeText(picked, now)}` : 'Pick a later time'}
        </Button>
      </div>
    </form>
  )
}

/**
 * The phone's snooze picker, a bottom sheet: `Snooze until` with the session's title, then the
 * presets with the time each resolves to (`Tomorrow · Thu 08:00`; the first, the usual choice, in
 * green), then `Pick a day and time ›`, which swaps in the calendar and a time (`PickDay`), and
 * Cancel.
 */
function SnoozeSheet({
  sessionID,
  onClose
}: {
  readonly sessionID: string
  readonly onClose: () => void
}) {
  const { view, now } = useVltra()
  const { snooze } = useHandled()
  const [wakeTime] = useWakeTime()
  const [step, setStep] = useState<'presets' | 'calendar'>('presets')
  const row = view.rows.get(sessionID)

  const choose = (until: number) => {
    snooze(sessionID, until)
    onClose()
  }

  return (
    <Sheet
      open
      onOpenChange={open => {
        if (!open) onClose()
      }}
    >
      <SheetContent>
        <SheetHeader>
          <SheetTitle>Snooze until</SheetTitle>
          <SheetDescription>{row === undefined ? sessionID : sessionTitle(row)}</SheetDescription>
        </SheetHeader>
        {step === 'presets' ? (
          <>
            <ul aria-label="When">
              {snoozePresets(now, wakeTime).map((preset, index) => (
                <li key={preset.label}>
                  <button
                    type="button"
                    onClick={() => choose(preset.until)}
                    className={cn(sheetRow, index === 0 && 'text-attention')}
                  >
                    <span>{preset.label}</span>
                    <span className={cn('text-[13px]', index > 0 && 'text-muted-foreground')}>
                      {presetText(preset.until, now)}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
            <button type="button" onClick={() => setStep('calendar')} className={sheetRow}>
              <span>Pick a day and time</span>
              <ChevronRightIcon
                aria-hidden="true"
                className="text-muted-foreground size-4.5"
                strokeWidth={1.6}
              />
            </button>
          </>
        ) : (
          <div className="border-hairline border-b p-4">
            <PickDay onChoose={choose} />
          </div>
        )}
        <SheetClose className={cn(sheetRow, 'text-muted-foreground justify-center border-b-0')}>
          Cancel
        </SheetClose>
      </SheetContent>
    </Sheet>
  )
}

/**
 * Snooze until: tomorrow, next Monday or a week from today (`1`–`3`) at the wake time set in
 * Settings, or a time of my own (the wake time unless changed) on a day of the calendar: the next
 * day that time comes (today while it is ahead) until another is clicked.
 */
function SnoozeDialog({
  sessionID,
  onClose
}: {
  readonly sessionID: string
  readonly onClose: () => void
}) {
  const { view, now } = useVltra()
  const { snooze } = useHandled()
  const [wakeTime] = useWakeTime()
  const row = view.rows.get(sessionID)
  const presets = snoozePresets(now, wakeTime)

  const choose = (until: number) => {
    snooze(sessionID, until)
    onClose()
  }

  const onKeyDown = (event: KeyboardEvent) => {
    const preset = presets[Number(event.key) - 1]

    if (preset === undefined || event.target instanceof HTMLInputElement) return

    event.preventDefault()
    choose(preset.until)
  }

  return (
    <Dialog
      open
      onOpenChange={open => {
        if (!open) onClose()
      }}
    >
      <DialogContent
        onKeyDown={onKeyDown}
        className="top-[8vh] left-1/2 w-[20rem] -translate-x-1/2 gap-3 p-4"
      >
        <DialogTitle>Snooze until</DialogTitle>
        <DialogDescription className="truncate">
          {row === undefined ? sessionID : sessionTitle(row)}
        </DialogDescription>
        <ul aria-label="When" className="flex flex-col gap-1.5">
          {presets.map((preset, index) => (
            <li key={preset.label}>
              <Button
                variant="outline"
                className="w-full justify-between"
                onClick={() => choose(preset.until)}
              >
                <span>
                  <kbd className="text-muted-foreground mr-2">{index + 1}</kbd>
                  {preset.label}
                </span>
                <span className="text-muted-foreground">{wakeText(preset.until, now)}</span>
              </Button>
            </li>
          ))}
        </ul>
        <div className="border-t pt-3">
          <PickDay onChoose={choose} />
        </div>
        <p className="text-muted-foreground text-xs">
          Presets come back at {formatWakeTime(wakeTime)} (Settings). A new run of its agent brings
          it back sooner.
        </p>
      </DialogContent>
    </Dialog>
  )
}

/** `Snooze`: opens the picker for a finished session. */
export function SnoozeButton({
  sessionID,
  size = 'default',
  className
}: {
  readonly sessionID: string
  readonly size?: 'default' | 'sm'
  readonly className?: string
}) {
  const { pick } = useSnoozePicker()
  const keymap = useKeymap()

  return (
    <Button
      variant="outline"
      size={size}
      className={className}
      title={`Snooze (${shortcutLabel(keymap, 'snooze')})`}
      onClick={() => pick(sessionID)}
    >
      Snooze
    </Button>
  )
}

/** Opens the picker again for a snoozed session (its Undo returns to the snooze it replaces). */
export function ResnoozeButton({
  sessionID,
  className
}: {
  readonly sessionID: string
  readonly className?: string
}) {
  const { pick } = useSnoozePicker()

  return (
    <Button
      variant="ghost"
      size="sm"
      className={cn('relative z-10', className)}
      onClick={() => pick(sessionID)}
    >
      Snooze
    </Button>
  )
}

/** Brings a snoozed session back now. */
export function UnsnoozeButton({
  sessionID,
  className
}: {
  readonly sessionID: string
  readonly className?: string
}) {
  const { unsnooze } = useHandled()

  return (
    <Button
      variant="ghost"
      size="sm"
      className={cn('relative z-10', className)}
      onClick={() => unsnooze(sessionID)}
    >
      Wake
    </Button>
  )
}
