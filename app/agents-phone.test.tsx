import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { vi } from 'vitest'
import { fakeActions, TestDashboard, testLocation } from '@/app/testing/dashboard-fixtures'
import {
  crowdedUsage,
  hostHistoryUntil,
  neighbourStallHost,
  quietHost,
  swappingHost
} from '@/app/testing/host-fixtures'
import { phoneFetch, stubPhone, swipe } from '@/app/testing/phone'
import type { Answers } from '@/app/testing/phone'
import { hour, now, vltraLive } from '@/app/testing/vltra-scenario'
import { defaultWakeTime, presetText, snoozePresets } from '@/app/snooze-time'
import { swipeDistance } from '@/app/use-swipe'
import type { LiveVltra } from '@/lib/data/vltra/board'
import type { HostSummary, HostUsage, VltraRow } from '@/lib/data/vltra/types'

const renderPhone = (
  options: {
    readonly live?: LiveVltra
    readonly answers?: Answers
    readonly project?: string
  } = {}
) => {
  const actions = fakeActions()
  const fetched = phoneFetch(options.answers === undefined ? {} : { answers: options.answers })

  render(
    <TestDashboard
      live={options.live ?? vltraLive()}
      now={now}
      actions={actions.actions}
      {...(options.project === undefined ? {} : { project: options.project })}
    />
  )

  // Opening a session also marks it viewed in OpenCode; these tests follow the other actions.
  const calls = () => actions.calls.filter(call => call.action !== 'markViewed')

  return { calls, requests: fetched.requests }
}

const withRows = (live: LiveVltra, change: (rows: Map<string, VltraRow>) => void): LiveVltra => {
  const rows = new Map(live.rows)

  change(rows)

  return { ...live, rows }
}

/** The vltra with nothing blocked or finished: Working, Next up and the tiles only. */
const calm = () =>
  withRows(vltraLive(), rows => {
    for (const id of ['ses_wait_new', 'ses_wait_old', 'ses_done_new', 'ses_done_old']) {
      rows.delete(id)
    }
  })

const cards = () => screen.getByRole('list', { name: 'Sessions' })

const card = (id: string) => {
  const found = cards().querySelector(`li[data-session="${id}"]`)

  if (!(found instanceof HTMLElement)) throw new Error(`no card ${id}`)

  return found
}

/** The part of a card that follows the finger. */
const surface = (id: string) => {
  const found = card(id).querySelector('.touch-pan-y')

  if (!(found instanceof HTMLElement)) throw new Error(`no swipe surface on ${id}`)

  return found
}

const sheet = () => screen.getByRole('dialog')

beforeEach(() => {
  window.localStorage.clear()
  stubPhone()
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('the phone layout', () => {
  it('replaces the sidebar with the phone home, and only on the phone', () => {
    renderPhone()

    expect(screen.getByRole('region', { name: 'State' })).toBeTruthy()
    expect(within(screen.getByRole('main')).getByRole('img', { name: 'Vltra' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /New session/ })).toBeNull()

    cleanup()
    vi.unstubAllGlobals()
    phoneFetch()
    render(<TestDashboard live={vltraLive()} now={now} actions={fakeActions().actions} />)

    expect(screen.queryByRole('region', { name: 'State' })).toBeNull()
    expect(screen.getByRole('button', { name: /New session/ })).toBeTruthy()
  })
})

describe('state', () => {
  it('says how many need you, large, then the rest of the count line', () => {
    renderPhone()

    const state = screen.getByRole('region', { name: 'State' })

    expect(within(state).getByText('4').className).toContain('text-attention')
    expect(within(state).getByText('need you')).toBeTruthy()
    expect(within(state).getByLabelText('Session counts').textContent).toBe('3 working · 2 stuck')
    expect(within(state).getByText('2 stuck').className).toContain('text-destructive')
  })

  it('says "needs you" for one, and "Nothing needs you" for none', () => {
    renderPhone({
      live: withRows(calm(), rows => {
        const done = vltraLive().rows.get('ses_done_new')

        if (done !== undefined) rows.set(done.id, done)
      })
    })

    expect(
      within(screen.getByRole('region', { name: 'State' })).getByText('needs you')
    ).toBeTruthy()

    cleanup()
    renderPhone({ live: calm() })

    expect(
      within(screen.getByRole('region', { name: 'State' })).getByText('Nothing needs you')
    ).toBeTruthy()
  })

  it('counts what the filter shows', () => {
    renderPhone({ project: 'prj_box' })

    const state = screen.getByRole('region', { name: 'State' })

    expect(within(state).getByText('Nothing needs you')).toBeTruthy()
    expect(within(state).queryByLabelText('Session counts')).toBeNull()
  })
})

describe('usage', () => {
  const meter = (name: string) =>
    within(screen.getByRole('button', { name: 'Usage left' })).getByRole('meter', { name })

  const filled = (element: HTMLElement) => element.querySelectorAll('[data-filled="true"]').length

  it('shows a meter per pool: % left, the reset, ten cells by what is left, red when low', async () => {
    renderPhone()

    await waitFor(() => screen.getByRole('button', { name: 'Usage left' }))

    const box = screen.getByRole('button', { name: 'Usage left' })

    expect(within(box).getByText('161%')).toBeTruthy()
    expect(within(box).getByText('2d')).toBeTruthy()
    // 161 of 400: four whole cells of ten.
    expect(filled(meter('Claude'))).toBe(4)
    expect(meter('Claude').children).toHaveLength(10)
    expect(meter('Claude').getAttribute('data-low')).toBe('false')
    expect(filled(meter('Go'))).toBe(6)
    // Codex is at 8%: red, its one cell not yet whole.
    expect(meter('Codex').getAttribute('data-low')).toBe('true')
    expect(within(box).getByText('8%').className).toContain('text-destructive')
  })

  it('opens every account’s windows in a sheet', async () => {
    renderPhone()

    await waitFor(() => screen.getByRole('button', { name: 'Usage left' }))
    fireEvent.click(screen.getByRole('button', { name: 'Usage left' }))

    const claude = within(sheet()).getByRole('region', { name: 'Claude' })

    expect(within(claude).getByText('/ 400%')).toBeTruthy()
    expect(within(claude).getByText('4 accounts · resets 2d')).toBeTruthy()
    expect(within(claude).getByRole('meter', { name: 'Claude total' }).children).toHaveLength(20)

    const rows = within(within(claude).getByRole('list', { name: 'Claude accounts' }))
      .getAllByRole('listitem')
      .map(row => row.textContent)

    // Logged-out accounts last.
    expect(rows).toEqual([
      'shop5-hour77%3h',
      'shopweekly61%2d',
      'duckweekly100%3d',
      'expensesweekly0%3d',
      'oldweekly40%4d'
    ])
    expect(within(claude).getByText('0%').className).toContain('text-destructive')
    expect(within(claude).getByText('old logged out: last reading')).toBeTruthy()

    const codex = within(sheet()).getByRole('region', { name: 'Codex' })

    expect(within(codex).queryByText(/\/ 100%/)).toBeNull()
    expect(within(codex).getByText('expenses · resets 18h')).toBeTruthy()
  })

  it('hides without pools', async () => {
    const actions = fakeActions()
    const fetched = phoneFetch({ usage: { pools: [] } })

    render(<TestDashboard live={vltraLive()} now={now} actions={actions.actions} />)

    await waitFor(() => expect(fetched.requests).toContain('/api/vltra/usage'))

    expect(screen.queryByRole('button', { name: 'Usage left' })).toBeNull()
  })
})

describe('needs-you cards', () => {
  const answers: Answers = new Map([
    ['ses_done_new', "Added the **count** to the header's working part.\n\nTests pass."]
  ])

  it('show the latest answer of finished runs, read once per run', async () => {
    const { requests } = renderPhone({ answers })

    await waitFor(() =>
      expect(
        within(card('ses_done_new')).getByText(
          "Added the count to the header's working part. Tests pass."
        )
      ).toBeTruthy()
    )

    const asked = requests.filter(url => url.includes('/summary'))
    const idle = vltraLive().rows.get('ses_done_new')?.idle

    expect(asked).toContain(`/api/vltra/sessions/ses_done_new/summary?idle=${idle}`)
    // Blocked rows ask instead: no summary.
    expect(asked.some(url => url.includes('ses_wait'))).toBe(false)
  })

  it('show nothing where the summary fails', async () => {
    const live = withRows(vltraLive(), rows => {
      const old = rows.get('ses_done_old')

      if (old?.idle !== undefined) rows.set(old.id, { ...old, idle: old.idle + 1 })
    })

    const { requests } = renderPhone({ live })

    await waitFor(() => expect(requests.some(url => url.includes('ses_done_old'))).toBe(true))

    expect(card('ses_done_old').querySelector('p.line-clamp-2')).toBeNull()
  })

  it('keep blocked cards badged, with no Done or Snooze', () => {
    renderPhone()

    const blocked = card('ses_wait_new')

    expect(within(blocked).getByText('blocked')).toBeTruthy()
    expect(within(blocked).queryByRole('button', { name: 'Done' })).toBeNull()
    expect(within(blocked).queryByRole('button', { name: 'Snooze' })).toBeNull()
  })

  it('mark a finished run done from its card', async () => {
    const { calls } = renderPhone()

    fireEvent.click(within(card('ses_done_new')).getByRole('button', { name: 'Done' }))

    await waitFor(() =>
      expect(calls()).toEqual([{ action: 'markHandled', input: { sessionID: 'ses_done_new' } }])
    )
  })

  it('snooze from the sheet: presets with their times, the first green, Cancel', async () => {
    const { calls } = renderPhone()

    fireEvent.click(within(card('ses_done_old')).getByRole('button', { name: 'Snooze' }))

    expect(within(sheet()).getByText('Snooze until')).toBeTruthy()
    expect(within(sheet()).getByText('Done old')).toBeTruthy()

    const presets = within(within(sheet()).getByRole('list', { name: 'When' })).getAllByRole(
      'button'
    )

    // At the wake time (09:00 by default), the day spelled out (`presetText`).
    expect(presets.map(button => button.textContent)).toEqual(
      snoozePresets(now, defaultWakeTime).map(
        preset => preset.label + presetText(preset.until, now)
      )
    )
    expect(presets[0]?.textContent).toMatch(/^Tomorrow[A-Z][a-z]{2} 09:00$/)
    expect(presets[0]?.className).toContain('text-attention')

    // A day of the calendar is a step away.
    fireEvent.click(within(sheet()).getByRole('button', { name: /Pick a day and time/ }))

    expect(within(sheet()).getByRole('form', { name: 'Pick a day and time' })).toBeTruthy()

    fireEvent.click(within(sheet()).getByRole('button', { name: 'Cancel' }))

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())

    fireEvent.click(within(card('ses_done_old')).getByRole('button', { name: 'Snooze' }))
    fireEvent.click(within(sheet()).getByRole('button', { name: /Tomorrow/ }))

    const tomorrow = new Date(now)

    tomorrow.setDate(tomorrow.getDate() + 1)
    tomorrow.setHours(9, 0, 0, 0)

    await waitFor(() =>
      expect(calls()).toEqual([
        { action: 'snooze', input: { sessionID: 'ses_done_old', until: tomorrow.getTime() } }
      ])
    )
  })

  it('swipe left to mark done, right to snooze', async () => {
    const { calls } = renderPhone()

    swipe(surface('ses_done_new'), swipeDistance + 20)

    expect(within(sheet()).getByText('Snooze until')).toBeTruthy()
    expect(within(sheet()).getByText('Done new')).toBeTruthy()

    fireEvent.click(within(sheet()).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())

    swipe(surface('ses_done_new'), -(swipeDistance + 20))

    await waitFor(() =>
      expect(calls()).toEqual([{ action: 'markHandled', input: { sessionID: 'ses_done_new' } }])
    )
  })

  it('open the session when tapped', () => {
    renderPhone()

    fireEvent.click(within(card('ses_done_new')).getByRole('link', { name: 'Done new' }))

    expect(screen.getByRole('button', { name: 'Back to Vltra' })).toBeTruthy()
  })
})

describe('working, next up and the tiles', () => {
  it('lists what is working, one line each with where it runs or why it is stuck', () => {
    renderPhone()

    const working = screen.getByRole('region', { name: 'Working' })
    const rows = within(working).getAllByRole('listitem')

    // Stuck first (retrying, quiet), then by latest activity.
    expect(rows.map(row => row.getAttribute('data-session'))).toEqual([
      'ses_retry',
      'ses_run',
      'ses_busy'
    ])
    expect(rows[0]?.textContent).toContain('vltra · feat-x · retrying')
    expect(within(rows[1] ?? working).getByText('quiet 15m').className).toContain(
      'text-destructive'
    )
    expect(rows[2]?.textContent).toBe('Busy run1mvltra')
  })

  it('says what wakes first when nothing needs you', () => {
    const until = now + 3 * hour

    renderPhone({
      live: withRows(calm(), rows => {
        const done = vltraLive().rows.get('ses_done_new')

        if (done !== undefined) rows.set(done.id, { ...done, snoozedUntil: until })
      })
    })

    const next = screen.getByRole('region', { name: 'Next up' })
    const wakes = new Date(until)

    expect(next.textContent).toBe(
      `Next upDone new wakes at ${wakes.getHours()}:${String(wakes.getMinutes()).padStart(2, '0')}.`
    )
  })

  it('folds Snoozed and Done out under their tiles, one at a time', () => {
    renderPhone()

    const done = screen.getByRole('button', { name: /in the last 24 h/ })
    const snoozed = screen.getByRole('button', { name: /nothing snoozed/ })

    expect(done.textContent).toBe('Done›3in the last 24 h')
    expect(snoozed.textContent).toBe('Snoozed›0nothing snoozed')
    expect(screen.queryByRole('list', { name: 'Done sessions' })).toBeNull()

    fireEvent.click(done)

    expect(done.getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByRole('list', { name: 'Done sessions' })).toBeTruthy()

    fireEvent.click(snoozed)

    expect(screen.queryByRole('list', { name: 'Done sessions' })).toBeNull()
    expect(screen.getByText('Nothing snoozed.')).toBeTruthy()

    fireEvent.click(snoozed)

    expect(screen.queryByText('Nothing snoozed.')).toBeNull()
  })
})

describe('host load', () => {
  /** Seven more tracks, the first the scenario's busy session. */
  const phoneUsage: HostUsage = {
    ...crowdedUsage(7),
    groups: crowdedUsage(7).groups.map((group, index) =>
      index === 0 ? { ...group, session: { id: 'ses_busy', title: 'Model checking' } } : group
    )
  }

  const renderWithHost = (host: HostSummary | undefined) => {
    const fetched = phoneFetch({
      host,
      hostUsage: phoneUsage,
      hostHistory: range => hostHistoryUntil(now, undefined, range)
    })

    render(<TestDashboard live={vltraLive()} now={now} actions={fakeActions().actions} />)

    return fetched
  }

  const hostButton = () => screen.getByRole('button', { name: 'Host load' })

  it('adds a fourth column after the pools: CPU, its %, ten cells', async () => {
    renderWithHost(quietHost)

    await waitFor(() => hostButton())

    const box = hostButton().parentElement

    if (box === null) throw new Error('no meter box')

    expect(box.lastElementChild).toBe(hostButton())
    expect(box.getAttribute('style')).toContain('repeat(4,')
    expect(hostButton().textContent).toBe('CPU41%')

    const cells = within(hostButton()).getByRole('meter', { name: 'CPU' })

    expect(cells.children).toHaveLength(10)
    expect(cells.querySelectorAll('[data-filled="true"]')).toHaveLength(4)
    expect(within(hostButton()).getByText('41%').className).not.toContain('text-destructive')
  })

  it('keeps the CPU figure in ink while another job stalls alone', async () => {
    renderWithHost(neighbourStallHost)

    await waitFor(() => hostButton())

    expect(hostButton().textContent).toBe('CPU35%')
    expect(hostButton().querySelector('.text-destructive')).toBeNull()
  })

  it('shows the swap figure in red while OpenCode stalls on memory; the cells stay the CPU', async () => {
    renderWithHost(swappingHost)

    await waitFor(() => hostButton())

    expect(hostButton().textContent).toBe('CPU79%swap')
    expect(within(hostButton()).getByText('79%').className).toContain('text-destructive')
    expect(within(hostButton()).getByText('swap').className).toContain('text-destructive')
    expect(
      within(hostButton())
        .getByRole('meter', { name: 'CPU' })
        .querySelectorAll('[data-filled="true"]')
    ).toHaveLength(9)
  })

  it('opens its own sheet: panel B with every group and the last 10 minutes; a session link opens it', async () => {
    const fetched = renderWithHost(swappingHost)

    await waitFor(() => hostButton())
    fireEvent.click(hostButton())

    expect(within(sheet()).getByText('box')).toBeTruthy()
    // Uptime and the disk; cores and RAM are the bars'.
    expect(within(sheet()).getByText('box').nextElementSibling?.textContent).toBe(
      'up 32 days · disk 72%'
    )
    // One memory figure, RAM + swap of RAM, red past it; the stall in red under the legend.
    expect(within(sheet()).getByText('77').className).toContain('text-destructive')
    expect(within(sheet()).getByText('OpenCode waits on memory 7%').className).toContain(
      'text-destructive'
    )

    const who = await within(sheet()).findByRole('list', { name: 'Who' })

    // All of them: no `N more` in the sheet.
    expect(within(who).getAllByRole('listitem', { name: /./ })).toHaveLength(9)
    expect(within(sheet()).queryByText(/more$/)).toBeNull()
    expect(within(sheet()).getByRole('region', { name: 'Services' })).toBeTruthy()
    expect(within(sheet()).getByLabelText('Cleanup')).toBeTruthy()
    expect(within(sheet()).getByRole('region', { name: 'Last 10 min' })).toBeTruthy()
    // The same columns as the desktop's: one header row, figures without units.
    // `RAM` twice: the column head (no unit in the cells) and the graph's gutter.
    expect(within(sheet()).getAllByText('RAM')).toHaveLength(2)
    expect(
      Array.from(
        within(who).getByRole('listitem', { name: 'Model checking' }).querySelector('p')
          ?.children ?? [],
        cell => cell.textContent
      )
    ).toEqual(['Model checking', '26', '12', ''])

    // Only the middle scrolls: the bars and the graph stay in view.
    const middle = who.parentElement

    expect(middle?.className).toContain('overflow-y-auto')
    expect(middle?.contains(within(sheet()).getByRole('region', { name: 'Last 10 min' }))).toBe(
      false
    )
    expect(fetched.requests).toContain('/api/vltra/host/usage?range=10m')

    fireEvent.click(within(who).getByRole('link', { name: 'Model checking' }))

    await waitFor(() => expect(testLocation()).toContain('session=ses_busy'))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'box load' })).toBeNull())
  })

  it('hides when the host summary is unavailable, the pools keeping three columns', async () => {
    const fetched = renderWithHost(undefined)

    await waitFor(() => screen.getByRole('button', { name: 'Usage left' }))
    await waitFor(() => expect(fetched.requests).toContain('/api/vltra/host'))

    expect(screen.queryByRole('button', { name: 'Host load' })).toBeNull()
    expect(
      screen.getByRole('button', { name: 'Usage left' }).parentElement?.getAttribute('style')
    ).toContain('repeat(3,')
  })
})
