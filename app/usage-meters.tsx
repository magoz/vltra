'use client'

import { useState } from 'react'
import { HostFacts, HostPanel } from '@/app/host-panel'
import { cpuOverloaded, cpuPercent, memoryHeadline } from '@/app/host-view'
import { Cells, labelClass } from '@/app/meter-cells'
import {
  accountCount,
  filledCells,
  isLow,
  isLowWindow,
  percentText,
  shortAccount,
  usageAccounts
} from '@/app/usage-view'
import { useHostSummary, useHostUsage } from '@/app/use-host'
import { useUsageSummary } from '@/app/use-usage'
import { useVltra } from '@/app/vltra-context'
import { relativeTime } from '@/app/vltra-format'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle
} from '@/components/ui/sheet'
import type { HostSummary, UsagePool, UsageWindow } from '@/lib/data/vltra/types'
import { cn } from '@/lib/utils'

/** When the pool's first window resets, `2d`; nothing once past or unknown. */
const resetText = (resetAt: number | undefined, now: number) =>
  resetAt === undefined || resetAt <= now ? undefined : relativeTime(now, resetAt)

const poolLow = (pool: UsagePool) => pool.reading !== undefined && isLow(pool.reading)

/** A pool's % left as a share of its capacity (each account 100%), for the meters. */
const poolShare = (pool: UsagePool) =>
  pool.reading === undefined ? 0 : (pool.reading.left / pool.reading.capacity) * 100

/** One pool's column of the phone's meter box: label, `161%` and the reset, ten cells. */
function PoolMeter({
  pool,
  now,
  narrow
}: {
  readonly pool: UsagePool
  readonly now: number
  readonly narrow: boolean
}) {
  const low = poolLow(pool)
  const reset = resetText(pool.resetAt, now)

  return (
    <span className={columnClass(narrow)}>
      <span className={cn(labelClass, 'truncate')}>{pool.name}</span>
      <span className="mt-[7px] mb-2 flex items-baseline justify-between gap-1">
        <span
          className={cn(
            figureClass(narrow),
            low ? 'text-destructive' : pool.stale && 'text-muted-foreground'
          )}
        >
          {pool.reading === undefined ? '–' : `${percentText(pool.reading.left)}%`}
        </span>
        {reset === undefined ? null : (
          <span className="text-muted-foreground text-[11px] leading-none">{reset}</span>
        )}
      </span>
      <Cells
        filled={
          pool.reading === undefined ? 0 : filledCells(pool.reading.left, pool.reading.capacity, 10)
        }
        total={10}
        low={low}
        label={pool.name}
        value={poolShare(pool)}
      />
    </span>
  )
}

/**
 * One window of an account in the usage sheet: account, window, ten cells, % left, reset. A
 * logged-out account's last reading is dimmed. In a pool of one account (`named` false), whose
 * name the pool's header already gives, the window alone starts the row.
 */
function WindowRow({
  account,
  window,
  loggedOut,
  named,
  now
}: {
  readonly account: string
  readonly window: UsageWindow
  readonly loggedOut: boolean
  readonly named: boolean
  readonly now: number
}) {
  const low = isLowWindow(window)

  return (
    <li
      data-logged-out={loggedOut}
      title={loggedOut ? `${account} is logged out` : account}
      className={cn(
        'grid items-center gap-2 py-[7px] text-[11.5px] leading-none data-[logged-out=true]:opacity-40',
        named ? 'grid-cols-[76px_52px_1fr_40px_26px]' : 'grid-cols-[136px_1fr_40px_26px]'
      )}
    >
      {named ? <span className="truncate">{shortAccount(account)}</span> : null}
      <span className={cn('truncate', named && 'text-muted-foreground')}>
        {window.label.toLowerCase()}
      </span>
      <Cells
        filled={filledCells(window.left, 100, 10)}
        total={10}
        low={low}
        label={`${account} ${window.label}`}
        value={window.left}
        className="[&>span]:h-[5px]"
      />
      <span className={cn('text-right tabular-nums', low && 'text-destructive')}>
        {percentText(window.left)}%
      </span>
      <span className="text-muted-foreground text-right">{resetText(window.resetsAt, now)}</span>
    </li>
  )
}

/**
 * A pool in the usage sheet: `Claude 161% / 400%` (the capacity with more than one account), its
 * accounts (or the one's name) and first reset, twenty cells, then a row per account window (the
 * same data as the desktop's hover details, `UsagePoolDetail`), logged-out accounts last, dimmed.
 */
function PoolDetail({ pool, now }: { readonly pool: UsagePool; readonly now: number }) {
  const accounts = usageAccounts(pool)
  const count = accountCount(pool)
  const reset = resetText(pool.resetAt, now)
  const loggedOut = pool.loggedOutAccounts

  const facts = [
    count > 1 ? `${count} accounts` : accounts.map(({ account }) => shortAccount(account))[0],
    reset === undefined ? undefined : `resets ${reset}`,
    pool.stale ? 'last reading' : undefined
  ].filter(fact => fact !== undefined)

  return (
    <section
      aria-label={pool.name}
      className="border-hairline border-b px-4 pt-3.5 pb-3 last:border-b-0"
    >
      <div className="mb-2.5 flex items-baseline justify-between gap-3">
        <p className="shrink-0 text-[17px] leading-none font-semibold">
          {pool.name}{' '}
          <span className={cn(poolLow(pool) && 'text-destructive')}>
            {pool.reading === undefined ? '–' : `${percentText(pool.reading.left)}%`}
          </span>
          {pool.reading !== undefined && pool.reading.capacity > 100 ? (
            <small className="text-muted-foreground ml-1.5 text-[13px] font-normal">
              / {pool.reading.capacity}%
            </small>
          ) : null}
        </p>
        <p className="text-muted-foreground min-w-0 truncate text-right text-[11.5px] leading-none">
          {facts.join(' · ')}
        </p>
      </div>
      <Cells
        filled={
          pool.reading === undefined ? 0 : filledCells(pool.reading.left, pool.reading.capacity, 20)
        }
        total={20}
        low={poolLow(pool)}
        label={`${pool.name} total`}
        value={poolShare(pool)}
      />
      <ul aria-label={`${pool.name} accounts`} className="mt-2">
        {accounts.flatMap(({ account, windows, loggedOut: out }) =>
          windows.map(window => (
            <WindowRow
              key={`${account}:${window.label}`}
              account={account}
              window={window}
              loggedOut={out}
              named={count > 1}
              now={now}
            />
          ))
        )}
      </ul>
      {loggedOut.length === 0 ? null : (
        <p className="text-destructive mt-1 text-[11.5px] leading-none">
          {loggedOut.map(shortAccount).join(', ')} logged out: last reading
        </p>
      )}
    </section>
  )
}

/** A meter column's frame; with four columns each gets less padding and a smaller figure. */
const columnClass = (narrow: boolean) =>
  cn('flex min-w-0 flex-col pt-2.5 pb-[11px]', narrow ? 'px-[9px]' : 'px-3')

const figureClass = (narrow: boolean) =>
  cn('leading-none font-semibold tabular-nums', narrow ? 'text-[15px]' : 'text-base')

/**
 * The host's column: `CPU`, the CPU % and ten cells of it (red once every core is busy). While
 * OpenCode or Vltra stall on memory (`memoryStalled`; another job stalling alone does not count)
 * the figure is the memory one instead, in red with its name (`79% swap`):
 * `swap 79%` would not fit a quarter of a phone at this size; the cells stay the CPU's.
 */
function HostMeter({ host, narrow }: { readonly host: HostSummary; readonly narrow: boolean }) {
  const cpu = cpuPercent(host)
  const overloaded = cpuOverloaded(host)
  const memory = memoryHeadline(host)
  const shown = memory?.bad === true ? memory : undefined

  return (
    <span className={columnClass(narrow)}>
      <span className={cn(labelClass, 'truncate')}>CPU</span>
      <span className="mt-[7px] mb-2 flex items-baseline justify-between gap-1">
        <span
          className={cn(
            figureClass(narrow),
            (shown !== undefined || overloaded) && 'text-destructive'
          )}
        >
          {percentText(shown === undefined ? cpu : shown.percent)}%
        </span>
        {shown === undefined ? null : (
          <span className="text-destructive text-[11px] leading-none">{shown.label}</span>
        )}
      </span>
      <Cells
        filled={filledCells(cpu, 100, 10)}
        total={10}
        low={overloaded}
        label="CPU"
        value={cpu}
      />
    </span>
  )
}

/**
 * The host's sheet: its name, uptime and disk, then the desktop panel's body with every group
 * (read while it is open; a session link closes it and opens the session). The sheet caps the
 * height; the panel's middle scrolls in what is left.
 */
function HostSheet({
  host,
  open,
  onOpenChange
}: {
  readonly host: HostSummary
  readonly open: boolean
  readonly onOpenChange: (open: boolean) => void
}) {
  const usage = useHostUsage(open)
  const { now } = useVltra()

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent aria-label={`${host.hostname} load`}>
        <SheetHeader className="justify-start gap-2">
          <SheetTitle>{host.hostname}</SheetTitle>
          <SheetDescription>
            <HostFacts host={host} />
          </SheetDescription>
        </SheetHeader>
        <HostPanel
          host={host}
          usage={usage}
          now={now}
          onOpened={() => onOpenChange(false)}
          className="px-4 pt-2 pb-3 text-xs leading-[1.4]"
        />
      </SheetContent>
    </Sheet>
  )
}

const meterButton =
  'hover:bg-accent/40 focus-visible:ring-ring/50 text-left outline-none focus-visible:ring-[3px] focus-visible:ring-inset'

/**
 * The phone's usage, on Agents under the state: one box with a column per pool (`Claude`, `161%`
 * and `2d` to its first reset, ten cells of what is left, red at 10% or less), then the host's
 * (`CPU`, `HostMeter`). A tap on the pools opens every account's windows in a sheet; on the host,
 * the host panel (`HostPanel`) in another. Each part shows once loaded; nothing without
 * either.
 */
export function UsageMeters({ className }: { readonly className?: string }) {
  const usage = useUsageSummary()
  const host = useHostSummary()
  const { now } = useVltra()
  const [open, setOpen] = useState<'usage' | 'host'>()
  const pools = usage?.pools ?? []

  if (pools.length === 0 && host === undefined) return null

  const columns = pools.length + (host === undefined ? 0 : 1)
  const narrow = columns > 3

  return (
    <>
      <div
        style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
        className={cn('grid w-full divide-x overflow-hidden rounded-md border', className)}
      >
        {pools.length === 0 ? null : (
          <button
            type="button"
            aria-label="Usage left"
            aria-haspopup="dialog"
            onClick={() => setOpen('usage')}
            style={{ gridColumn: `span ${pools.length}` }}
            className={cn(meterButton, 'grid grid-cols-subgrid divide-x')}
          >
            {pools.map(pool => (
              <PoolMeter key={pool.provider} pool={pool} now={now} narrow={narrow} />
            ))}
          </button>
        )}
        {host === undefined ? null : (
          <button
            type="button"
            aria-label="Host load"
            aria-haspopup="dialog"
            onClick={() => setOpen('host')}
            className={meterButton}
          >
            <HostMeter host={host} narrow={narrow} />
          </button>
        )}
      </div>
      <Sheet open={open === 'usage'} onOpenChange={next => setOpen(next ? 'usage' : undefined)}>
        <SheetContent aria-label="Usage left">
          <SheetHeader>
            <SheetTitle>Usage left</SheetTitle>
          </SheetHeader>
          {pools.map(pool => (
            <PoolDetail key={pool.provider} pool={pool} now={now} />
          ))}
        </SheetContent>
      </Sheet>
      {host === undefined ? null : (
        <HostSheet
          host={host}
          open={open === 'host'}
          onOpenChange={next => setOpen(next ? 'host' : undefined)}
        />
      )}
    </>
  )
}
