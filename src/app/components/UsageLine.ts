import { capacityText, isLow, isLowWindow, percentText, usageAccounts } from '#domain/UsageView'
import { UsageSummary } from '#domain/Vltra'
import type { UsagePool, UsageWindow } from '#domain/Vltra'
import { relativeTime } from '#domain/VltraFormat'
import { Schema } from 'effect'
import { UiSchema } from 'effect/ui'
import { Html } from 'effect/ui/html'
import { Tooltip } from 'effect/ui/kit'
import { cn } from '../kit/ClassNames.ts'

// The desktop header's subscription quotas (the Next app's `UsageLine` and `UsagePoolDetail` in
// `vltra-header.tsx`), from `GET /api/vltra/usage`.

const UsageLineMessage = UiSchema.TaggedEnum({
  RequestedOpenPool: { provider: Schema.String },
  RequestedClosePool: { provider: Schema.String }
})

/** A tooltip's positioner is a manual popover: the browser's box is reset, the popup styled. */
export const tooltipPositionerClass = 'z-50 m-0 overflow-visible border-0 bg-transparent p-0'

/** The Next app's `TooltipContent`: popover ground, hairline border, mono, no shadow. */
export const tooltipPopupClass = [
  'bg-popover text-popover-foreground border font-mono text-xs outline-none',
  'transition-opacity duration-100 starting:opacity-0 data-instant:transition-none'
].join(' ')

/** A header figure that opens its tooltip on hover or focus (the Next app's `TooltipTrigger`). */
export const tooltipTriggerClass =
  'hover:text-foreground focus-visible:outline-ring cursor-default focus-visible:outline-1'

/** One window as the `usage` dashboard draws it: label, time to reset and % left, then a bar. */
const WindowMeter = <M>(h: Html.H<M>, window: UsageWindow, now: number) => {
  const low = isLowWindow(window)

  return h.div.key(window.label).children(
    h.div
      .class('flex justify-between gap-4')
      .children(
        h.span.class('text-muted-foreground').children(window.label),
        h.span
          .class('whitespace-nowrap tabular-nums')
          .children(
            window.resetsAt === undefined || window.resetsAt <= now
              ? null
              : h.span
                  .class('text-muted-foreground mr-2.5')
                  .children(relativeTime(now, window.resetsAt)),
            h.span
              .class(cn(low && 'text-destructive'))
              .children(`${percentText(window.left)}% left`)
          )
      ),
    h.div
      .attrs({
        role: 'meter',
        'aria-label': window.label,
        'aria-valuemin': '0',
        'aria-valuemax': '100',
        'aria-valuenow': String(Math.round(window.left))
      })
      .class('bg-muted mt-1.5 h-1 overflow-hidden rounded-full')
      .children(
        h.span
          .class(cn('block h-full rounded-full', low ? 'bg-destructive' : 'bg-foreground'))
          .style({ width: `${Math.min(100, Math.max(0, window.left))}%` })
      )
  )
}

/**
 * A pool on hover: `Claude 85% of 200% left`, then each account with its windows as bars, the
 * `usage` dashboard's account cards. The account the proxy routes to comes first, marked
 * `active`; a logged-out one last, marked `logged out`, its last reading dimmed.
 */
export const UsagePoolDetail = <M>(h: Html.H<M>, pool: UsagePool, now: number) =>
  h.div.class('flex flex-col gap-4').children(
    h.p
      .class('flex justify-between gap-4')
      .children(
        h.span.children(pool.name),
        h.span
          .class('text-muted-foreground tabular-nums')
          .children(
            pool.reading === undefined
              ? 'unavailable'
              : `${percentText(pool.reading.left)}%${capacityText(pool.reading)} left`,
            pool.stale ? ' (last reading)' : null
          )
      ),
    usageAccounts(pool).map(({ account, windows, active, loggedOut }) =>
      h.section
        .key(account)
        .attr('aria-label', account)
        .class('flex flex-col gap-2.5')
        .children(
          h.h3
            .class('flex justify-between gap-4')
            .children(
              h.span.class('truncate').children(account),
              loggedOut
                ? h.span.class('text-destructive shrink-0').children('logged out')
                : active
                  ? h.span.class('text-muted-foreground shrink-0').children('active')
                  : null
            ),
          h.div
            .class(cn('flex flex-col gap-2.5', loggedOut && 'opacity-40'))
            .children(windows.map(window => WindowMeter(h, window, now)))
        )
    )
  )

/** A pool on the line: `Claude 106% 2d`, a low one red, `(1 logged out)` in red. */
const PoolFigure = <M>(h: Html.H<M>, pool: UsagePool, now: number) => [
  `${pool.name} `,
  h.span
    .class(
      cn(
        pool.reading !== undefined && isLow(pool.reading)
          ? 'text-destructive'
          : !pool.stale && 'text-foreground'
      )
    )
    .children(pool.reading === undefined ? '–' : `${percentText(pool.reading.left)}%`),
  pool.resetAt === undefined || pool.resetAt <= now ? null : ` ${relativeTime(now, pool.resetAt)}`,
  pool.loggedOutAccounts.length === 0
    ? null
    : h.span.class('text-destructive').children(` (${pool.loggedOutAccounts.length} logged out)`)
]

/**
 * The subscription quotas, condensed: `Claude 106% 2d · Codex 184% 4d · Go 32% 5d`, each the %
 * left of the longest window summed over a pool's accounts (red at 10% of the capacity or less),
 * then the time to that window's first reset and, in red, how many accounts are logged out;
 * hovering (or focusing) a pool shows its accounts' windows (`UsagePoolDetail`). Desktops under
 * 84rem leave it out, where the count line could no longer sit centred beside it. The tooltip
 * showing is its own.
 */
export const UsageLine = Html.component({
  name: 'UsageLine',
  props: Schema.Struct({ usage: UsageSummary, now: Schema.Number }),
  model: Schema.Struct({ open: Schema.NullOr(Schema.String) }),
  message: UsageLineMessage,
  restore: false
}).make({
  init: () => ({ open: null }),
  update: {
    RequestedOpenPool: ($, { provider }) => $.evolve({ open: provider }),
    RequestedClosePool: ($, { provider }) =>
      $.evolve({ open: current => (current === provider ? null : current) })
  },
  view: (h, model) => {
    const { usage, now } = h.props

    return h.p
      .attr('aria-label', 'Usage left')
      .class('text-muted-foreground shrink-0 text-xs max-[84rem]:hidden')
      .children(
        usage.pools.map((pool, index) =>
          h.span.key(pool.provider).children(
            index === 0 ? null : ' · ',
            Tooltip(h, {
              key: pool.provider,
              props: {
                open: model.open === pool.provider,
                delay: 100,
                side: 'bottom',
                align: 'end',
                sideOffset: 6
              },
              onEmit: {
                RequestedOpen: () =>
                  UsageLineMessage.RequestedOpenPool({ provider: pool.provider }),
                RequestedClose: () =>
                  UsageLineMessage.RequestedClosePool({ provider: pool.provider })
              },
              view: tooltip =>
                h.span.class('contents').children(
                  tooltip
                    .trigger(h.button.attr('type', 'button'))
                    .class(tooltipTriggerClass)
                    .children(PoolFigure(h, pool, now)),
                  tooltip
                    .positioner(h.div)
                    .class(tooltipPositionerClass)
                    .children(
                      tooltip
                        .popup(h.div)
                        .attr('data-slot', 'tooltip-content')
                        .class(cn(tooltipPopupClass, 'w-72 p-3'))
                        // Drawn only while open, as Base UI's popup (the closed one stays empty).
                        .children(model.open === pool.provider && UsagePoolDetail(h, pool, now))
                    )
                )
            })
          )
        )
      )
  }
})
