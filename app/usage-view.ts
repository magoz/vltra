import type { UsagePool, UsageReading, UsageWindow } from '@/lib/data/vltra/types'

// The subscription quotas as the desktop's usage line and the phone's meters and sheet show them.
// Pure; the reading comes from `GET /api/vltra/usage` (`use-usage.ts`).

/** `45`, `<1`: a percentage without its sign. */
export const percentText = (value: number) =>
  value > 0 && value < 1 ? '<1' : `${Math.round(value)}`

/** A pool or window this low (% of its capacity) is about to stop the agents that use it. */
export const lowUsage = 10

export const isLow = (reading: UsageReading) => (reading.left / reading.capacity) * 100 <= lowUsage

export const isLowWindow = (window: UsageWindow) => window.left <= lowUsage

/** ` of 200%` for a pool of several accounts; nothing for one, whose capacity is always 100%. */
export const capacityText = (reading: UsageReading) =>
  reading.capacity > 100 ? ` of ${reading.capacity}%` : ''

/**
 * How many of `cells` a meter fills for `left` of `capacity`: whole cells only (rounded down, so a
 * cell shows only once it is all there), none below zero, all past full.
 */
export const filledCells = (left: number, capacity: number, cells: number): number =>
  capacity <= 0 ? 0 : Math.max(0, Math.min(cells, Math.floor((left / capacity) * cells)))

/** One account of a pool: its windows in the order `usage` lists them. */
export type UsageAccount = {
  readonly account: string
  readonly windows: ReadonlyArray<UsageWindow>
  /** The proxy routes the pool here first. */
  readonly active: boolean
  /** Its login expired: it serves nothing, its windows are the last reading. */
  readonly loggedOut: boolean
}

/**
 * A pool's accounts with their windows, in `usage`'s order (the active one first), logged-out
 * ones last: the rows of the desktop's hover details and the phone's usage sheet.
 */
export const usageAccounts = (pool: UsagePool): ReadonlyArray<UsageAccount> =>
  Array.from(
    Map.groupBy(pool.windows, window => window.account),
    ([account, windows]) => ({
      account,
      windows,
      active: pool.activeAccounts.includes(account),
      loggedOut: pool.loggedOutAccounts.includes(account)
    })
  ).toSorted((left, right) => Number(left.loggedOut) - Number(right.loggedOut))

/** An account as the phone's narrow rows name it: an email's local part (`shop@x.com`: `shop`). */
export const shortAccount = (account: string): string => {
  const at = account.indexOf('@')

  return at > 0 ? account.slice(0, at) : account
}

/** How many accounts a pool has, logged-out ones included. */
export const accountCount = (pool: UsagePool): number =>
  new Set(pool.windows.map(window => window.account)).size
