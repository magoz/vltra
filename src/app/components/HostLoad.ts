import { cpuOverloaded, cpuPercent, memoryHeadline } from '#domain/HostView'
import { percentText } from '#domain/UsageView'
import { HostRange, HostSummary, HostUsage } from '#domain/Vltra'
import { Option, Schema } from 'effect'
import { AsyncResult } from 'effect/reactivity'
import { UiSchema } from 'effect/ui'
import { Html } from 'effect/ui/html'
import { Popover } from 'effect/ui/kit'
import { cn } from '../kit/ClassNames.ts'
import { HostFacts, HostPanel, HostUsageRead, hoverGroups } from './HostPanel.ts'
import type { HostPanelMessages } from './HostPanel.ts'
import { tooltipPopupClass, tooltipPositionerClass, tooltipTriggerClass } from './UsageLine.ts'

export const HostLoadEvents = UiSchema.TaggedEnum({
  RequestedOpen: {},
  RequestedClose: {},
  PickedRange: { range: HostRange },
  /** A session link in the panel: open it in Agents. */
  RequestedSession: { sessionID: Schema.String }
})

const HostLoadMessage = UiSchema.TaggedEnum({
  RequestedOpenTooltip: {},
  RequestedCloseTooltip: {},
  ClickedRange: { range: HostRange },
  ClickedSession: { sessionID: Schema.String },
  ScrolledMiddle: { top: Schema.Number }
})

/**
 * The panel's read of who uses the host: the answer (a failed refresh keeps the last), else
 * `Unavailable` when the read failed, `Reading` meanwhile.
 */
export const hostUsageRead = (result: AsyncResult.AsyncResult<HostUsage, unknown>): HostUsageRead =>
  Option.match(AsyncResult.value(result), {
    onSome: usage => HostUsageRead.Shown({ usage }),
    onNone: () =>
      AsyncResult.isFailure(result) ? HostUsageRead.Unavailable() : HostUsageRead.Reading()
  })

const messages: HostPanelMessages<typeof HostLoadMessage.Type> = {
  pickedRange: range => HostLoadMessage.ClickedRange({ range }),
  openedSession: sessionID => HostLoadMessage.ClickedSession({ sessionID }),
  scrolled: top => HostLoadMessage.ScrolledMiddle({ top })
}

/**
 * The host's load at the right of the desktop header, after the usage line (the Next app's
 * `HostLoad`): `CPU 41% · RAM 38%`, or `CPU 93% · swap 79%` while OpenCode or Vltra stall on
 * memory (swap in red), CPU red once the 1-minute load reaches the cores. A press (a click, Enter,
 * Space, a tap) opens the panel (`HostPanel`, five busy groups at most) as a non-modal dialog named
 * for the host, the focus inside, so its links and range picker are reachable; the mouse resting on
 * the line opens it too. At most 70% of the window tall, only its middle scrolling; the pointer can
 * move into it to scroll it or follow a link. It stays under 84rem. `open`, the range and who uses
 * the host are the shell's (it reads them only while open).
 */
export const HostLoad = Html.component({
  name: 'HostLoad',
  props: Schema.Struct({
    host: HostSummary,
    read: HostUsageRead,
    now: Schema.Number,
    range: HostRange,
    open: Schema.Boolean
  }),
  model: Schema.Struct({ scrolled: Schema.Boolean }),
  message: HostLoadMessage,
  events: HostLoadEvents,
  restore: false
}).make({
  init: () => ({ scrolled: false }),
  update: {
    RequestedOpenTooltip: $ => $.evolve({ scrolled: false }).emit(HostLoadEvents.RequestedOpen()),
    RequestedCloseTooltip: $ => $.emit(HostLoadEvents.RequestedClose()),
    ClickedRange: ($, { range }) => $.emit(HostLoadEvents.PickedRange({ range })),
    ClickedSession: ($, { sessionID }) =>
      $.emit(HostLoadEvents.RequestedSession({ sessionID })).emit(HostLoadEvents.RequestedClose()),
    ScrolledMiddle: ($, { top }) => $.evolve({ scrolled: top > 0 })
  },
  view: (h, model) => {
    const { host, read, now, range, open } = h.props
    const bad = cpuOverloaded(host)
    const memory = memoryHeadline(host)

    // The line, then the panel beside it (a popover in the top layer), not inside it.
    return h.span.class('contents').children(
      Popover(h, {
        props: { open, side: 'bottom', align: 'end', sideOffset: 6 },
        onEmit: {
          RequestedOpen: () => HostLoadMessage.RequestedOpenTooltip(),
          RequestedClose: () => HostLoadMessage.RequestedCloseTooltip(),
          Settled: () => undefined
        },
        view: popover =>
          h.span.class('contents').children(
            h.p
              .attr('aria-label', 'Host load')
              .class('text-muted-foreground shrink-0 text-xs')
              .children(
                popover
                  .trigger({ element: h.button, openOnHover: true, delay: 100, closeDelay: 150 })
                  .class(tooltipTriggerClass)
                  .children(
                    h.span
                      .class(cn(bad && 'text-destructive'))
                      .children(
                        'CPU ',
                        h.span
                          .class(cn(!bad && 'text-foreground'))
                          .children(`${percentText(cpuPercent(host))}%`)
                      ),
                    memory === undefined
                      ? null
                      : [
                          ' · ',
                          h.span
                            .class(cn(memory.bad && 'text-destructive'))
                            .children(
                              `${memory.label} `,
                              h.span
                                .class(cn(!memory.bad && 'text-foreground'))
                                .children(`${percentText(memory.percent)}%`)
                            )
                        ]
                  )
              ),
            popover.portal(h.div)?.children(
              popover
                .positioner(h.div)
                .class(tooltipPositionerClass)
                .children(
                  popover
                    .popup(h.div)
                    .attr('data-slot', 'tooltip-content')
                    .class(
                      cn(
                        tooltipPopupClass,
                        'flex max-h-[min(70vh,var(--available-height))] w-[29rem] flex-col overflow-y-auto px-4 pt-3 pb-3 leading-[1.4] whitespace-normal'
                      )
                    )
                    // Drawn only while open: a closed panel costs nothing.
                    .children(
                      open &&
                        h.div
                          .class(
                            'border-hairline flex shrink-0 items-baseline justify-between gap-4 border-b pb-2 leading-none'
                          )
                          .children(
                            popover
                              .title(h.h2)
                              .class('text-[13px] font-semibold')
                              .children(host.hostname),
                            h.span
                              .class('text-muted-foreground truncate text-[11px]')
                              .children(HostFacts(h, host))
                          ),
                      open &&
                        HostPanel(h, messages, {
                          host,
                          read,
                          now,
                          range,
                          limit: hoverGroups,
                          scrolled: model.scrolled,
                          className: 'pt-2'
                        })
                    )
                )
            )
          )
      })
    )
  }
})
