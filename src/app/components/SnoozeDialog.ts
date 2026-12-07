import {
  dayAt,
  formatWakeTime,
  nextDayFor,
  parseWakeTime,
  snoozePresets,
  startOfDay,
  wakeText
} from '#domain/SnoozeTime'
import type { WakeTime } from '#domain/SnoozeTime'
import { DateTime, Schema } from 'effect'
import { UiSchema } from 'effect/ui'
import { Html } from 'effect/ui/html'
import { Calendar, Dialog } from 'effect/ui/kit'
import { buttonClass } from '../kit/Button.ts'
import { Icon } from '../kit/Icon.ts'

export const WakeTimeSchema = Schema.Struct({ hours: Schema.Number, minutes: Schema.Number })

/** A local calendar day as `YYYY-MM-DD`. */
const DaySchema = Schema.String

export const SnoozeDialogEvents = UiSchema.TaggedEnum({
  Chose: { until: Schema.Number },
  RequestedClose: {}
})

const SnoozeDialogMessage = UiSchema.TaggedEnum({
  ClickedPreset: { until: Schema.Number },
  PressedPresetKey: { index: Schema.Number },
  PickedCalendarDay: { day: DaySchema },
  RequestedMonthCalendar: { month: DaySchema },
  UpdatedTime: { text: Schema.String },
  BlurredTime: {},
  SubmittedPickDay: {},
  RequestedCloseDialog: {}
})

/** A local Date's day as the kit's calendar day (midnight UTC of the same date). */
const calendarDay = (date: Date) =>
  DateTime.makeUnsafe(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()))

/** A kit calendar day as `YYYY-MM-DD`. */
const dayKey = (day: DateTime.Utc) => DateTime.formatIsoDate(day)

const localDay = (key: string): Date => {
  const [year, month, day] = key.split('-').map(Number)

  return new Date(year ?? 1970, (month ?? 1) - 1, day ?? 1)
}

// The Next app's dialog (`components/ui/dialog.tsx`) as the snooze picker places it.
const popupClass =
  'bg-popover text-popover-foreground fixed z-50 flex flex-col border font-mono text-sm duration-100 outline-none top-[8vh] left-1/2 w-[20rem] -translate-x-1/2 gap-3 p-4 transition-opacity data-starting-style:opacity-0 data-ending-style:opacity-0'

const backdropClass =
  'fixed inset-0 isolate z-50 bg-black/40 duration-100 transition-opacity data-starting-style:opacity-0 data-ending-style:opacity-0'

// The Next app's calendar (`components/ui/calendar.tsx`, react-day-picker): mono type, 32px square
// cells, the picked day in ink, today outlined, no radii. Weeks start on Monday.
const navClass = buttonClass({
  variant: 'ghost',
  size: 'icon-sm',
  // `size-8` stays under `md:size-6`, as React's `size-(--cell-size)` did: 24px buttons.
  className: 'size-8 p-0 aria-disabled:opacity-40 data-disabled:opacity-40'
})

const dayClass = [
  'hover:bg-accent focus-visible:ring-ring/50 size-full border border-transparent tabular-nums outline-none focus-visible:ring-[3px] disabled:pointer-events-none',
  'data-selected:bg-foreground data-selected:text-background data-today:border-foreground',
  'data-outside-month:text-muted-foreground data-disabled:text-muted-foreground data-disabled:opacity-40',
  'data-unavailable:pointer-events-none data-unavailable:text-muted-foreground data-unavailable:opacity-40'
].join(' ')

const inputClass =
  'border-input placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-ring/50 aria-invalid:border-destructive h-10 min-w-0 rounded-md border bg-transparent px-3 text-base transition-colors outline-none focus-visible:ring-[3px] disabled:pointer-events-none disabled:opacity-50 md:h-8 md:text-sm w-20 text-center tabular-nums'

/**
 * Snooze until (DESIGN.md "Snooze"): tomorrow, next Monday or a week from today (`1`–`3`) at the
 * wake time set in Settings, or a time of my own (the wake time unless changed) on a day of the
 * calendar: the next day that time comes (today while it is ahead) until another is clicked. The
 * Next app's `SnoozeDialog`; `Chose` gives the instant, the caller snoozes.
 */
export const SnoozeDialog = Html.component({
  name: 'SnoozeDialog',
  props: Schema.Struct({
    title: Schema.String,
    now: Schema.Number,
    wakeTime: WakeTimeSchema
  }),
  model: Schema.Struct({
    day: Schema.NullOr(DaySchema),
    month: Schema.NullOr(DaySchema),
    time: Schema.NullOr(WakeTimeSchema),
    draft: Schema.NullOr(Schema.String)
  }),
  message: SnoozeDialogMessage,
  events: SnoozeDialogEvents,
  restore: false
}).make({
  init: () => ({ day: null, month: null, time: null, draft: null }),
  update: {
    ClickedPreset: ($, { until }) => $.emit(SnoozeDialogEvents.Chose({ until })),
    PressedPresetKey: ($, { index }) => {
      const preset = snoozePresets($.props.now, $.props.wakeTime)[index]

      return preset === undefined
        ? $.model
        : $.emit(SnoozeDialogEvents.Chose({ until: preset.until }))
    },
    PickedCalendarDay: ($, { day }) => $.evolve({ day }),
    RequestedMonthCalendar: ($, { month }) => $.evolve({ month }),
    UpdatedTime: ($, { text }) => {
      const time = parseWakeTime(text)

      return $.evolve({ draft: text, time: previous => time ?? previous })
    },
    BlurredTime: $ => $.evolve({ draft: null }),
    SubmittedPickDay: $ => {
      const picked = pickedAt($.model, $.props.now, $.props.wakeTime)

      return picked > $.props.now ? $.emit(SnoozeDialogEvents.Chose({ until: picked })) : $.model
    },
    RequestedCloseDialog: $ => $.emit(SnoozeDialogEvents.RequestedClose())
  },
  view: (h, model) => {
    const { now, wakeTime, title } = h.props
    const presets = snoozePresets(now, wakeTime)
    const at: WakeTime = model.time ?? wakeTime
    const shownDay = model.day === null ? nextDayFor(now, at) : localDay(model.day)
    const picked = dayAt(shownDay, at)
    const ready = picked > now
    const today = calendarDay(startOfDay(now))
    const invalid = model.draft !== null && parseWakeTime(model.draft) === undefined

    return Dialog(h, {
      props: { open: true },
      onEmit: {
        RequestedOpen: () => undefined,
        RequestedClose: () => SnoozeDialogMessage.RequestedCloseDialog(),
        Settled: () => undefined
      },
      view: dialog =>
        h.div.class('contents').children(
          dialog.portal(h.div)?.children(
            dialog.backdrop(h.div)?.class(backdropClass),
            dialog
              .popup(h.div)
              .class(popupClass)
              .on(
                'keydown',
                ({ key, editable }) => {
                  const index = Number(key) - 1

                  return editable || !(index >= 0 && index < presets.length)
                    ? undefined
                    : SnoozeDialogMessage.PressedPresetKey({ index })
                },
                { preventDefault: true }
              )
              .children(
                dialog.title(h.h2).class('text-sm font-semibold').children('Snooze until'),
                dialog
                  .description(h.p)
                  .class('text-muted-foreground text-xs truncate')
                  .children(title),
                h.ul
                  .attr('aria-label', 'When')
                  .class('flex flex-col gap-1.5')
                  .children(
                    presets.map((preset, index) =>
                      h.li.key(preset.label).children(
                        h.button
                          .attr('type', 'button')
                          .class(
                            buttonClass({ variant: 'outline', className: 'w-full justify-between' })
                          )
                          .on('click', SnoozeDialogMessage.ClickedPreset({ until: preset.until }))
                          .children(
                            h.span.children(
                              h.kbd.class('text-muted-foreground mr-2').children(String(index + 1)),
                              preset.label
                            ),
                            h.span
                              .class('text-muted-foreground')
                              .children(wakeText(preset.until, now))
                          )
                      )
                    )
                  ),
                h.div.class('border-t pt-3').children(
                  h.form
                    .attr('aria-label', 'Pick a day and time')
                    .class('flex flex-col items-center gap-3')
                    .on('submit', SnoozeDialogMessage.SubmittedPickDay())
                    .children(
                      Calendar(h, {
                        props: {
                          value: calendarDay(shownDay),
                          month:
                            model.month === null
                              ? calendarDay(startOfDay(now))
                              : DateTime.makeUnsafe(`${model.month}T00:00:00Z`),
                          today,
                          firstDayOfWeek: 1,
                          locale: 'en-US'
                        },
                        onEmit: {
                          Picked: ({ date }) =>
                            SnoozeDialogMessage.PickedCalendarDay({ day: dayKey(date) }),
                          RequestedMonth: ({ month }) =>
                            SnoozeDialogMessage.RequestedMonthCalendar({ month: dayKey(month) })
                        },
                        view: calendar => {
                          const [month] = calendar.months

                          return calendar
                            .root(h.div)
                            .class('w-fit font-mono text-xs')
                            .children(
                              h.div.class('relative flex flex-col').children(
                                h.div
                                  .class(
                                    'absolute inset-x-0 top-0 flex items-center justify-between'
                                  )
                                  .children(
                                    calendar
                                      .previous(h.button)
                                      .class(navClass)
                                      .children(Icon(h, 'chevronLeft', 'size-3.5')),
                                    calendar
                                      .next(h.button)
                                      .class(navClass)
                                      .children(Icon(h, 'chevronRight', 'size-3.5'))
                                  ),
                                h.div.class('flex w-full flex-col gap-2').children(
                                  h.div
                                    .class('flex h-8 items-center justify-center')
                                    .children(
                                      month
                                        .heading(h.span)
                                        .class('font-semibold select-none')
                                        .children(month.title)
                                    ),
                                  month
                                    .grid(h.table)
                                    .class('border-collapse')
                                    .children(
                                      h.thead.children(
                                        h.tr
                                          .class('flex')
                                          .children(
                                            calendar.weekdays.map((day, index) =>
                                              calendar
                                                .weekday({ element: h.th, index })
                                                .key(day.long)
                                                .class(
                                                  'text-muted-foreground w-8 font-normal select-none'
                                                )
                                                .children(day.long.slice(0, 2))
                                            )
                                          )
                                      ),
                                      h.tbody.children(
                                        month.weeks.map(week =>
                                          h.tr
                                            .key(dayKey(week[0] ?? today))
                                            .class('mt-0.5 flex')
                                            .children(
                                              week.map(date =>
                                                month
                                                  .cell({ element: h.td, date })
                                                  .class('size-8 p-0 text-center select-none')
                                                  .children(
                                                    month
                                                      // Past days: not pickable, as React's
                                                      // `disabled: { before: today }` (earlier
                                                      // months stay reachable).
                                                      .day({
                                                        element: h.button,
                                                        date,
                                                        unavailable: DateTime.isLessThan(
                                                          date,
                                                          today
                                                        )
                                                      })
                                                      .class(dayClass)
                                                      .children(
                                                        String(DateTime.getPartUtc(date, 'day'))
                                                      )
                                                  )
                                              )
                                            )
                                        )
                                      )
                                    )
                                )
                              )
                            )
                        }
                      }),
                      h.div.class('flex w-full items-center gap-2').children(
                        h.input
                          .attrs({
                            'aria-label': 'Time',
                            'aria-invalid': invalid ? 'true' : undefined,
                            inputmode: 'numeric',
                            autocomplete: 'off',
                            placeholder: 'HH:MM',
                            maxlength: '5'
                          })
                          .value(model.draft ?? formatWakeTime(at))
                          .class(inputClass)
                          .on('input', ({ value }) =>
                            SnoozeDialogMessage.UpdatedTime({ text: value })
                          )
                          .on('blur', SnoozeDialogMessage.BlurredTime()),
                        h.button
                          .attr('type', 'submit')
                          .disabled(!ready)
                          .class(buttonClass({ variant: 'solid', className: 'flex-1' }))
                          .children(
                            ready ? `Snooze until ${wakeText(picked, now)}` : 'Pick a later time'
                          )
                      )
                    )
                ),
                h.p
                  .class('text-muted-foreground text-xs')
                  .children(
                    `Presets come back at ${formatWakeTime(wakeTime)} (Settings). A new run of its agent brings it back sooner.`
                  )
              )
          )
        )
    })
  }
})

/** The instant the picked day and time name (the next day that time comes until one is clicked). */
const pickedAt = (
  model: { readonly day: string | null; readonly time: WakeTime | null },
  now: number,
  wakeTime: WakeTime
) => {
  const at = model.time ?? wakeTime
  const day = model.day === null ? nextDayFor(now, at) : localDay(model.day)

  return dayAt(day, at)
}
