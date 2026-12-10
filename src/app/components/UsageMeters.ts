import { isAlarming, mergesReading } from '#domain/MergesView'
import { cpuOverloaded, cpuPercent, memoryHeadline } from '#domain/HostView'
import {
  accountCount,
  filledCells,
  isLow,
  isLowWindow,
  percentText,
  shortAccount,
  usageAccounts
} from '#domain/UsageView'
import { HostRange, HostSummary } from '#domain/Vltra'
import type { UsagePool, UsageWindow } from '#domain/Vltra'
import { relativeTime } from '#domain/VltraFormat'
import { Predicate, Schema } from 'effect'
import { UiSchema } from 'effect/ui'
import { Html } from 'effect/ui/html'
import { cn } from '../kit/ClassNames.ts'
import { Sheet } from '../kit/Sheet.ts'
import { readLabel } from './MergesIndicator.ts'
import type { MergesRead } from './MergesIndicator.ts'
import { MergesFigure } from './MergesReading.ts'
import { HostFacts, HostPanel, HostUsageRead } from './HostPanel.ts'
import type { HostPanelMessages } from './HostPanel.ts'
import { Cells, labelClass } from './MeterCells.ts'

// The phone's usage meters and their sheets (the Next app's `usage-meters.tsx`).

/** When the pool's first window resets, `2d`; nothing once past or unknown. */
const resetText = (resetAt: number | undefined, now: number) =>
  resetAt === undefined || resetAt <= now ? undefined : relativeTime(now, resetAt)

const poolLow = (pool: UsagePool) => pool.reading !== undefined && isLow(pool.reading)

/** A pool's % left as a share of its capacity (each account 100%), for the meters. */
const poolShare = (pool: UsagePool) =>
  pool.reading === undefined ? 0 : (pool.reading.left / pool.reading.capacity) * 100

const poolCells = (pool: UsagePool, total: number) =>
  pool.reading === undefined ? 0 : filledCells(pool.reading.left, pool.reading.capacity, total)

/** A meter column's frame; with four columns each gets less padding and a smaller figure. */
const columnClass = (narrow: boolean) =>
  cn('flex min-w-0 flex-col pt-2.5 pb-[11px]', narrow ? 'px-[9px]' : 'px-3')

const figureClass = (narrow: boolean) =>
  cn('leading-none font-semibold tabular-nums', narrow ? 'text-[15px]' : 'text-base')

/** One pool's column of the meter box: label, `161%` and the reset, ten cells. */
const PoolMeter = <M>(h: Html.H<M>, pool: UsagePool, now: number, narrow: boolean) => {
  const low = poolLow(pool)
  const reset = resetText(pool.resetAt, now)

  return h.span
    .key(pool.provider)
    .class(columnClass(narrow))
    .children(
      h.span.class(cn(labelClass, 'truncate')).children(pool.name),
      h.span
        .class('mt-[7px] mb-2 flex items-baseline justify-between gap-1')
        .children(
          h.span
            .class(
              cn(
                figureClass(narrow),
                low ? 'text-destructive' : pool.stale && 'text-muted-foreground'
              )
            )
            .children(pool.reading === undefined ? '–' : `${percentText(pool.reading.left)}%`),
          reset !== undefined &&
            h.span.class('text-muted-foreground text-[11px] leading-none').children(reset)
        ),
      Cells(h, {
        filled: poolCells(pool, 10),
        total: 10,
        low,
        label: pool.name,
        value: poolShare(pool)
      })
    )
}

/**
 * The host's column: `CPU`, the CPU % and ten cells of it (red once every core is busy). While
 * OpenCode or Vltra stall on memory the figure is the memory one instead, in red with its name
 * (`79% swap`); the cells stay the CPU's.
 */
const HostMeter = <M>(h: Html.H<M>, host: HostSummary, narrow: boolean) => {
  const cpu = cpuPercent(host)
  const overloaded = cpuOverloaded(host)
  const memory = memoryHeadline(host)
  const shown = memory?.bad === true ? memory : undefined

  return h.span.class(columnClass(narrow)).children(
    h.span.class(cn(labelClass, 'truncate')).children('CPU'),
    h.span
      .class('mt-[7px] mb-2 flex items-baseline justify-between gap-1')
      .children(
        h.span
          .class(cn(figureClass(narrow), (shown !== undefined || overloaded) && 'text-destructive'))
          .children(`${percentText(shown === undefined ? cpu : shown.percent)}%`),
        shown !== undefined &&
          h.span.class('text-destructive text-[11px] leading-none').children(shown.label)
      ),
    Cells(h, {
      filled: filledCells(cpu, 100, 10),
      total: 10,
      low: overloaded,
      label: 'CPU',
      value: cpu
    })
  )
}

/**
 * The box's merges and test runs as a column, between the quotas and the CPU as in the desktop
 * header: `MERGES`, `3·2` running · waiting (red while a merge or `main` failed; `idle`, muted,
 * when none; muted after a minute without a fresh read), and ten cells of the slots running a job;
 * `—`, muted, while `merge-queue` does not answer.
 */
const MergesMeter = <M>(h: Html.H<M>, read: MergesRead, now: number, narrow: boolean) => {
  const reading = Predicate.isTagged(read, 'Shown') ? mergesReading(read.merges, now) : undefined

  const slots = (Predicate.isTagged(read, 'Shown') ? read.merges.slots : undefined) ?? {
    used: 0,
    cap: 0
  }

  return h.span.class(columnClass(narrow)).children(
    h.span.class(cn(labelClass, 'truncate')).children('Merges'),
    h.span
      .class('mt-[7px] mb-2 flex items-baseline gap-1')
      .children(
        h.span
          .class(
            cn(
              figureClass(narrow),
              reading !== undefined && isAlarming(reading)
                ? 'text-destructive'
                : (reading === undefined || reading.idle || reading.stale) &&
                    'text-muted-foreground'
            )
          )
          .children(reading === undefined ? '—' : MergesFigure(h, reading))
      ),
    Cells(h, {
      filled: filledCells(slots.used, Math.max(slots.cap, 1), 10),
      total: 10,
      low: false,
      label: 'Slots',
      value: slots.cap === 0 ? 0 : (slots.used / slots.cap) * 100
    })
  )
}

const meterButton =
  'hover:bg-accent/40 focus-visible:ring-ring/50 text-left outline-none focus-visible:ring-[3px] focus-visible:ring-inset'

/**
 * The phone's usage, on Agents under the state: one box with a column per pool (`Claude`, `161%`
 * and `2d` to its first reset, ten cells of what is left, red at 10% or less), then the box's
 * merges (`MERGES`, never while `merge-queue` is down), then the host's (`CPU`). A tap on the pools
 * asks for every account's windows (`openedUsage`), on the host for its panel (`openedHost`), on
 * the merges for their sheet (`openedMerges`). Each part shows once loaded; nothing without any.
 */
export const UsageMeters = <M>(
  h: Html.H<M>,
  options: {
    readonly pools: ReadonlyArray<UsagePool>
    readonly host: HostSummary | undefined
    readonly merges: MergesRead | undefined
    readonly now: number
    readonly openedUsage: M
    readonly openedHost: M
    readonly openedMerges: M
    readonly className?: string
  }
) => {
  const { pools, host, merges, now } = options

  if (pools.length === 0 && host === undefined && merges === undefined) return null

  const columns = pools.length + (host === undefined ? 0 : 1) + (merges === undefined ? 0 : 1)
  const narrow = columns > 3

  return h.div
    .style({ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` })
    .class(cn('grid w-full divide-x overflow-hidden rounded-md border', options.className))
    .children(
      pools.length > 0 &&
        h.button
          .attrs({ type: 'button', 'aria-label': 'Usage left', 'aria-haspopup': 'dialog' })
          .style({ gridColumn: `span ${pools.length}` })
          .class(cn(meterButton, 'grid grid-cols-subgrid divide-x'))
          .on('click', options.openedUsage)
          .children(pools.map(pool => PoolMeter(h, pool, now, narrow))),
      merges !== undefined &&
        h.button
          .attrs({
            type: 'button',
            'aria-label': readLabel(merges, now),
            'aria-haspopup': 'dialog'
          })
          .class(meterButton)
          .on('click', options.openedMerges)
          .children(MergesMeter(h, merges, now, narrow)),
      host !== undefined &&
        h.button
          .attrs({ type: 'button', 'aria-label': 'Host load', 'aria-haspopup': 'dialog' })
          .class(meterButton)
          .on('click', options.openedHost)
          .children(HostMeter(h, host, narrow))
    )
}

/**
 * One window of an account in the usage sheet: account, window, ten cells, % left, reset. A
 * logged-out account's last reading is dimmed. In a pool of one account (`named` false), whose
 * name the pool's header already gives, the window alone starts the row.
 */
const WindowRow = <M>(
  h: Html.H<M>,
  options: {
    readonly account: string
    readonly window: UsageWindow
    readonly loggedOut: boolean
    readonly named: boolean
    readonly now: number
  }
) => {
  const { account, window, loggedOut, named, now } = options
  const low = isLowWindow(window)

  return h.li
    .key(`${account}:${window.label}`)
    .attrs({
      'data-logged-out': String(loggedOut),
      title: loggedOut ? `${account} is logged out` : account
    })
    .class(
      cn(
        'grid items-center gap-2 py-[7px] text-[11.5px] leading-none data-[logged-out=true]:opacity-40',
        named ? 'grid-cols-[76px_52px_1fr_40px_26px]' : 'grid-cols-[136px_1fr_40px_26px]'
      )
    )
    .children(
      named && h.span.class('truncate').children(shortAccount(account)),
      h.span
        .class(cn('truncate', named && 'text-muted-foreground'))
        .children(window.label.toLowerCase()),
      Cells(h, {
        filled: filledCells(window.left, 100, 10),
        total: 10,
        low,
        label: `${account} ${window.label}`,
        value: window.left,
        className: '[&>span]:h-[5px]'
      }),
      h.span
        .class(cn('text-right tabular-nums', low && 'text-destructive'))
        .children(`${percentText(window.left)}%`),
      h.span
        .class('text-muted-foreground text-right')
        .children(resetText(window.resetsAt, now) ?? '')
    )
}

/**
 * A pool in the usage sheet: `Claude 161% / 400%` (the capacity with more than one account), its
 * accounts (or the one's name) and first reset, twenty cells, then a row per account window,
 * logged-out accounts last, dimmed.
 */
const PoolDetail = <M>(h: Html.H<M>, pool: UsagePool, now: number) => {
  const accounts = usageAccounts(pool)
  const count = accountCount(pool)
  const reset = resetText(pool.resetAt, now)
  const loggedOut = pool.loggedOutAccounts

  const facts = [
    count > 1 ? `${count} accounts` : accounts.map(({ account }) => shortAccount(account))[0],
    reset === undefined ? undefined : `resets ${reset}`,
    pool.stale ? 'last reading' : undefined
  ].filter(fact => fact !== undefined)

  return h.section
    .key(pool.provider)
    .attr('aria-label', pool.name)
    .class('border-hairline border-b px-4 pt-3.5 pb-3 last:border-b-0')
    .children(
      h.div
        .class('mb-2.5 flex items-baseline justify-between gap-3')
        .children(
          h.p
            .class('shrink-0 text-[17px] leading-none font-semibold')
            .children(
              `${pool.name} `,
              h.span
                .class(cn(poolLow(pool) && 'text-destructive'))
                .children(pool.reading === undefined ? '–' : `${percentText(pool.reading.left)}%`),
              pool.reading !== undefined &&
                pool.reading.capacity > 100 &&
                h.small
                  .class('text-muted-foreground ml-1.5 text-[13px] font-normal')
                  .children(`/ ${pool.reading.capacity}%`)
            ),
          h.p
            .class('text-muted-foreground min-w-0 truncate text-right text-[11.5px] leading-none')
            .children(facts.join(' · '))
        ),
      Cells(h, {
        filled: poolCells(pool, 20),
        total: 20,
        low: poolLow(pool),
        label: `${pool.name} total`,
        value: poolShare(pool)
      }),
      h.ul
        .attr('aria-label', `${pool.name} accounts`)
        .class('mt-2')
        .children(
          accounts.flatMap(({ account, windows, loggedOut: out }) =>
            windows.map(window =>
              WindowRow(h, { account, window, loggedOut: out, named: count > 1, now })
            )
          )
        ),
      loggedOut.length > 0 &&
        h.p
          .class('text-destructive mt-1 text-[11.5px] leading-none')
          .children(`${loggedOut.map(shortAccount).join(', ')} logged out: last reading`)
    )
}

/** `Usage left`: every pool's total, then each account's windows. */
export const UsageSheet = <M>(
  h: Html.H<M>,
  options: {
    readonly open: boolean
    readonly pools: ReadonlyArray<UsagePool>
    readonly now: number
    readonly closed: M
  }
) =>
  Sheet(h, {
    key: 'usage-sheet',
    open: options.open,
    title: 'Usage left',
    label: 'Usage left',
    onRequestedClose: options.closed,
    children: options.pools.map(pool => PoolDetail(h, pool, options.now))
  })

export const HostSheetEvents = UiSchema.TaggedEnum({
  RequestedClose: {},
  PickedRange: { range: HostRange },
  /** A session link in the panel: open it in Agents (the sheet closes). */
  RequestedSession: { sessionID: Schema.String }
})

const HostSheetMessage = UiSchema.TaggedEnum({
  RequestedCloseSheet: {},
  ClickedRange: { range: HostRange },
  ClickedSession: { sessionID: Schema.String },
  ScrolledMiddle: { top: Schema.Number }
})

const messages: HostPanelMessages<typeof HostSheetMessage.Type> = {
  pickedRange: range => HostSheetMessage.ClickedRange({ range }),
  openedSession: sessionID => HostSheetMessage.ClickedSession({ sessionID }),
  scrolled: top => HostSheetMessage.ScrolledMiddle({ top })
}

/**
 * The host's sheet: its name, uptime and disk, then the desktop panel's body with every group
 * (read while it is open, the shell's; a session link closes it and opens the session). The
 * sheet caps the height; the panel's middle scrolls in what is left.
 */
export const HostSheet = Html.component({
  name: 'HostSheet',
  props: Schema.Struct({
    open: Schema.Boolean,
    host: HostSummary,
    read: HostUsageRead,
    now: Schema.Number,
    range: HostRange
  }),
  model: Schema.Struct({ scrolled: Schema.Boolean }),
  message: HostSheetMessage,
  events: HostSheetEvents,
  restore: false
}).make({
  init: () => ({ scrolled: false }),
  update: {
    RequestedCloseSheet: $ => $.evolve({ scrolled: false }).emit(HostSheetEvents.RequestedClose()),
    ClickedRange: ($, { range }) => $.emit(HostSheetEvents.PickedRange({ range })),
    ClickedSession: ($, { sessionID }) =>
      $.evolve({ scrolled: false })
        .emit(HostSheetEvents.RequestedSession({ sessionID }))
        .emit(HostSheetEvents.RequestedClose()),
    ScrolledMiddle: ($, { top }) => $.evolve({ scrolled: top > 0 })
  },
  view: (h, model) => {
    const { open, host, read, now, range } = h.props

    return Sheet(h, {
      open,
      title: host.hostname,
      label: `${host.hostname} load`,
      description: HostFacts(h, host),
      headerClassName: 'justify-start gap-2',
      onRequestedClose: HostSheetMessage.RequestedCloseSheet(),
      children: [
        open &&
          HostPanel(h, messages, {
            host,
            read,
            now,
            range,
            limit: undefined,
            scrolled: model.scrolled,
            className: 'px-4 pt-2 pb-3 text-xs leading-[1.4]'
          })
      ]
    })
  }
})
