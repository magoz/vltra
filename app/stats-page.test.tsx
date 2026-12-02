import {
  act,
  cleanup,
  configure,
  fireEvent,
  render,
  screen,
  waitFor,
  within
} from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { bucketTitle } from '@/app/stats-format'
import { skeletonCards } from '@/app/stats-skeleton'
import { pressKey } from '@/app/testing/keys'
import { fakeActions, TestDashboard, testLocation } from '@/app/testing/dashboard-fixtures'
import type { NavCall } from '@/app/testing/dashboard-fixtures'
import { hour, vltraLive, now } from '@/app/testing/vltra-scenario'
import type { LiveVltra } from '@/lib/data/vltra/board'
import { sumStats } from '@/lib/data/vltra/stats'
import { HoursRead, HoursTooLong } from '@/lib/data/vltra/types'
import type { MergedPulls, PromptsByProject, StatsHours, StatsReport } from '@/lib/data/vltra/types'

const day = 24 * 60 * 60 * 1000

// The whole tab with every chart drawn (jsdom has no IntersectionObserver) takes over a second to
// show on a loaded host; the default 1s wait made the first reads flaky.
configure({ asyncUtilTimeout: 5000 })

const report: StatsReport = {
  from: now - 2 * day,
  to: now,
  unit: 'day',
  timezone: 'UTC',
  totals: {
    ...sumStats([]),
    prompts: 806,
    steps: 15_661,
    tokens: { input: 1000, output: 11_000, reasoning: 0, cacheRead: 4_000_000, cacheWrite: 0 },
    activity: { unit: 'day', active: 2, streak: 2 },
    toolTotals: { calls: 200, succeeded: 180, failed: 20, unfinished: 0 },
    tools: [{ name: 'shell', calls: 150, succeeded: 140, failed: 10, unfinished: 0 }],
    models: [
      {
        model: 'anthropic/claude#high',
        steps: 15_661,
        tokens: { input: 1000, output: 11_000, reasoning: 0, cacheRead: 4_000_000, cacheWrite: 0 }
      }
    ]
  },
  buckets: [0, 1].map(index => ({
    start: now - (2 - index) * day,
    end: now - (1 - index) * day,
    prompts: 403,
    steps: 7830,
    tokens: { input: 500, output: 5500, reasoning: 0, cacheRead: 2_000_000, cacheWrite: 0 },
    tools: { calls: 100, succeeded: 90, failed: 10, unfinished: 0 },
    models: []
  }))
}

/** Prompts on Tuesdays 14:00 UTC, 7 of them. */
const hours: StatsHours = HoursRead.make({
  from: report.from,
  to: report.to,
  timezone: 'UTC',
  hours: [{ start: Date.UTC(2026, 9, 6, 14), prompts: 7 }]
})

/** Prompts per day by project: vltra and box, the rest unlisted. */
const projects: PromptsByProject = {
  from: report.from,
  to: report.to,
  unit: 'day',
  timezone: 'UTC',
  buckets: report.buckets.map(bucket => ({
    start: bucket.start,
    end: bucket.end,
    prompts: bucket.prompts
  })),
  projects: [
    { projectID: 'prj_vltra', prompts: [300, 200] },
    { projectID: 'prj_box', prompts: [100, 3] }
  ]
}

/** Three PRs merged: two in vltra on the first day (one opened 2h before), one in 10x on the next. */
const merged: MergedPulls = {
  from: report.from,
  to: report.to,
  previous: 2,
  pulls: [
    { repo: 'magoz/vltra', number: 1, createdAt: now - 2 * day, mergedAt: now - 2 * day + 600_000 },
    {
      repo: 'magoz/vltra',
      number: 2,
      createdAt: now - 2 * day,
      mergedAt: now - 2 * day + 7_200_000
    },
    { repo: 'shhhlabs/10x', number: 3, createdAt: now - day, mergedAt: now - day + 600_000 }
  ]
}

/**
 * Answers `/api/vltra/stats` with `answer`, `.../hours` with `hoursAnswer` and `.../github` with
 * `githubAnswer`; everything else (usage, launcher) is not found.
 */
const statsFetch = (
  answer: () => Response,
  hoursAnswer = () => Response.json(hours),
  githubAnswer = () => Response.json(merged)
) =>
  vi.fn((input: RequestInfo | URL) => {
    const url = String(input)

    if (url.startsWith('/api/vltra/stats/hours')) return Promise.resolve(hoursAnswer())

    if (url.startsWith('/api/vltra/stats/github')) return Promise.resolve(githubAnswer())

    if (url.startsWith('/api/vltra/stats/projects')) return Promise.resolve(Response.json(projects))

    return Promise.resolve(
      url.startsWith('/api/vltra/stats?') ? answer() : new Response('{}', { status: 404 })
    )
  })

const statsUrls = (fetch: ReturnType<typeof statsFetch>) =>
  fetch.mock.calls
    .map(([input]) => String(input))
    .filter(url => url.startsWith('/api/vltra/stats?'))

const actions = fakeActions().actions

/** The dashboard on Stats with `live` (a new one: a live event). */
const dashboard = (live: LiveVltra, navigations: Array<NavCall> = []) => (
  <TestDashboard live={live} now={now} actions={actions} screen="stats" navigations={navigations} />
)

const renderStats = () => {
  const navigations: Array<NavCall> = []
  const { rerender } = render(dashboard(vltraLive(), navigations))

  return { navigations, rerender }
}

/** A tile's value and detail, by its label. */
const tileText = (label: string) => {
  const term = screen.getByText(label, { selector: 'dt' })

  return Array.from(term.parentElement?.querySelectorAll('dd') ?? [])
    .slice(0, 2)
    .map(detail => detail.firstElementChild?.textContent ?? detail.textContent)
}

/** `live` with one more session, marked done an hour ago (a copy of a done one). */
const withDoneSession = (live: LiveVltra): LiveVltra => {
  const done = live.rows.get('ses_handled')

  if (done === undefined) return live

  const row = { ...done, id: 'ses_done_now', idle: now - hour, handled: now - hour }

  return { ...live, rows: new Map([...live.rows, [row.id, row]]) }
}

/**
 * IntersectionObserver as the page sees it, nothing on screen until `intersectAll` brings every
 * observed element near.
 */
class FakeIntersectionObserver implements IntersectionObserver {
  static observers: Array<FakeIntersectionObserver> = []

  static options: Array<IntersectionObserverInit> = []

  readonly root: Element | Document | null
  readonly rootMargin: string
  readonly thresholds: ReadonlyArray<number> = [0]
  readonly #callback: IntersectionObserverCallback
  readonly #targets: Array<Element> = []

  constructor(callback: IntersectionObserverCallback, options: IntersectionObserverInit = {}) {
    this.#callback = callback
    this.root = options.root ?? null
    this.rootMargin = options.rootMargin ?? '0px'

    FakeIntersectionObserver.observers.push(this)
    FakeIntersectionObserver.options.push(options)
  }

  static intersectAll() {
    for (const observer of FakeIntersectionObserver.observers) observer.#intersect()
  }

  #intersect() {
    const box = DOMRectReadOnly.fromRect({ width: 600, height: 200 })

    const entries = this.#targets.map((target): IntersectionObserverEntry => ({
      target,
      isIntersecting: true,
      intersectionRatio: 1,
      boundingClientRect: box,
      intersectionRect: box,
      rootBounds: null,
      time: 0
    }))

    if (entries.length > 0) this.#callback(entries, this)
  }

  observe(target: Element) {
    this.#targets.push(target)
  }

  unobserve() {}

  disconnect() {
    this.#targets.length = 0
  }

  takeRecords() {
    return []
  }
}

/** Recharts measures its container, and jsdom has no layout: every chart is 600 × 200. */
class FixedResizeObserver {
  readonly #callback: ResizeObserverCallback

  constructor(callback: ResizeObserverCallback) {
    this.#callback = callback
  }

  observe(target: Element) {
    const contentRect = DOMRectReadOnly.fromRect({ width: 600, height: 200 })

    const entry: ResizeObserverEntry = {
      target,
      contentRect,
      borderBoxSize: [],
      contentBoxSize: [],
      devicePixelContentBoxSize: []
    }

    this.#callback([entry], this)
  }

  unobserve() {}

  disconnect() {}
}

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', FixedResizeObserver)
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  FakeIntersectionObserver.observers = []
  FakeIntersectionObserver.options = []
})

describe('stats tab', () => {
  it("loads the last 7 days in the browser's zone and shows the headline numbers", async () => {
    const fetch = statsFetch(() => Response.json(report))

    vi.stubGlobal('fetch', fetch)
    renderStats()

    const steps = await screen.findByText('Steps', { selector: 'dt' })

    expect(steps.nextElementSibling?.textContent).toBe('15.7K')
    expect(statsUrls(fetch)[0]).toMatch(/^\/api\/vltra\/stats\?tz=[\w%/]+$/)
    expect(screen.getByText('806')).toBeTruthy()
    expect(screen.getByText('10% failed')).toBeTruthy()
    expect(screen.getByRole('status', { name: 'Range shown' }).textContent).toBe(
      'Sep 21 – Sep 23 · by day'
    )

    const models = screen.getByRole('table', { name: 'Model' })

    expect(within(models).getByText('anthropic/claude#high')).toBeTruthy()

    // The tools table: calls and failures (a median cannot be summed from buckets).
    const tools = screen.getByRole('table', { name: 'Tool' })

    expect(
      within(tools)
        .getAllByRole('columnheader')
        .map(cell => cell.textContent)
    ).toEqual(['Tool', 'calls', 'failed'])

    // Done: three sessions marked done in the range; eleven started in it.
    expect(tileText('Done')).toEqual(['3', '11 started'])
    expect(tileText('Active days')).toEqual(['2', '2d streak'])
  })

  it('counts active weeks for ranges by the week', async () => {
    const weekly: StatsReport = {
      ...report,
      unit: 'week',
      totals: { ...report.totals, activity: { unit: 'week', active: 3, streak: 2 } }
    }

    vi.stubGlobal(
      'fetch',
      statsFetch(() => Response.json(weekly))
    )
    renderStats()

    await screen.findByText('Active weeks', { selector: 'dt' })

    expect(tileText('Active weeks')).toEqual(['3', '2w streak'])
    expect(screen.queryByText('Active days', { selector: 'dt' })).toBeNull()
  })

  it('keeps the charts as they are on live events, until the next data refresh', async () => {
    vi.stubGlobal(
      'fetch',
      statsFetch(() => Response.json(report))
    )

    const { rerender } = renderStats()

    await screen.findByText('Steps', { selector: 'dt' })

    expect(tileText('Done')[0]).toBe('3')

    const calendar = screen.getByRole('region', { name: 'Last year' })

    const days = () =>
      within(calendar)
        .getAllByLabelText(/: \d+$/)
        .map(cell => cell.getAttribute('aria-label'))

    const before = days()

    // A session marked done an hour ago arrives with a live event.
    rerender(dashboard(withDoneSession(vltraLive())))

    expect(tileText('Done')[0]).toBe('3')
    expect(days()).toEqual(before)

    // The page comes back to the front: the reads refresh, and the charts take the live vltra.
    fireEvent(document, new Event('visibilitychange'))

    await waitFor(() => expect(tileText('Done')[0]).toBe('4'))
    expect(days()).not.toEqual(before)
  })

  it('draws the cards past the first row once they near the screen', async () => {
    vi.stubGlobal('IntersectionObserver', FakeIntersectionObserver)
    vi.stubGlobal(
      'fetch',
      statsFetch(() => Response.json(report))
    )
    renderStats()

    await screen.findByText('Steps', { selector: 'dt' })

    // The first row at once, the rest as the skeleton draws it.
    const prompts = screen.getByRole('region', { name: 'Prompts' })

    expect(await within(prompts).findByRole('list', { name: 'Legend' })).toBeTruthy()

    const tools = screen.getByRole('region', { name: 'Tools' })

    expect(within(tools).queryByRole('table', { name: 'Tool' })).toBeNull()
    expect(FakeIntersectionObserver.options.at(-1)?.rootMargin).toBe('600px 0px')

    act(() => FakeIntersectionObserver.intersectAll())

    expect(within(tools).getByRole('table', { name: 'Tool' })).toBeTruthy()
  })

  it('switches the range in place: a preset, the [ ] keys, then custom days', async () => {
    const fetch = statsFetch(() => Response.json(report))

    vi.stubGlobal('fetch', fetch)

    const { navigations } = renderStats()

    fireEvent.click(await screen.findByRole('button', { name: '30d' }))

    expect(testLocation()).toBe('/?view=stats&range=30d')
    await waitFor(() => expect(statsUrls(fetch).at(-1)).toContain('range=30d'))

    pressKey(']')
    expect(testLocation()).toBe('/?view=stats&range=90d')

    fireEvent.click(screen.getByRole('button', { name: 'Custom' }))
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-09-01' } })

    expect(navigations.at(-1)).toMatchObject({ kind: 'period' })
    expect(testLocation()).toMatch(/^\/\?view=stats&from=2026-09-01&to=\d{4}-\d{2}-\d{2}$/)

    // Back to another tab drops the range.
    pressKey('a')
    expect(testLocation()).toBe('/')
  })

  it("asks OpenCode for the filter's project", async () => {
    const fetch = statsFetch(() => Response.json(report))

    vi.stubGlobal('fetch', fetch)
    renderStats()

    fireEvent.click(await screen.findByRole('combobox', { name: 'Project' }))
    fireEvent.click(await screen.findByRole('option', { name: 'vltra' }))

    await waitFor(() => expect(statsUrls(fetch).at(-1)).toContain('project=prj_vltra'))
    expect(testLocation()).toBe('/?view=stats&project=prj_vltra')
  })

  it("says why it has nothing to show when OpenCode's stats fail", async () => {
    vi.stubGlobal(
      'fetch',
      statsFetch(() => Response.json({ error: 'OpenCode is not reachable' }, { status: 503 }))
    )
    renderStats()

    expect(await screen.findByText('OpenCode is not reachable')).toBeTruthy()
  })

  it('shows prompts by weekday and hour, else sessions started past 31 days', async () => {
    vi.stubGlobal(
      'fetch',
      statsFetch(() => Response.json(report))
    )
    renderStats()

    const prompts = await screen.findByRole('table', { name: 'prompts by weekday and hour' })

    expect(within(prompts).getByLabelText('Tue 14:00: 7')).toBeTruthy()
    expect(within(prompts).getByLabelText('Mon 14:00: 0')).toBeTruthy()

    cleanup()
    vi.stubGlobal(
      'fetch',
      statsFetch(
        () => Response.json(report),
        () => Response.json(HoursTooLong.make({}))
      )
    )
    renderStats()

    expect(
      await screen.findByRole('table', { name: 'sessions started by weekday and hour' })
    ).toBeTruthy()
  })

  it('splits the Prompts bars by project', async () => {
    vi.stubGlobal(
      'fetch',
      statsFetch(() => Response.json(report))
    )
    renderStats()

    const prompts = await screen.findByRole('region', { name: 'Prompts' })
    const legend = await within(prompts).findByRole('list', { name: 'Legend' })

    expect(
      within(legend)
        .getAllByRole('listitem')
        .map(item => item.textContent)
    ).toEqual(['vltra', 'box', 'rest'])
  })

  it('shows your merged PRs: the tile, by repo, time to merge, every project', async () => {
    const fetch = statsFetch(() => Response.json(report))

    vi.stubGlobal('fetch', fetch)
    renderStats()

    const label = await screen.findByText('PRs merged', { selector: 'dt' })
    const tile = label.parentElement ?? label

    await waitFor(() => expect(within(tile).getByText('3')).toBeTruthy())
    expect(within(tile).getByText('2 repos')).toBeTruthy()
    expect(within(tile).getByText('+50%')).toBeTruthy()

    const card = screen.getByRole('region', { name: 'PRs merged' })
    const legend = await within(card).findByRole('list', { name: 'Legend' })

    expect(
      within(legend)
        .getAllByRole('listitem')
        .map(item => item.textContent)
    ).toEqual(['vltra', '10x'])

    const times = screen.getByRole('region', { name: 'Time to merge' })

    expect(within(times).getByText('your PRs, opened → merged · median 10m')).toBeTruthy()

    const urls = fetch.mock.calls
      .map(([input]) => String(input))
      .filter(url => url.startsWith('/api/vltra/stats/github'))

    expect(urls[0]).toMatch(/^\/api\/vltra\/stats\/github\?tz=[\w%/]+$/)

    // The project filter leaves GitHub alone.
    fireEvent.click(screen.getByRole('combobox', { name: 'Project' }))
    fireEvent.click(await screen.findByRole('option', { name: 'vltra' }))

    await waitFor(() => expect(statsUrls(fetch).at(-1)).toContain('project=prj_vltra'))
    expect(
      fetch.mock.calls
        .map(([input]) => String(input))
        .some(url => url.startsWith('/api/vltra/stats/github') && url.includes('project='))
    ).toBe(false)
  })

  it('says, muted, why GitHub has nothing; the rest shows', async () => {
    vi.stubGlobal(
      'fetch',
      statsFetch(
        () => Response.json(report),
        () => Response.json(hours),
        () => Response.json({ error: 'gh is not signed in' }, { status: 503 })
      )
    )
    renderStats()

    const label = await screen.findByText('PRs merged', { selector: 'dt' })

    await waitFor(() =>
      expect(within(label.parentElement ?? label).getByText('gh is not signed in')).toBeTruthy()
    )

    const card = screen.getByRole('region', { name: 'PRs merged' })
    const note = within(card).getByText('gh is not signed in')

    expect(note.className).toContain('text-muted-foreground')
    expect(screen.getByText('806')).toBeTruthy()
  })

  it('switches the year calendar to merges, read for its own days', async () => {
    const fetch = statsFetch(() => Response.json(report))

    vi.stubGlobal('fetch', fetch)
    renderStats()

    const calendar = await screen.findByRole('region', { name: 'Last year' })

    expect(within(calendar).getByRole('table', { name: 'done per day, last year' })).toBeTruthy()

    fireEvent.click(within(calendar).getByRole('button', { name: 'merges' }))

    const merges = await within(calendar).findByRole('table', {
      name: 'merged per day, last year'
    })

    expect(within(merges).getAllByLabelText(/: 2$/)).toHaveLength(1)
    expect(within(calendar).getByText('your PRs merged per day, whatever the range')).toBeTruthy()
    expect(
      fetch.mock.calls.some(([input]) =>
        /^\/api\/vltra\/stats\/github\?from=\d{4}-\d{2}-\d{2}&to=\d{4}-\d{2}-\d{2}&tz=/.test(
          String(input)
        )
      )
    ).toBe(true)
  })

  it('shows a heatmap cell on hover', async () => {
    vi.stubGlobal(
      'fetch',
      statsFetch(() => Response.json(report))
    )
    renderStats()

    const prompts = await screen.findByRole('table', { name: 'prompts by weekday and hour' })

    fireEvent.mouseOver(within(prompts).getByLabelText('Tue 14:00: 7'))

    expect(screen.getByRole('tooltip').textContent).toBe('Tue 14:00–15:00 · 7 prompts')

    fireEvent.mouseLeave(prompts.parentElement ?? prompts)

    expect(screen.queryByRole('tooltip')).toBeNull()
  })

  it("names a tile's bar and value on hover", async () => {
    vi.stubGlobal(
      'fetch',
      statsFetch(() => Response.json(report))
    )
    renderStats()

    const steps = await screen.findByText('Steps', { selector: 'dt' })
    const tile = steps.parentElement ?? steps
    const line = tile.querySelector('svg')?.parentElement

    if (line === null || line === undefined) return expect.unreachable('a sparkline')

    // jsdom has no layout: every box is at 0 and 0 wide, so the pointer picks the first bar.
    fireEvent.mouseMove(line, { clientX: 0 })

    expect(within(tile).getByRole('tooltip').textContent).toBe(
      `${bucketTitle(report.buckets[0]?.start ?? 0, 'day', 'UTC')} · 7.8K`
    )

    fireEvent.mouseLeave(line)

    expect(within(tile).queryByRole('tooltip')).toBeNull()
  })

  it('shows the same cards, in order, while loading as once loaded', async () => {
    let answer: (response: Response) => void = () => undefined

    // The report waits until the skeleton has been checked; the other reads are not found.
    const pending = new Promise<Response>(resolve => {
      answer = resolve
    })

    vi.stubGlobal(
      'fetch',
      vi.fn((input: RequestInfo | URL) =>
        String(input).startsWith('/api/vltra/stats?')
          ? pending
          : Promise.resolve(new Response('{}', { status: 404 }))
      )
    )

    renderStats()

    const cardTitles = () =>
      Array.from(document.querySelectorAll('main section[aria-label]'), section =>
        section.getAttribute('aria-label')
      )

    const skeleton = await screen.findByLabelText('Loading stats')

    expect(skeleton.querySelectorAll('section[aria-label]')).toHaveLength(skeletonCards.length)
    expect(cardTitles()).toEqual(skeletonCards.map(card => card.title))

    answer(Response.json(report))

    await screen.findByText('Steps', { selector: 'dt' })

    expect(screen.queryByLabelText('Loading stats')).toBeNull()
    expect(cardTitles()).toEqual(skeletonCards.map(card => card.title))
  })
})
