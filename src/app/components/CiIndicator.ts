import { CiSummary } from '#domain/Ci'
import { boxLine, ciReading, readingLabel } from '#domain/CiView'
import { clockText } from '#domain/HostView'
import { Schema } from 'effect'
import { UiSchema } from 'effect/ui'
import { Html } from 'effect/ui/html'
import { Popover } from 'effect/ui/kit'
import { cn } from '../kit/ClassNames.ts'
import { Sheet } from '../kit/Sheet.ts'
import { CiPanel, CiReadingView } from './CiPanel.ts'
import { tooltipPopupClass, tooltipPositionerClass, tooltipTriggerClass } from './UsageLine.ts'

// The box's CI in the desktop header, left of the usage line (the prototype's variant D3), and
// the phone's sheet (its reading is a column of the phone's meters, `UsageMeters`).

const CiIndicatorMessage = UiSchema.TaggedEnum({
  RequestedOpenPanel: {},
  RequestedClosePanel: {}
})

/**
 * The reading (`CI ▶ 2 ◷ 3`, a red `✕` while the latest finished run failed, `CI` dimmed when
 * nothing runs or waits), a button opening the popover (`CiPanel`, a non-modal dialog named `CI on
 * box`): a press (a click, Enter, Space, a tap) opens it with the focus inside, so its links are
 * reachable and a screen reader reads it; the mouse resting on the reading opens it too, and the
 * pointer can move into it. Escape, a press outside or the focus leaving closes it. At most 70%
 * of the window tall, scrolling. Whether it shows is its own.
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
          popover
            .trigger({ element: h.button, openOnHover: true, delay: 100, closeDelay: 150 })
            .attr('aria-label', readingLabel(reading))
            .class(cn(tooltipTriggerClass, 'shrink-0 rounded-md'))
            .children(CiReadingView(h, reading)),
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
                      'max-h-[min(70vh,var(--available-height))] w-[27rem] overflow-y-auto whitespace-normal'
                    )
                  )
                  // Drawn only while open: a closed popover costs nothing.
                  .children(
                    model.open &&
                      h.div
                        .class('flex items-baseline justify-between gap-4 px-3 pt-2.5 pb-2')
                        .children(
                          popover
                            .title(h.h2)
                            .class('text-[13px] leading-none font-semibold')
                            .children('CI on box'),
                          h.span
                            .class('text-muted-foreground truncate text-[11px] leading-none')
                            .children(`${clockText(ci.at)} · ${boxLine(ci)}`)
                        ),
                    model.open && CiPanel(h, ci)
                  )
              )
          )
        )
    })
  }
})

/** The phone's sheet: `CI on box`, the box line beside it, then the popover's body. */
export const CiSheet = <M>(
  h: Html.H<M>,
  options: { readonly open: boolean; readonly ci: CiSummary; readonly closed: M }
) =>
  Sheet(h, {
    key: 'ci-sheet',
    open: options.open,
    title: 'CI on box',
    label: 'CI on box',
    description: boxLine(options.ci),
    headerClassName: 'justify-start gap-2',
    onRequestedClose: options.closed,
    children: [options.open && CiPanel(h, options.ci, { className: 'text-xs' })]
  })
