'use client'

import { useState } from 'react'
import {
  accountCount,
  filledCells,
  isLow,
  isLowWindow,
  percentText,
  shortAccount,
  usageAccounts
} from '@/app/usage-view'
import { useUsageSummary } from '@/app/use-usage'
import { useVltra } from '@/app/vltra-context'
import { relativeTime } from '@/app/vltra-format'
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import type { UsagePool, UsageWindow } from '@/lib/data/vltra/types'
import { cn } from '@/lib/utils'

/** The uppercase, tracked label of the phone's sections and meters. */
export const labelClass =
  'text-muted-foreground text-[10.5px] font-medium tracking-[0.16em] uppercase'

/**
 * A meter drawn in the state markers' squares: `total` cells, 2px apart, the first `filled` in ink
 * (red when `low`), the rest in the accent grey.
 */
export function Cells({
  filled,
  total,
  low,
  label,
  value,
  className
}: {
  readonly filled: number
  readonly total: number
  readonly low: boolean
  /** The meter's name for screen readers. */
  readonly label: string
  /** % left, for screen readers. */
  readonly value: number
  readonly className?: string
}) {
  return (
    <span
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(value)}
      data-low={low}
      className={cn('flex gap-0.5', className)}
    >
      {Array.from({ length: total }, (_, index) => (
        <span
          key={index}
          data-filled={index < filled}
          className={cn(
            'bg-accent h-1.5 flex-1',
            index < filled && (low ? 'bg-destructive' : 'bg-foreground')
          )}
        />
      ))}
    </span>
  )
}

/** When the pool's first window resets, `2d`; nothing once past or unknown. */
const resetText = (resetAt: number | undefined, now: number) =>
  resetAt === undefined || resetAt <= now ? undefined : relativeTime(now, resetAt)

const poolLow = (pool: UsagePool) => pool.reading !== undefined && isLow(pool.reading)

/** A pool's % left as a share of its capacity (each account 100%), for the meters. */
const poolShare = (pool: UsagePool) =>
  pool.reading === undefined ? 0 : (pool.reading.left / pool.reading.capacity) * 100

/** One pool's column of the phone's meter box: label, `161%` and the reset, ten cells. */
function PoolMeter({ pool, now }: { readonly pool: UsagePool; readonly now: number }) {
  const low = poolLow(pool)
  const reset = resetText(pool.resetAt, now)

  return (
    <span className="flex min-w-0 flex-col px-3 pt-2.5 pb-[11px]">
      <span className={cn(labelClass, 'truncate')}>{pool.name}</span>
      <span className="mt-[7px] mb-2 flex items-baseline justify-between gap-1">
        <span
          className={cn(
            'text-base leading-none font-semibold tabular-nums',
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

/**
 * The phone's usage, on Agents under the state: one box with a column per pool (`Claude`, `161%`
 * and `2d` to its first reset, ten cells of what is left, red at 10% or less); a tap opens every
 * account's windows in a sheet. Nothing until the summary loads, or without pools.
 */
export function UsageMeters({ className }: { readonly className?: string }) {
  const usage = useUsageSummary()
  const { now } = useVltra()
  const [open, setOpen] = useState(false)

  if (usage === undefined || usage.pools.length === 0) return null

  return (
    <>
      <button
        type="button"
        aria-label="Usage left"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
        style={{ gridTemplateColumns: `repeat(${usage.pools.length}, minmax(0, 1fr))` }}
        className={cn(
          'hover:bg-accent/40 focus-visible:ring-ring/50 grid w-full divide-x rounded-md border text-left outline-none focus-visible:ring-[3px]',
          className
        )}
      >
        {usage.pools.map(pool => (
          <PoolMeter key={pool.provider} pool={pool} now={now} />
        ))}
      </button>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent aria-label="Usage left">
          <SheetHeader>
            <SheetTitle>Usage left</SheetTitle>
          </SheetHeader>
          {usage.pools.map(pool => (
            <PoolDetail key={pool.provider} pool={pool} now={now} />
          ))}
        </SheetContent>
      </Sheet>
    </>
  )
}
