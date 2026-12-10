import { MergesStatus } from '#domain/Merges'
import type { MergeQueueUnreachable } from '#domain/Merges'
import {
  listenerWarnings,
  mergesFacts,
  mergesReading,
  readingLabel,
  unreachableLabel
} from '#domain/MergesView'
import { Duration, Effect, Option, Predicate, Schema, Stream } from 'effect'
import { AsyncResult } from 'effect/reactivity'
import { Subscription, UiSchema } from 'effect/ui'
import { Html } from 'effect/ui/html'
import { Popover, PopoverDismissReason } from 'effect/ui/kit'
import { cn } from '../kit/ClassNames.ts'
import { Sheet } from '../kit/Sheet.ts'
import { MergesPanel } from './MergesPanel.ts'
import { MergesReading } from './MergesReading.ts'
import type { VltraDisconnected } from '../vltra/services/Vltra.ts'
import { tooltipPopupClass, tooltipPositionerClass, tooltipTriggerClass } from './UsageLine.ts'

// The box's merges in the desktop header, between the usage line and the host's load, in the host
// load's look, and the phone's sheet (its reading is a column of the phone's meters,
// `UsageMeters`).

/** What the reading shows: `merge-queue`'s list, or that it does not answer. */
export const MergesRead = UiSchema.TaggedEnum({
  Unreachable: {},
  Shown: { merges: MergesStatus }
})

export type MergesRead = typeof MergesRead.Type

/**
 * The shell's read of the merges: the answer (a failed refresh keeps the last, which the reading
 * dims after a minute), `Unreachable` when no read has answered because `merge-queue` is down;
 * nothing while the first read runs, or while Vltra's own server does not answer (the header's
 * connection says so).
 */
export const mergesRead = (
  result: AsyncResult.AsyncResult<MergesStatus, VltraDisconnected | MergeQueueUnreachable>
): MergesRead | undefined =>
  Option.match(AsyncResult.value(result), {
    onSome: merges => MergesRead.Shown({ merges }),
    onNone: () =>
      Option.match(AsyncResult.error(result), {
        onSome: error =>
          Predicate.isTagged(error, 'MergeQueueUnreachable') ? MergesRead.Unreachable() : undefined,
        onNone: () => undefined
      })
  })

/** The reading's name: `Merges: 3 running, 2 waiting`, or `Merges: merge-queue unreachable`. */
export const readLabel = (read: MergesRead, now: number) =>
  Predicate.isTagged(read, 'Shown')
    ? readingLabel(mergesReading(read.merges, now))
    : unreachableLabel

/** Beside `Merges` in the popover's and the sheet's header. */
const readFacts = (read: MergesRead, now: number) =>
  Predicate.isTagged(read, 'Shown') ? mergesFacts(read.merges, now) : 'merge-queue unreachable'

/**
 * The box's listener stopped, a repository it left out: a line each in the destructive colour
 * (`listenerWarnings`), its whole text in its title (the popover truncates it; the phone's sheet,
 * with no hover, wraps it).
 */
const ListenerWarning = <M>(h: Html.H<M>, merges: MergesStatus, now: number, className: string) =>
  listenerWarnings(merges, now).map(warning =>
    h.p
      .key(warning)
      .class(cn('text-destructive text-[11px] leading-snug', className))
      .attr('title', warning)
      .children(warning)
  )

/** Closes after which the focus comes back to the reading (the popover's final focus). */
const refocusing: ReadonlySet<PopoverDismissReason> = new Set([
  'escape-key',
  'close-press',
  'close-watcher'
])

/**
 * How long after a close the focus coming back to the reading is taken as given back (a browser
 * moves it at once); past it, or once the reading loses the focus, a focus opens it again.
 */
const returnWindow = Duration.millis(300)

export const MergesIndicatorMessage = UiSchema.TaggedEnum({
  RequestedOpenPanel: {},
  RequestedClosePanel: { reason: PopoverDismissReason },
  FocusedReading: { focusVisible: Schema.Boolean },
  BlurredReading: {},
  ElapsedReturn: {}
})

/**
 * The box's merges in the header, as the host's load is drawn: a press (a click, Enter, Space, a
 * tap) opens the popover (`MergesPanel`, a non-modal dialog named `Merges`) with the focus inside,
 * so its links are reachable and a screen reader reads it; the mouse resting on the reading opens
 * it too and may move into it, and so does the keyboard's focus arriving on it (not the focus
 * coming back to it as the popover closes). Escape, a press outside or the focus leaving closes it.
 * At most 70% of the window tall, scrolling. While `merge-queue` does not answer, `Merges` alone,
 * muted, named so. Whether it shows is its own.
 */
export const MergesIndicator = Html.component({
  name: 'MergesIndicator',
  props: Schema.Struct({ read: MergesRead, now: Schema.Number }),
  model: Schema.Struct({ open: Schema.Boolean, returning: Schema.Boolean }),
  message: MergesIndicatorMessage,
  restore: false
}).make({
  init: () => ({ open: false, returning: false }),
  update: {
    RequestedOpenPanel: $ => $.evolve({ open: true }),
    RequestedClosePanel: ($, { reason }) =>
      $.evolve({ open: false, returning: refocusing.has(reason) }),
    FocusedReading: ($, { focusVisible }) =>
      $.model.returning
        ? $.evolve({ returning: false })
        : focusVisible && !$.model.open
          ? $.evolve({ open: true })
          : $,
    // The focus never came back (or left again): the next keyboard focus opens it.
    BlurredReading: $ => $.evolve({ returning: false }),
    ElapsedReturn: $ => $.evolve({ returning: false })
  },
  subscriptions: ({ model }) =>
    model.returning
      ? [
          Subscription.make('returning', true, () =>
            Stream.fromEffect(
              Effect.as(Effect.sleep(returnWindow), MergesIndicatorMessage.ElapsedReturn())
            )
          )
        ]
      : [],
  view: (h, model) => {
    const { read, now } = h.props

    return Popover(h, {
      props: { open: model.open, side: 'bottom', align: 'end', sideOffset: 6 },
      onEmit: {
        RequestedOpen: () => MergesIndicatorMessage.RequestedOpenPanel(),
        RequestedClose: ({ reason }) => MergesIndicatorMessage.RequestedClosePanel({ reason }),
        Settled: () => undefined
      },
      view: popover =>
        h.span.class('contents').children(
          h.p.class('text-muted-foreground shrink-0 text-xs').children(
            popover
              .trigger({ element: h.button, openOnHover: true, delay: 100, closeDelay: 150 })
              .attr('aria-label', readLabel(read, now))
              .on('focus', ({ focusVisible }) =>
                MergesIndicatorMessage.FocusedReading({ focusVisible })
              )
              .on('blur', () => MergesIndicatorMessage.BlurredReading())
              .class(tooltipTriggerClass)
              .children(
                Predicate.isTagged(read, 'Shown')
                  ? MergesReading(h, mergesReading(read.merges, now))
                  : 'Merges'
              )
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
                          cn(
                            'shrink-0',
                            Predicate.isTagged(read, 'Shown') && 'border-hairline border-b pb-2'
                          )
                        )
                        .children(
                          h.div
                            .class('flex items-baseline justify-between gap-4 leading-none')
                            .children(
                              popover
                                .title(h.h2)
                                .class('text-[13px] font-semibold')
                                .children('Merges'),
                              h.span
                                .class('text-muted-foreground truncate text-[11px]')
                                .children(readFacts(read, now))
                            ),
                          Predicate.isTagged(read, 'Shown')
                            ? ListenerWarning(h, read.merges, now, 'mt-1.5 truncate')
                            : null
                        ),
                    model.open && Predicate.isTagged(read, 'Shown')
                      ? MergesPanel(h, read.merges, { now, className: 'pt-2' })
                      : null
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
    readonly read: MergesRead
    readonly now: number
    readonly closed: M
  }
) => {
  const { read } = options

  return Sheet(h, {
    key: 'merges-sheet',
    open: options.open,
    title: 'Merges',
    label: 'Merges',
    description: readFacts(read, options.now),
    headerClassName: 'justify-start gap-2',
    onRequestedClose: options.closed,
    children: [
      options.open && Predicate.isTagged(read, 'Shown')
        ? MergesPanel(h, read.merges, {
            now: options.now,
            // The sheet's header holds a title and a line: the warning heads its body instead.
            before: ListenerWarning(h, read.merges, options.now, 'pb-2'),
            className: 'px-4 pt-0 pb-3 text-xs leading-[1.4]'
          })
        : null
    ]
  })
}
