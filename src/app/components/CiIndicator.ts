import { CiSummary } from '#domain/Ci'
import { boxLine, ciReading, readingLabel } from '#domain/CiView'
import { Schema } from 'effect'
import { UiSchema } from 'effect/ui'
import { Html } from 'effect/ui/html'
import { Tooltip } from 'effect/ui/kit'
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
 * nothing runs or waits); hovering or focusing it opens the popover (`CiPanel`): at most 70% of
 * the window tall, scrolling; the pointer can move into it to follow a run's link. The popover
 * showing is its own.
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

    return h.span.class('contents').children(
      Tooltip(h, {
        props: { open: model.open, delay: 100, side: 'bottom', align: 'end', sideOffset: 6 },
        onEmit: {
          RequestedOpen: () => CiIndicatorMessage.RequestedOpenPanel(),
          RequestedClose: () => CiIndicatorMessage.RequestedClosePanel()
        },
        view: tooltip =>
          h.span.class('contents').children(
            tooltip
              .trigger(h.button.attr('type', 'button'))
              .attr('aria-label', readingLabel(reading))
              .class(cn(tooltipTriggerClass, 'shrink-0 rounded-md'))
              .children(CiReadingView(h, reading)),
            tooltip
              .positioner(h.div)
              .class(tooltipPositionerClass)
              .children(
                tooltip
                  .popup(h.div)
                  .attr('data-slot', 'tooltip-content')
                  .class(
                    cn(
                      tooltipPopupClass,
                      'max-h-[min(70vh,var(--available-height))] w-[27rem] overflow-y-auto'
                    )
                  )
                  // Drawn only while open, as Base UI's popup: a closed popover costs nothing.
                  .children(model.open && CiPanel(h, ci))
              )
          )
      })
    )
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
    children: [options.open && CiPanel(h, options.ci, { bare: true, className: 'text-xs' })]
  })
