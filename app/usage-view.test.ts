import { describe, expect, it } from 'vitest'
import {
  accountCount,
  filledCells,
  isLow,
  isLowWindow,
  percentText,
  shortAccount,
  usageAccounts
} from '@/app/usage-view'
import type { UsagePool } from '@/lib/data/vltra/types'

const pool: UsagePool = {
  provider: 'anthropic',
  name: 'Claude',
  reading: { left: 106, capacity: 300 },
  stale: false,
  activeAccounts: ['b@x.com'],
  loggedOutAccounts: ['a@x.com'],
  windows: [
    { account: 'a@x.com', label: 'Weekly', left: 50 },
    { account: 'b@x.com', label: '5-hour', left: 6 },
    { account: 'b@x.com', label: 'Weekly', left: 6 },
    { account: 'c@x.com', label: 'Weekly', left: 100 }
  ]
}

describe('usage view', () => {
  it('fills whole cells only, within the meter', () => {
    expect(filledCells(161, 400, 10)).toBe(4)
    expect(filledCells(8, 100, 10)).toBe(0)
    expect(filledCells(100, 100, 10)).toBe(10)
    expect(filledCells(85, 100, 20)).toBe(17)
    expect(filledCells(-5, 100, 10)).toBe(0)
    expect(filledCells(250, 100, 10)).toBe(10)
    expect(filledCells(5, 0, 10)).toBe(0)
  })

  it('is low at 10% of the capacity or less', () => {
    expect(isLow({ left: 30, capacity: 300 })).toBe(true)
    expect(isLow({ left: 31, capacity: 300 })).toBe(false)
    expect(isLowWindow({ account: 'a', label: 'Weekly', left: 10 })).toBe(true)
    expect(isLowWindow({ account: 'a', label: 'Weekly', left: 11 })).toBe(false)
    expect(percentText(0.4)).toBe('<1')
    expect(percentText(85.4)).toBe('85')
  })

  it("groups a pool's windows by account, logged-out ones last", () => {
    expect(usageAccounts(pool).map(account => [account.account, account.windows.length])).toEqual([
      ['b@x.com', 2],
      ['c@x.com', 1],
      ['a@x.com', 1]
    ])
    expect(usageAccounts(pool).map(account => [account.active, account.loggedOut])).toEqual([
      [true, false],
      [false, false],
      [false, true]
    ])
    expect(accountCount(pool)).toBe(3)
  })

  it('names an account by its email’s local part', () => {
    expect(shortAccount('shop@example.com')).toBe('shop')
    expect(shortAccount('Go subscription')).toBe('Go subscription')
  })
})
