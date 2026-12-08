import { CiSummary } from '#domain/Ci'
import { ciReading, readingLabel } from '#domain/CiView'
import type { CiReading } from '#domain/CiView'
import { Schema } from 'effect'
import { UiSchema } from 'effect/ui'
import { Html } from 'effect/ui/html'
import { Popover } from 'effect/ui/kit'
import { cn } from '../kit/ClassNames.ts'
import { Sheet } from '../kit/Sheet.ts'
import { CiFacts, CiPanel } from './CiPanel.ts'
import { tooltipPopupClass, tooltipPositionerClass, tooltipTriggerClass } from './UsageLine.ts'

// The box's CI in the desktop header, between the usage line and the host's load, in their look
// (the host load's: a muted label, the figures in ink, ` · ` between, red for what is wrong), and
// the phone's sheet (its reading is a column of the phone's meters, `UsageMeters`).

const CiIndicatorMessage = UiSchema.TaggedEnum({
  RequestedOpenPanel: {},
  RequestedClosePanel: {}
})

/**
 * The reading as the header's other readings write theirs: `CI 2 · 11` (runs admitted · waiting,
 * in ink), `CI` in red while the latest finished run failed (as `CPU` turns red), `CI idle`, all
 * muted, when nothing runs or waits.
 */
const ReadingText = <M>(h: Html.H<M>, reading: CiReading) => {
  const label = h.span.class(cn(reading.failed && 'text-destructive')).children('CI')

  return reading.quiet
    ? [label, ' idle']
    : [
        label,
        ' ',
        h.span.class('text-foreground').children(String(reading.running)),
        ' · ',
        h.span.class('text-foreground').children(String(reading.waiting))
      ]
}

/**
 * The box's CI in the header, as the host's load is drawn: a press (a click, Enter, Space, a tap)
 * opens the popover (`CiPanel`, a non-modal dialog named `CI`) with the focus inside, so its links
 * are reachable and a screen reader reads it; the mouse resting on the reading opens it too and
 * may move into it. Escape, a press outside or the focus leaving closes it. At most 70% of the
 * window tall, scrolling. Whether it shows is its own.
 */
export const CiIndicator = Html.component({
  name: 'CiIndicator',
  props: Schema.Struct({ ci: CiSummary }),
  model: Schema.Struct({ open: Schema.Boolean }),
  message: CiIndicatorMessage,
  restore: false
}).make({
  init: () => ({ open: false }),
  update: {
    RequestedOpenPanel: $ => $.evolve({ open: true }),
    RequestedClosePanel: $ => $.evolve({ open: false })
  },
  view: (h, model) => {
    const { ci } = h.props
    const reading = ciReading(ci)

    return Popover(h, {
      props: { open: model.open, side: 'bottom', align: 'end', sideOffset: 6 },
      onEmit: {
        RequestedOpen: () => CiIndicatorMessage.RequestedOpenPanel(),
        RequestedClose: () => CiIndicatorMessage.RequestedClosePanel(),
        Settled: () => undefined
      },
      view: popover =>
        h.span.class('contents').children(
          h.p
            .attr('aria-label', 'CI')
            .class('text-muted-foreground shrink-0 text-xs')
            .children(
              popover
                .trigger({ element: h.button, openOnHover: true, delay: 100, closeDelay: 150 })
                .attr('aria-label', readingLabel(reading))
                .class(tooltipTriggerClass)
                .children(ReadingText(h, reading))
            ),
          popover.portal(h.div)?.children(
            popover
              .positioner(h.div)
              .class(tooltipPositionerClass)
              .children(
                popover
                  .popup(h.div)
                  .attr('data-slot', 'ci-popover')
                  .class(
                    cn(
                      tooltipPopupClass,
                      'flex max-h-[min(70vh,var(--available-height))] w-[29rem] flex-col overflow-y-auto px-4 pt-3 pb-3 leading-[1.4] whitespace-normal'
                    )
                  )
                  // Drawn only while open: a closed popover costs nothing.
                  .children(
                    model.open &&
                      h.div
                        .class(
                          'border-hairline flex shrink-0 items-baseline justify-between gap-4 border-b pb-2 leading-none'
                        )
                        .children(
                          popover.title(h.h2).class('text-[13px] font-semibold').children('CI'),
                          h.span
                            .class('text-muted-foreground truncate text-[11px]')
                            .children(CiFacts(ci))
                        ),
                    model.open && CiPanel(h, ci)
                  )
              )
          )
        )
    })
  }
})

/** The phone's sheet: `CI` and its facts, then the popover's body (as the host's sheet). */
export const CiSheet = <M>(
  h: Html.H<M>,
  options: { readonly open: boolean; readonly ci: CiSummary; readonly closed: M }
) =>
  Sheet(h, {
    key: 'ci-sheet',
    open: options.open,
    title: 'CI',
    label: 'CI',
    description: CiFacts(options.ci),
    headerClassName: 'justify-start gap-2',
    onRequestedClose: options.closed,
    children: [
      options.open && CiPanel(h, options.ci, { className: 'px-4 pt-0 pb-3 text-xs leading-[1.4]' })
    ]
  })
