import { compactNumber, dayText, monthText, twoDigits, wholeNumber } from '#domain/StatsFormat'
import { hourGrid, inkLevel, weekdays, yearWeeks } from '#domain/StatsView'
import { Schema } from 'effect'
import { UiSchema } from 'effect/ui'
import { Html } from 'effect/ui/html'
import { cn } from '../kit/ClassNames.ts'
import { heatTipLeft } from './ChartGeometry.ts'
import type { HeatmapBodies } from './StatsSkeleton.ts'

// The Stats tab's heatmaps (the Next app's `stats-heatmaps.tsx`): weekday × hour and the year
// calendar, in CSS grids, each cell's count in a tip above it on hover (the Next app's `HeatTips`),
// kept inside the heatmap's edges. Without tips they are the skeleton's empty heatmaps.

/** The heatmaps' five inks (level 1–5), even steps of lightness; level 0 is a hairline square. */
const heatInks = [
  '',
  'var(--chart-5)',
  'var(--chart-4)',
  'var(--chart-3)',
  'var(--chart-2)',
  'var(--chart-1)'
]

const heatInk = (value: number, largest: number) => heatInks[inkLevel(value, largest)] ?? ''

/** Half a tip's usual width: how far from the heatmap's edges its centre stays. */
const tipHalfWidth = 130

const tipClass =
  'border-border bg-popover text-popover-foreground pointer-events-none absolute bottom-[calc(100%+6px)] z-10 -translate-x-1/2 border px-2.5 py-1.5 font-mono text-xs whitespace-nowrap tabular-nums'

const hourText = (weekday: number, hour: number) =>
  `${weekdays[weekday] ?? ''} ${twoDigits(hour)}:00`

const HourHeatmapMessage = UiSchema.TaggedEnum({
  EnteredCell: { weekday: Schema.Number, hour: Schema.Number },
  LeftHeatmap: {}
})

/**
 * Counts by weekday (rows, Monday first) and hour of the day (columns): ink as dark as the busiest
 * hour, empty hours a hairline square; each square's count on hover (none for the skeleton's).
 */
export const HourHeatmap = Html.component({
  name: 'StatsHourHeatmap',
  props: Schema.Struct({
    /** 7 rows (Monday first) of 24 hours. */
    cells: Schema.Array(Schema.Array(Schema.Number)),
    /** What is counted, plural (`prompts`). */
    noun: Schema.String,
    tips: Schema.Boolean
  }),
  model: Schema.Struct({
    tip: Schema.NullOr(Schema.Struct({ weekday: Schema.Number, hour: Schema.Number }))
  }),
  message: HourHeatmapMessage
}).make({
  init: () => ({ tip: null }),
  update: {
    EnteredCell: ($, { weekday, hour }) => $.evolve({ tip: { weekday, hour } }),
    LeftHeatmap: $ => $.evolve({ tip: null })
  },
  view: (h, model) => {
    const { cells, noun, tips } = h.props
    const largest = Math.max(0, ...cells.flat())

    return h.div
      .attr('data-heatmap', 'hours')
      .class('relative')
      .on('pointerleave', HourHeatmapMessage.LeftHeatmap())
      .children(
        h.div
          .attrs({ role: 'table', 'aria-label': `${noun} by weekday and hour` })
          .class('grid grid-cols-[2.5rem_repeat(24,minmax(0,1fr))] gap-0.5 text-[11px]')
          .children(
            h.div
              .key('hours')
              .attr('role', 'row')
              .class('contents')
              .children(
                h.span.key('corner').attr('role', 'columnheader'),
                Array.from({ length: 24 }, (_, hour) =>
                  h.span
                    .key(String(hour))
                    .attr('role', 'columnheader')
                    .class('text-muted-foreground text-center tabular-nums')
                    .children(hour % 3 === 0 ? twoDigits(hour) : '')
                )
              ),
            cells.map((row, weekday) =>
              h.div
                .key(weekdays[weekday] ?? String(weekday))
                .attr('role', 'row')
                .class('contents')
                .children(
                  h.span
                    .key('day')
                    .attr('role', 'rowheader')
                    .class('text-muted-foreground self-center')
                    .children(weekdays[weekday] ?? ''),
                  row.map((value, hour) => {
                    const ink = heatInk(value, largest)
                    const tipped = model.tip?.weekday === weekday && model.tip.hour === hour

                    const text = `${hourText(weekday, hour)}–${twoDigits((hour + 1) % 24)}:00 · ${compactNumber(value)} ${noun}`

                    const cell = h.span
                      .key(String(hour))
                      .attrs({
                        role: 'cell',
                        'data-tip': text,
                        'aria-label': `${hourText(weekday, hour)}: ${value}`
                      })
                      .class(cn('h-5', value === 0 && 'bg-hairline/50', tipped && 'relative'))
                      .style({ background: ink === '' ? undefined : ink })

                    return (
                      tips
                        ? cell.on('pointerenter', HourHeatmapMessage.EnteredCell({ weekday, hour }))
                        : cell
                    ).children(
                      tipped &&
                        h.div
                          .attr('role', 'tooltip')
                          .class(tipClass)
                          .style({
                            left: heatTipLeft({
                              lead: '2.5rem + 2px',
                              gap: 2,
                              index: hour,
                              count: 24,
                              half: tipHalfWidth
                            })
                          })
                          .children(text)
                    )
                  })
                )
            )
          )
      )
  }
})

/** Weeks the calendar keeps in a narrow card (under 36rem). */
export const narrowWeeks = 26

const DayCount = Schema.Struct({ date: Schema.String, count: Schema.Number })

const CalendarMessage = UiSchema.TaggedEnum({
  EnteredDay: { date: Schema.String },
  LeftHeatmap: {}
})

/** The weekday labels' column and the gap after it: what comes before the first week. */
const calendarLead = '28px + 4px'

/**
 * A year of days like GitHub's contributions: a column per week (Monday on top) sharing the full
 * width, square days, darker for busier days in five even steps, month names over the weeks they
 * start; each day's count on hover. In a narrow card (under 36rem), the last 26 weeks.
 */
export const CalendarHeatmap = Html.component({
  name: 'StatsCalendarHeatmap',
  props: Schema.Struct({
    weeks: Schema.Array(Schema.Array(DayCount)),
    noun: Schema.String,
    tips: Schema.Boolean
  }),
  model: Schema.Struct({ tip: Schema.NullOr(Schema.String) }),
  message: CalendarMessage
}).make({
  init: () => ({ tip: null }),
  update: {
    EnteredDay: ($, { date }) => $.evolve({ tip: date }),
    LeftHeatmap: $ => $.evolve({ tip: null })
  },
  view: (h, model) => {
    const { weeks, noun, tips } = h.props
    const largest = Math.max(0, ...weeks.flat().map(day => day.count))
    const narrowFirst = weeks.length - narrowWeeks

    return h.div
      .attr('data-heatmap', 'calendar')
      .class('relative')
      .on('pointerleave', CalendarMessage.LeftHeatmap())
      .children(
        h.div.class('@container/calendar flex min-w-0 gap-1 text-[11px]').children(
          // Stretches to the weeks' height, so its seven rows line up with their squares.
          h.div
            .key('weekdays')
            .class(
              'text-muted-foreground grid w-7 shrink-0 grid-rows-[1rem_repeat(7,minmax(0,1fr))] gap-[2px]'
            )
            .children(
              h.span.key('corner'),
              weekdays.map((day, index) =>
                // Out of the flow, so the labels never make the rows taller than the squares.
                h.span
                  .key(day)
                  .class('relative')
                  .children(
                    index % 2 === 0 &&
                      h.span
                        .class('absolute inset-y-0 left-0 flex items-center text-[10px]')
                        .children(day)
                  )
              )
            ),
          h.div
            .key('weeks')
            .attrs({ role: 'table', 'aria-label': `${noun} per day, last year` })
            .class('grid min-w-0 flex-1 auto-cols-[minmax(0,1fr)] grid-flow-col gap-[2px]')
            .children(
              weeks.map((week, index) => {
                const first = week[0]?.date ?? ''
                const previous = weeks[index - 1]?.[0]?.date ?? ''
                // In a narrow card, the last half year only, so the squares stay big enough to see.
                const older = index < narrowFirst
                const newMonth = index === 0 || first.slice(0, 7) !== previous.slice(0, 7)
                // The half year's first week names its month too, but only while it starts the row.
                const narrowStart = !newMonth && index === narrowFirst

                return h.div
                  .key(first)
                  .attr('role', 'row')
                  .class(cn('grid content-start gap-[2px]', older && '@max-xl/calendar:hidden'))
                  .children(
                    // The month name overflows into the next weeks without widening its own.
                    h.span
                      .key('month')
                      .attr('role', 'columnheader')
                      .class('text-muted-foreground relative h-4')
                      .children(
                        (newMonth || narrowStart) &&
                          h.span
                            .class(
                              cn(
                                'absolute left-0 whitespace-nowrap',
                                narrowStart && '@xl/calendar:hidden'
                              )
                            )
                            .children(monthText(first))
                      ),
                    week.map(day => {
                      const ink = heatInk(day.count, largest)
                      const tipped = model.tip === day.date
                      const text = `${dayText(day.date)} · ${wholeNumber(day.count)} ${noun}`

                      const cell = h.span
                        .key(day.date)
                        .attrs({
                          role: 'cell',
                          'data-tip': text,
                          'aria-label': `${day.date}: ${day.count}`
                        })
                        .class(
                          cn(
                            'aspect-square',
                            day.count === 0 && 'bg-hairline/50',
                            tipped && 'relative'
                          )
                        )
                        .style({ background: ink === '' ? undefined : ink })

                      return (
                        tips
                          ? cell.on('pointerenter', CalendarMessage.EnteredDay({ date: day.date }))
                          : cell
                      ).children(
                        tipped &&
                          h.div
                            .attr('role', 'tooltip')
                            .class(
                              cn(tipClass, 'left-(--tip-wide) @max-xl/calendar:left-(--tip-narrow)')
                            )
                            .style({
                              '--tip-wide': heatTipLeft({
                                lead: calendarLead,
                                gap: 2,
                                index,
                                count: weeks.length,
                                half: tipHalfWidth
                              }),
                              '--tip-narrow': heatTipLeft({
                                lead: calendarLead,
                                gap: 2,
                                index: index - narrowFirst,
                                count: narrowWeeks,
                                half: tipHalfWidth
                              })
                            })
                            .children(text)
                      )
                    })
                  )
              })
            )
        )
      )
  }
})

/** The year calendar with no days counted yet, pulsing, at its final size (no tips). */
export const CalendarPlaceholder = <M>(h: Html.H<M>, now: number, timeZone: string) =>
  h.div
    .attrs({ role: 'status', 'aria-label': 'Loading the year' })
    .class('pointer-events-none animate-pulse')
    .children(
      h.div.attr('aria-hidden', 'true').children(
        CalendarHeatmap(h, {
          key: 'calendar-placeholder',
          props: { weeks: yearWeeks(new Map(), now, timeZone), noun: 'done', tips: false }
        })
      )
    )

const emptyHours = hourGrid([], 'UTC').cells

/** The weekday × hour grid with nothing in it yet, pulsing, at its final size. */
export const HeatmapPlaceholder = <M>(h: Html.H<M>) =>
  h.div
    .attrs({ role: 'status', 'aria-label': 'Loading hours' })
    .class('pointer-events-none animate-pulse')
    .children(
      h.div.attr('aria-hidden', 'true').children(
        HourHeatmap(h, {
          key: 'hours-placeholder',
          props: { cells: emptyHours, noun: 'prompts', tips: false }
        })
      )
    )

/** The page's skeleton bodies for the heatmap cards: the empty heatmaps themselves. */
export const emptyHeatmaps = <M>(
  h: Html.H<M>,
  now: number,
  timeZone: string
): HeatmapBodies<M> => ({
  calendar: () => CalendarPlaceholder(h, now, timeZone),
  heatmap: () => HeatmapPlaceholder(h)
})
