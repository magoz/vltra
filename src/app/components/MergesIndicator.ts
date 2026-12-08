import { MergesStatus } from '#domain/Merges'
import { readingLabel, mergesFacts, mergesReading } from '#domain/MergesView'
import { Schema } from 'effect'
import { UiSchema } from 'effect/ui'
import { Html } from 'effect/ui/html'
import { Popover } from 'effect/ui/kit'
import { cn } from '../kit/ClassNames.ts'
import { Sheet } from '../kit/Sheet.ts'
import { MergesPanel } from './MergesPanel.ts'
import { MergesReading } from './MergesReading.ts'
import { tooltipPopupClass, tooltipPositionerClass, tooltipTriggerClass } from './UsageLine.ts'

// The box's merges in the desktop header, between the usage line and the host's load, in the host
// load's look, and the phone's sheet (its reading is a column of the phone's meters,
// `UsageMeters`).

const MergesIndicatorMessage = UiSchema.TaggedEnum({
  RequestedOpenPanel: {},
  RequestedClosePanel: {}
})

/**
 * The box's merges in the header, as the host's load is drawn: a press (a click, Enter, Space, a
 * tap) opens the popover (`MergesPanel`, a non-modal dialog named `Merges`) with the focus inside, so
 * its links are reachable and a screen reader reads it; the mouse resting on the reading opens it
 * too and may move into it. Escape, a press outside or the focus leaving closes it. At most 70% of
 * the window tall, scrolling. Whether it shows is its own.
 */
export const MergesIndicator = Html.component({
  name: 'MergesIndicator',
  props: Schema.Struct({ merges: MergesStatus, now: Schema.Number }),
  model: Schema.Struct({ open: Schema.Boolean }),
  message: MergesIndicatorMessage,
  restore: false
}).make({
  init: () => ({ open: false }),
  update: {
    RequestedOpenPanel: $ => $.evolve({ open: true }),
    RequestedClosePanel: $ => $.evolve({ open: false })
  },
  view: (h, model) => {
    const { merges, now } = h.props
    const reading = mergesReading(merges, now)

    return Popover(h, {
      props: { open: model.open, side: 'bottom', align: 'end', sideOffset: 6 },
      onEmit: {
        RequestedOpen: () => MergesIndicatorMessage.RequestedOpenPanel(),
        RequestedClose: () => MergesIndicatorMessage.RequestedClosePanel(),
        Settled: () => undefined
      },
      view: popover =>
        h.span.class('contents').children(
          h.p
            .class('text-muted-foreground shrink-0 text-xs')
            .children(
              popover
                .trigger({ element: h.button, openOnHover: true, delay: 100, closeDelay: 150 })
                .attr('aria-label', readingLabel(reading))
                .class(tooltipTriggerClass)
                .children(MergesReading(h, reading))
            ),
          popover.portal(h.div)?.children(
            popover
              .positioner(h.div)
              .class(tooltipPositionerClass)
              .children(
                popover
                  .popup(h.div)
                  .attr('data-slot', 'merges-popover')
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
                          popover.title(h.h2).class('text-[13px] font-semibold').children('Merges'),
                          h.span
                            .class('text-muted-foreground truncate text-[11px]')
                            .children(mergesFacts(merges, now))
                        ),
                    model.open && MergesPanel(h, merges, { now, className: 'pt-2' })
                  )
              )
          )
        )
    })
  }
})

/** The phone's sheet: `Merges` and its facts, then the popover's body (as the host's sheet). */
export const MergesSheet = <M>(
  h: Html.H<M>,
  options: {
    readonly open: boolean
    readonly merges: MergesStatus
    readonly now: number
    readonly closed: M
  }
) =>
  Sheet(h, {
    key: 'merges-sheet',
    open: options.open,
    title: 'Merges',
    label: 'Merges',
    description: mergesFacts(options.merges, options.now),
    headerClassName: 'justify-start gap-2',
    onRequestedClose: options.closed,
    children: [
      options.open &&
        MergesPanel(h, options.merges, {
          now: options.now,
          className: 'px-4 pt-0 pb-3 text-xs leading-[1.4]'
        })
    ]
  })
