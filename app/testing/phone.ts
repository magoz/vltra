import { fireEvent } from '@testing-library/react'
import { vi } from 'vitest'
import { launcherList, now } from '@/app/testing/vltra-scenario'
import { phoneQuery } from '@/app/use-phone-layout'
import { hostRangeParam } from '@/lib/data/vltra/host-history'
import type {
  HostHistory,
  HostRange,
  HostSummary,
  HostUsage,
  LauncherList,
  UsageSummary
} from '@/lib/data/vltra/types'

// The phone for component tests: jsdom applies no media queries, so `usePhoneLayout` reads a
// stubbed `matchMedia`, and the phone's reads (usage, run summaries) a stubbed `fetch`.

/** Lays the page out for the phone (`usePhoneLayout`); `vi.unstubAllGlobals` undoes it. */
export const stubPhone = () =>
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query === phoneQuery,
    addEventListener: () => undefined,
    removeEventListener: () => undefined
  }))

const hour = 60 * 60 * 1000

const day = 24 * hour

/**
 * Claude over four accounts (one empty, one logged out) at 161% of 400%, Codex low at 8%, Go at
 * 65%: what `GET /api/vltra/usage` answers in the phone tests.
 */
export const phoneUsage = (): UsageSummary => ({
  pools: [
    {
      provider: 'anthropic',
      name: 'Claude',
      reading: { left: 161, capacity: 400 },
      resetAt: now + 2 * day + hour,
      stale: false,
      activeAccounts: ['shop@example.com'],
      loggedOutAccounts: ['old@example.com'],
      windows: [
        { account: 'shop@example.com', label: '5-hour', left: 77, resetsAt: now + 3 * hour },
        { account: 'shop@example.com', label: 'Weekly', left: 61, resetsAt: now + 2 * day },
        { account: 'old@example.com', label: 'Weekly', left: 40, resetsAt: now + 4 * day },
        { account: 'duck@example.com', label: 'Weekly', left: 100, resetsAt: now + 3 * day },
        { account: 'expenses@example.com', label: 'Weekly', left: 0, resetsAt: now + 3 * day }
      ]
    },
    {
      provider: 'openai',
      name: 'Codex',
      reading: { left: 8, capacity: 100 },
      resetAt: now + 18 * hour,
      stale: false,
      activeAccounts: [],
      loggedOutAccounts: [],
      windows: [
        { account: 'expenses@example.com', label: 'Weekly', left: 8, resetsAt: now + 18 * hour }
      ]
    },
    {
      provider: 'opencode-go',
      name: 'Go',
      reading: { left: 65, capacity: 100 },
      resetAt: now + 10 * day,
      stale: false,
      activeAccounts: [],
      loggedOutAccounts: [],
      windows: [{ account: 'Go', label: 'Monthly', left: 65, resetsAt: now + 10 * day }]
    }
  ]
})

/** What a finished run's summary answers, by session. */
export type Answers = ReadonlyMap<string, string>

/**
 * Answers `fetch` like Vltra for the phone: the launcher list, the usage summary, the host's load
 * and who uses it (with the graph's range) when given, and the run summaries in `answers` (others 404). `requests` records every URL asked for.
 */
export const phoneFetch = (
  options: {
    readonly answers?: Answers
    readonly usage?: UsageSummary
    readonly list?: LauncherList
    /** The host's load; none: 503, as off Linux. */
    readonly host?: HostSummary | undefined
    /** Who uses the host (`/api/vltra/host/usage`); none: 404. */
    readonly hostUsage?: HostUsage | undefined
    /** The graph's range in `hostUsage`'s answer, by its `?range=` (a bad one: 400). */
    readonly hostHistory?: (range: HostRange) => HostHistory
  } = {}
) => {
  const requests: Array<string> = []

  const fetch = (input: RequestInfo | URL) => {
    const url = new URL(String(input), 'http://vltra.test')

    requests.push(url.pathname + url.search)

    if (url.pathname === '/api/vltra/launcher') {
      return Promise.resolve(Response.json(options.list ?? launcherList()))
    }

    if (url.pathname === '/api/vltra/usage') {
      return Promise.resolve(Response.json(options.usage ?? phoneUsage()))
    }

    if (url.pathname === '/api/vltra/host' && options.host !== undefined) {
      return Promise.resolve(Response.json(options.host))
    }

    if (url.pathname === '/api/vltra/host/usage' && options.hostUsage !== undefined) {
      const range = hostRangeParam(url.searchParams.get('range'))

      if (range === undefined) return Promise.resolve(new Response('{}', { status: 400 }))

      return Promise.resolve(
        Response.json({ ...options.hostUsage, history: options.hostHistory?.(range) })
      )
    }

    const summary = /^\/api\/vltra\/sessions\/([^/]+)\/summary$/.exec(url.pathname)
    const answer = summary === null ? undefined : options.answers?.get(summary[1] ?? '')

    if (summary !== null && answer !== undefined) {
      return Promise.resolve(
        Response.json({
          sessionID: summary[1],
          idle: Number(url.searchParams.get('idle')),
          answer
        })
      )
    }

    return Promise.resolve(new Response('{}', { status: 404 }))
  }

  vi.stubGlobal('fetch', fetch)

  return { requests }
}

/** A touch pointer event; jsdom has no `PointerEvent`, so a mouse event carries the fields. */
const touch = (type: string, clientX: number, clientY = 0) => {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX, clientY })

  Object.defineProperties(event, {
    pointerType: { value: 'touch' },
    pointerId: { value: 1 }
  })

  return event
}

/** A finger dragged `dx` across `element` (negative: left), then lifted. */
export const swipe = (element: Element, dx: number, dy = 0) => {
  fireEvent(element, touch('pointerdown', 300, 100))
  fireEvent(element, touch('pointermove', 300 + dx / 2, 100 + dy / 2))
  fireEvent(element, touch('pointermove', 300 + dx, 100 + dy))
  fireEvent(element, touch('pointerup', 300 + dx, 100 + dy))
}
