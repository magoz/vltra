import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { HostLoad } from '@/app/host-load'
import {
  fakeActions,
  TestDashboard,
  testLocation,
  WithVltra
} from '@/app/testing/dashboard-fixtures'
import { clockText } from '@/app/host-view'
import {
  busyHost,
  busyUsage,
  crowdedUsage,
  hostHistoryUntil,
  neighbourStallHost,
  quietHost,
  swappingHost
} from '@/app/testing/host-fixtures'
import { phoneFetch } from '@/app/testing/phone'
import { now, vltraLive } from '@/app/testing/vltra-scenario'
import type { HostSummary, HostUsage } from '@/lib/data/vltra/types'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  window.localStorage.clear()
})

/** 13:22:30 on the design's day. */
const clock = Date.UTC(2026, 11, 2, 13, 22, 30)

/** `busyUsage` with its first track the scenario's busy session. */
const sessionUsage: HostUsage = {
  ...busyUsage,
  groups: busyUsage.groups.map((group, index) =>
    index === 0 ? { ...group, session: { id: 'ses_busy', title: 'Model checking' } } : group
  )
}

const renderLoad = (host: HostSummary) =>
  render(
    <WithVltra actions={fakeActions().actions} now={clock}>
      <HostLoad host={host} />
    </WithVltra>
  )

const line = () => screen.getByLabelText('Host load')

/** A row's cells in the panel's columns, as text. */
const cells = (row: Element | null) => Array.from(row?.children ?? [], cell => cell.textContent)

describe('host load (desktop header)', () => {
  it('reads CPU and RAM in ink on a quiet day', () => {
    renderLoad(quietHost)

    expect(line().textContent).toBe('CPU 41% · RAM 39%')
    expect(line().querySelector('.text-destructive')).toBeNull()
  })

  it('names swap instead of RAM, in red, while OpenCode stalls on memory', () => {
    renderLoad(swappingHost)

    expect(line().textContent).toBe('CPU 93% · swap 79%')
    expect(within(line()).getByText('79%').closest('.text-destructive')?.textContent).toBe(
      'swap 79%'
    )
    expect(within(line()).getByText('93%').closest('.text-destructive')).toBeNull()
  })

  it('keeps RAM in ink while another job stalls alone; the panel says nothing of it', async () => {
    phoneFetch({ hostUsage: busyUsage })
    renderLoad(neighbourStallHost)

    expect(line().textContent).toBe('CPU 35% · RAM 39%')
    expect(line().querySelector('.text-destructive')).toBeNull()

    fireEvent.focus(within(line()).getByRole('button'))

    const resources = await screen.findByRole('region', { name: 'Resources' })

    expect(within(resources).queryByText(/unaffected|waits on memory/)).toBeNull()
    expect(resources.querySelector('.text-destructive')).toBeNull()
  })

  it('turns CPU red once the 1-minute load reaches the cores', () => {
    renderLoad({ ...quietHost, load: { one: 33, five: 30, fifteen: 20 } })

    expect(within(line()).getByText('103%').closest('.text-destructive')?.textContent).toBe(
      'CPU 103%'
    )
  })

  it('opens panel B on focus: bars by kind, who, services, leftovers, the last 10 minutes', async () => {
    const fetched = phoneFetch({
      hostUsage: busyUsage,
      hostHistory: range => hostHistoryUntil(clock, undefined, range)
    })

    renderLoad(busyHost)

    fireEvent.focus(within(line()).getByRole('button'))

    const resources = await screen.findByRole('region', { name: 'Resources' })
    const panel = resources.closest<HTMLElement>('[data-slot="tooltip-content"]')

    if (panel === null) throw new Error('no panel')

    // The name, then uptime and the disk (its figures on hover); cores and RAM are the bars'.
    const facts = within(panel).getByText('box').nextElementSibling

    expect(facts?.textContent).toBe('up 32 days · disk 72%')
    expect(within(panel).getByText('disk 72%').getAttribute('title')).toBe('115 / 160 GB used')
    expect(within(panel).queryByText(/cores · \d+ GB|disk 72% ·/)).toBeNull()

    // Each block's title row: its label, then its one figure, the value in ink.
    const [cpuTitle, memoryTitle] = Array.from(
      resources.querySelectorAll('p:first-child'),
      row => row.textContent
    )

    await waitFor(() =>
      expect(within(resources).getByText('29').className).toContain('text-foreground')
    )
    expect(cpuTitle).toBe('CPU29 of 32 cores · load 163%')
    expect(within(resources).getByText('load 163%').className).toContain('text-destructive')
    expect(memoryTitle).toBe('Memory34 of 62 GB · 13 in swap')

    const tones = (name: string) =>
      Array.from(within(resources).getByRole('img', { name }).children, part =>
        part.getAttribute('data-tone')
      )

    expect(tones('CPU by kind')).toEqual(['1', '2', '3', '4', '5', 'empty', 'over'])
    expect(
      within(resources).getByRole('img', { name: 'CPU by kind' }).lastElementChild?.className
    ).toContain('bg-destructive')
    // Each bar's legend on one line: three kinds (a swatch in the part's tone, the kind and its
    // figure), then how many more; every kind on hover.
    const [cpuLegend, memoryLegend] = Array.from(resources.querySelectorAll('p[title]'))

    expect(cpuLegend?.textContent).toBe('model checks 22tests 5.3services 1.0+2')
    expect(cpuLegend?.firstElementChild?.className).toContain('truncate')
    expect(cpuLegend?.getAttribute('title')).toBe(
      'model checks 22 · tests 5.3 · services 1.0 · databases 0.3 · other 0.4'
    )
    expect(tones('Memory by kind')).toEqual(['1', '2', '3', '4', '5', 'empty'])
    expect(memoryLegend?.textContent).toBe('model checks 6.8 GBdatabases 6.7 GBtests 5.6 GB+2')

    const who = within(panel).getByRole('list', { name: 'Who' })
    const effect = within(who).getByRole('listitem', { name: 'EFFECT UI: feat/effect-ui-port' })

    const link = within(effect).getByRole('link', { name: 'EFFECT UI: feat/effect-ui-port' })

    expect(link.getAttribute('href')).toBe('/?session=ses_effect')
    // Never underlined, on hover or focus; the keyboard's focus shows a ring.
    expect(link.className.split(' ').filter(name => name.includes('underline'))).toEqual([
      'no-underline'
    ])
    expect(link.className).toContain('focus-visible:ring-[3px]')
    // Totals in the columns, no units: the header row names them once.
    expect(cells(effect.querySelector('p'))).toEqual([
      'EFFECT UI: feat/effect-ui-port',
      '26',
      '12',
      ''
    ])
    expect(within(effect).getByText('o-o · 3 sessions working · 2 commands')).toBeTruthy()
    // Command rows: tag, command, subagent and branch in the name cell; cores, GB, age.
    expect(within(effect).getAllByRole('listitem').map(cells)).toEqual([
      [
        'model checkpnpm models:check · String-width agenttooling/string-width-final',
        '21',
        '6.1',
        '12m'
      ],
      [
        'e2epnpm test:e2e + 4 Chromes · Test-speed agentfeat/native-session-runtime-effect-ui',
        '5.3',
        '5.6',
        '3m'
      ]
    ])
    // The exact figure on hover.
    expect(within(effect).getByText('6.1').getAttribute('title')).toBe('6.1 GB')

    // One header row over the columns, at the top of the scrolling middle.
    const middle = who.parentElement

    expect(cells(middle?.firstElementChild?.firstElementChild ?? null)).toEqual([
      '',
      'Cores',
      'RAM',
      'Age'
    ])
    expect(middle?.firstElementChild?.className).toContain('sticky')
    // `RAM` twice: the column head (no unit in the cells) and the graph's gutter.
    expect(within(panel).getAllByText('RAM')).toHaveLength(2)

    // Every row shares one column template, so figures line up across groups and sections.
    const templates = new Set(
      Array.from(middle?.querySelectorAll('.grid') ?? [], row =>
        row.className.split(' ').find(name => name.startsWith('grid-cols-'))
      )
    )

    expect(templates).toEqual(new Set(['grid-cols-[minmax(0,1fr)_2.5rem_2rem_2rem]']))

    const lost = within(who).getByRole('listitem', { name: 'Lost send ack (agent)' })

    expect(cells(lost.querySelector('p:first-child'))).toEqual([
      'Lost send ack (agent)',
      '1.0',
      '0.7',
      ''
    ])
    expect(cells(lost.querySelector('p:last-child'))).toEqual([
      'o-o · fix/lost-send-ack · pnpm models:chart',
      '',
      '',
      '1m'
    ])

    const services = within(panel).getByRole('region', { name: 'Services' })

    expect(services.className).toContain('text-muted-foreground')
    // Its totals, then one row per service, cores and GB in the shared columns.
    expect(cells(services.querySelector('p'))).toEqual(['Services', '1.4', '10', ''])
    expect(Array.from(services.querySelectorAll('li'), cells)).toEqual([
      ['OpenCode', '0.8', '1.9', ''],
      ['Vltra', '0.2', '1.1', ''],
      ['Test databases ×7 · idle, kept warm', '0.3', '6.7', ''],
      ['System services ×30 · Caddy, Tailscale, Docker…', '0.1', '0.4', '']
    ])

    // Leftovers are one narrow line after the graph: a rough figure, a cell per GB, the list on hover.
    const cleanup = within(panel).getByLabelText('Cleanup')

    expect(cleanup.textContent).toBe('<1 GB to clean up1 leftover')
    expect(cleanup.getAttribute('title')).toBe(
      'next dev in legendary-10x · feat/downstream-todos-decisions, 6h, 0.5 GB'
    )
    expect(cleanup.previousElementSibling?.getAttribute('aria-label')).toBe('Last 10 min')

    // 10 minutes by default (no choice stored).
    const range = within(panel).getByRole('region', { name: 'Last 10 min' })
    const bars = within(range).getByRole('img', { name: 'CPU by 10 s' })

    expect(bars.querySelectorAll('i')).toHaveLength(60)
    expect(bars.querySelectorAll('i[data-over="true"]')).toHaveLength(13)
    // Spikes named in a band of their own above the bars, never over them or the core line.
    const spike = within(range).getByText(`${clockText(clock - 100_000)}:50 models:check, 21 cores`)

    expect(bars.contains(spike)).toBe(false)
    expect(spike.parentElement?.nextElementSibling?.nextElementSibling).toBe(bars)
    // A hairline ties it to its bar: from the bar's centre up to the middle of the label's line.
    const lines = bars.querySelectorAll<HTMLElement>('[data-spike-line]')

    expect(lines).toHaveLength(1)
    expect(Number.parseFloat(lines[0]?.style.top ?? '0')).toBeLessThan(0)
    expect(spike.style.right).toBe(
      `calc(${100 - Number.parseFloat(lines[0]?.style.left ?? '0')}% + 5px)`
    )
    expect(
      within(range)
        .getByRole('img', { name: 'Memory by 10 s' })
        .querySelectorAll('i[data-stalled="true"]')
    ).toHaveLength(1)
    expect(within(range).queryByText(/^since/)).toBeNull()
    // Each chart is named in the gutter, no figures: the bars' title rows have them.
    expect(within(range).getByText('CPU')).toBeTruthy()
    expect(within(range).getByText('RAM')).toBeTruthy()
    expect(within(range).queryByText(/ of /)).toBeNull()
    expect(within(range).getByText(clockText(clock))).toBeTruthy()
    expect(fetched.requests).toContain('/api/vltra/host/usage?range=10m')
  })

  it('shows five groups on hover, then how many more', async () => {
    phoneFetch({ hostUsage: crowdedUsage(5) })
    renderLoad(busyHost)

    fireEvent.focus(within(line()).getByRole('button'))

    const who = await screen.findByRole('list', { name: 'Who' })

    expect(within(who).getAllByRole('listitem', { name: /./ })).toHaveLength(5)
    expect(screen.getByText('2 more')).toBeTruthy()
  })

  it('pins the bars on top and the hour at the foot; only the middle scrolls, at 70% of the window', async () => {
    phoneFetch({
      hostUsage: crowdedUsage(5),
      hostHistory: range => hostHistoryUntil(clock, undefined, range)
    })
    renderLoad(busyHost)

    fireEvent.focus(within(line()).getByRole('button'))

    const who = await screen.findByRole('list', { name: 'Who' })
    const panel = who.closest<HTMLElement>('[data-slot="tooltip-content"]')
    const middle = who.parentElement

    if (panel === null || middle === null) throw new Error('no panel')

    expect(panel.className).toContain('max-h-[min(70vh,var(--available-height))]')
    expect(middle.className).toContain('overflow-y-auto')
    expect(middle.contains(screen.getByRole('region', { name: 'Services' }))).toBe(true)
    expect(middle.contains(screen.getByRole('region', { name: 'Resources' }))).toBe(false)
    expect(middle.contains(screen.getByRole('region', { name: 'Last 10 min' }))).toBe(false)

    // The column heads stay on top; a hairline under them once the middle scrolls.
    const heads = middle.firstElementChild

    expect(heads?.className).toContain('border-transparent')

    middle.scrollTop = 40
    fireEvent.scroll(middle)

    expect(heads?.className).toContain('border-hairline')
  })

  it('folds idle groups (under a twentieth of a core) into one line after the busy ones', async () => {
    const [leftover] = busyUsage.leftovers

    if (leftover === undefined) throw new Error('no leftover')

    phoneFetch({
      hostUsage: {
        ...busyUsage,
        groups: [
          ...busyUsage.groups,
          {
            session: { id: 'ses_invest', title: 'Investor portal for invest.duck.tech' },
            repo: 'invest',
            working: 1,
            cores: 0,
            memory: 2 * 2 ** 30,
            commands: [{ ...leftover, command: 'pnpm dev', memory: 2 * 2 ** 30 }]
          },
          {
            repo: 'o-o',
            branch: 'feat/x',
            directory: '/home/me/dev/repos/o-o-feat-x',
            working: 0,
            cores: 0.01,
            memory: 0.1 * 2 ** 30,
            commands: [{ ...leftover, kind: 'browser', command: 'chrome', memory: 0.1 * 2 ** 30 }]
          }
        ]
      }
    })
    renderLoad(busyHost)

    fireEvent.focus(within(line()).getByRole('button'))

    const who = await screen.findByRole('list', { name: 'Who' })
    const idle = screen.getByLabelText('Idle')

    expect(within(who).getAllByRole('listitem', { name: /./ })).toHaveLength(2)
    expect(who.nextElementSibling).toBe(idle)
    // One row each, its GB in the column.
    expect(Array.from(idle.querySelectorAll('li'), cells)).toEqual([
      ['invest pnpm dev', '', '2.0', ''],
      ['o-o chrome', '', '0.1', '']
    ])
    expect(idle.className).toContain('text-muted-foreground')
    expect(within(idle).getByRole('link', { name: 'invest pnpm dev' }).getAttribute('href')).toBe(
      '/?session=ses_invest'
    )
    expect(idle.nextElementSibling?.getAttribute('aria-label')).toBe('Services')
  })

  it('folds a group using next to nothing into the idle line; leftovers add up', async () => {
    const [leftover] = busyUsage.leftovers

    if (leftover === undefined) throw new Error('no leftover')

    phoneFetch({
      hostUsage: {
        ...busyUsage,
        groups: [
          ...busyUsage.groups,
          { directory: '/tmp/idle', working: 0, cores: 0, memory: 2 ** 20, commands: [] }
        ],
        leftovers: [1, 2, 3, 4].map(index => ({ ...leftover, directory: `/tmp/left-${index}` }))
      }
    })
    renderLoad(busyHost)

    fireEvent.focus(within(line()).getByRole('button'))

    const who = await screen.findByRole('list', { name: 'Who' })

    expect(within(who).queryByRole('listitem', { name: '/tmp/idle' })).toBeNull()
    expect(who.nextElementSibling?.textContent).toBe('Idleidle0.0')

    const cleanup = screen.getByLabelText('Cleanup')

    expect(cleanup.textContent).toBe('~2 GB to clean up4 leftovers')
    expect(cleanup.querySelectorAll('i')).toHaveLength(2)
  })

  it('draws a short hour right-aligned, since when, by the label', async () => {
    // A choice stored before 10 minutes became the default holds.
    window.localStorage.setItem('vltra.host.range', '1h')
    phoneFetch({ hostUsage: busyUsage, hostHistory: range => hostHistoryUntil(clock, 20, range) })
    renderLoad(busyHost)

    fireEvent.focus(within(line()).getByRole('button'))

    const hour = await screen.findByRole('region', { name: 'Last hour' })
    const bars = Array.from(within(hour).getByRole('img', { name: 'CPU by minute' }).children)

    expect(bars.slice(0, 40).every(bar => bar.getAttribute('style') === 'height: 0px;')).toBe(true)
    expect(bars[59]?.getAttribute('style')).not.toBe('height: 0px;')
    expect(
      within(hour).getByText(`since ${clockText(hostHistoryUntil(clock, 20).since)}`)
    ).toBeTruthy()
  })

  it('says while who is read or unavailable, with no graph', async () => {
    phoneFetch()
    renderLoad(busyHost)

    fireEvent.focus(within(line()).getByRole('button'))

    expect(await screen.findByText('Reading…')).toBeTruthy()
    await screen.findByText('Unavailable')
    expect(screen.queryByRole('group', { name: 'Range' })).toBeNull()
  })
})

describe('the graph range', () => {
  /** The panel opened on a host answering each range with 60 buckets of it. */
  const openPanel = () => {
    const fetched = phoneFetch({
      hostUsage: busyUsage,
      hostHistory: range => hostHistoryUntil(clock, undefined, range)
    })

    renderLoad(busyHost)
    fireEvent.focus(within(line()).getByRole('button'))

    return fetched
  }

  const choices = () =>
    within(screen.getByRole('group', { name: 'Range' }))
      .getAllByRole('button')
      .map(
        button =>
          `${button.textContent ?? ''}${button.getAttribute('aria-pressed') === 'true' ? '*' : ''}`
      )

  it('shows 10 minutes first; the picker on its label row, the chosen one in ink', async () => {
    const fetched = openPanel()
    const range = await screen.findByRole('region', { name: 'Last 10 min' })
    const picker = within(range).getByRole('group', { name: 'Range' })

    expect(choices()).toEqual(['10m*', '30m', '1h', '24h'])
    expect(picker.textContent).toBe('10m·30m·1h·24h')
    expect(picker.className).toContain('uppercase')
    expect(picker.parentElement?.firstElementChild?.textContent).toBe('Last 10 min')
    expect(within(picker).getByRole('button', { name: '10m' }).className).toContain(
      'text-foreground'
    )
    expect(within(picker).getByRole('button', { name: '1h' }).className).not.toContain(
      'text-foreground '
    )
    expect(fetched.requests).toContain('/api/vltra/host/usage?range=10m')
    expect(fetched.requests).not.toContain('/api/vltra/host/usage?range=1h')
  })

  it('keeps a choice stored before 10 minutes became the default', async () => {
    window.localStorage.setItem('vltra.host.range', '1h')

    const fetched = openPanel()
    const hour = await screen.findByRole('region', { name: 'Last hour' })

    expect(within(hour).getByRole('img', { name: 'CPU by minute' })).toBeTruthy()
    expect(
      within(hour).getByText(`${clockText(clock - 10 * 60_000)} models:check, 21 cores`)
    ).toBeTruthy()
    expect(choices()).toEqual(['10m', '30m', '1h*', '24h'])
    expect(fetched.requests).toContain('/api/vltra/host/usage?range=1h')
    expect(fetched.requests).not.toContain('/api/vltra/host/usage?range=10m')
  })

  it('switches to 24 hours of 48 half-hours: spikes to the minute, start, middle and now, remembered', async () => {
    const fetched = openPanel()

    fireEvent.click(await screen.findByRole('button', { name: '24h' }))

    const range = await screen.findByRole('region', { name: 'Last 24 hours' })
    const bars = within(range).getByRole('img', { name: 'CPU by 30 min' })
    const halfHour = 30 * 60_000
    // 13:22:30: the current half-hour is 13:00's, the axis starts 47 before it.
    const last = Date.UTC(2026, 11, 2, 13)

    expect(bars.querySelectorAll('i')).toHaveLength(48)
    expect(bars.querySelectorAll('i[data-over="true"]')).toHaveLength(13)
    expect(within(range).getByRole('img', { name: 'Memory by 30 min' })).toBeTruthy()
    expect(
      within(range).getByText(`${clockText(last - 10 * halfHour)} models:check, 21 cores`)
    ).toBeTruthy()

    const axis = within(range).getByText(clockText(clock)).parentElement

    expect(Array.from(axis?.children ?? [], item => item.textContent)).toEqual([
      clockText(last - 47 * halfHour),
      clockText(last - 23 * halfHour),
      clockText(clock)
    ])
    expect(within(range).queryByText(/^since/)).toBeNull()
    expect(choices()).toEqual(['10m', '30m', '1h', '24h*'])
    expect(fetched.requests).toContain('/api/vltra/host/usage?range=24h')
    expect(window.localStorage.getItem('vltra.host.range')).toBe('24h')

    // Opened again (a new page): the choice holds, and is what is asked for.
    cleanup()

    const again = openPanel()

    expect(await screen.findByRole('region', { name: 'Last 24 hours' })).toBeTruthy()
    expect(again.requests).toContain('/api/vltra/host/usage?range=24h')
    expect(again.requests).not.toContain('/api/vltra/host/usage?range=10m')
  })

  it('says since when, without a date, for a day only partly sampled', async () => {
    window.localStorage.setItem('vltra.host.range', '24h')
    phoneFetch({ hostUsage: busyUsage, hostHistory: range => hostHistoryUntil(clock, 10, range) })
    renderLoad(busyHost)
    fireEvent.focus(within(line()).getByRole('button'))

    const range = await screen.findByRole('region', { name: 'Last 24 hours' })
    const since = hostHistoryUntil(clock, 10, '24h').since

    expect(within(range).getByText(`since ${clockText(since)}`).textContent).toMatch(
      /^since \d\d:\d\d$/
    )
  })

  it('keeps the choice in memory where storage is refused', async () => {
    const refused = () => {
      throw new Error('SecurityError')
    }

    vi.stubGlobal('localStorage', { getItem: refused, setItem: refused, removeItem: refused })
    openPanel()

    fireEvent.click(await screen.findByRole('button', { name: '30m' }))

    const range = await screen.findByRole('region', { name: 'Last 30 min' })

    expect(within(range).getByRole('img', { name: 'CPU by 30 s' })).toBeTruthy()
    expect(choices()).toEqual(['10m', '30m*', '1h', '24h'])
  })
})

describe('host load in the dashboard', () => {
  it('sits after the usage line and a hairline; a session link opens the session', async () => {
    phoneFetch({ host: swappingHost, hostUsage: sessionUsage })

    render(<TestDashboard live={vltraLive()} now={now} actions={fakeActions().actions} />)

    const header = screen.getByRole('banner')
    const load = await within(header).findByLabelText('Host load')
    const usage = await within(header).findByLabelText('Usage left')

    expect(usage.compareDocumentPosition(load) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(usage.nextElementSibling?.getAttribute('aria-hidden')).toBe('true')

    fireEvent.focus(within(load).getByRole('button'))
    fireEvent.click(await screen.findByRole('link', { name: /Model checking/ }))

    await waitFor(() => expect(testLocation()).toContain('session=ses_busy'))
  })

  it('stays out of the header off Linux (the summary answers 503)', async () => {
    const fetched = phoneFetch()

    render(<TestDashboard live={vltraLive()} now={now} actions={fakeActions().actions} />)

    await waitFor(() => expect(fetched.requests).toContain('/api/vltra/host'))

    expect(screen.queryByLabelText('Host load')).toBeNull()
  })
})
