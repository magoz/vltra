import { dayAt, defaultWakeTime, snoozePresets, startOfDay, wakeText } from '#domain/SnoozeTime'
import { describe, it } from '@effect/vitest'
import { DateTime, Effect } from 'effect'
import { HtmlLocator, HtmlScene } from 'effect/ui/html/testing'
import { Calendar, CalendarEvents } from 'effect/ui/kit'
import { Locator } from 'effect/ui/testing'
import { now } from '../testing/Fixtures.ts'
import { SnoozeDialog, SnoozeDialogEvents } from './SnoozeDialog.ts'

// The snooze picker (the Next app's `snooze-dialog.test.tsx`): the presets at the wake time, a day
// of the calendar at a typed time.

const props = { title: 'Port the header', now, wakeTime: defaultWakeTime }

const [tomorrow, monday] = snoozePresets(now, defaultWakeTime)

const dialog = HtmlLocator.role('dialog', { name: 'Snooze until' })

const time = HtmlLocator.role('textbox', { name: 'Time' })

const submit = Locator.attr('type', 'submit')

/** The calendar's pick of a local day (its midnight UTC, as the kit gives it). */
const picked = (day: Date) =>
  CalendarEvents.Picked({
    date: DateTime.makeUnsafe(Date.UTC(day.getFullYear(), day.getMonth(), day.getDate()))
  })

/** The calendar's button for a day of December 2026. */
const december = (day: number) =>
  Locator.text(String(day), { exact: true }).pipe(
    Locator.and(Locator.tag('button')),
    Locator.and(Locator.not(Locator.attr('data-outside-month', 'true')))
  )

describe('SnoozeDialog', () => {
  it.effect('offers the presets at the wake time, by click or by their keys', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(SnoozeDialog, props)

      s.expect(dialog)
        .toExist()
        .expect(Locator.text('Port the header', { exact: true }))
        .toExist()
        .expect(
          HtmlLocator.role('button', { name: `1Tomorrow${wakeText(tomorrow?.until ?? 0, now)}` })
        )
        .toExist()
        .click(HtmlLocator.role('button', { name: /^1Tomorrow/ }))
        .emitted(SnoozeDialogEvents.Chose({ until: tomorrow?.until ?? 0 }))
        .keydown(dialog, '2')
        .emitted(SnoozeDialogEvents.Chose({ until: monday?.until ?? 0 }))
        .keydown(dialog, '7')
        .expectIgnored()
        .expect(Locator.text('Presets come back at 09:00 (Settings)', { exact: false }))
        .toExist()
    })
  )

  it.effect('picks a day of the calendar at a typed time', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(SnoozeDialog, props)
      const day = new Date(startOfDay(now))

      day.setDate(day.getDate() + 3)

      const at = dayAt(day, { hours: 14, minutes: 30 })

      // Until a day is clicked, the next day the time comes: tomorrow at 09:00.
      s.expect(submit)
        .toHaveText(`Snooze until ${wakeText(tomorrow?.until ?? 0, now)}`)
        .childEmit(Calendar, picked(day))
        .type(time, '14:30')
        .expect(submit)
        .toHaveText(`Snooze until ${wakeText(at, now)}`)
        .submit(HtmlLocator.role('form', { name: 'Pick a day and time' }))
        .emitted(SnoozeDialogEvents.Chose({ until: at }))
    })
  )

  it.effect('marks a time it cannot read, and a time already past cannot be picked', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(SnoozeDialog, props)

      s.type(time, '25:99')
        .expect(time)
        .toHaveAttribute('aria-invalid', 'true')
        .childEmit(Calendar, picked(new Date(now)))
        .type(time, '00:01')
        .expect(submit)
        .toHaveText('Pick a later time')
        .expect(submit)
        .toBeDisabled()
        // Days before today are not offered.
        .expect(december(new Date(now).getDate() - 1))
        .toHaveAttribute('aria-disabled', 'true')
    })
  )
})
