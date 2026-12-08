import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  BottomTabs,
  ConnectionLine,
  CountLine,
  VltraHeader,
  UsageLine,
  UsagePoolDetail
} from '@/app/vltra-header'
import type { VltraScreen } from '@/domain/VltraHref'
import { linkStatus } from '@/domain/LinkStatus'
import { fakeActions, WithVltra } from '@/app/testing/dashboard-fixtures'
import type { VltraConnection, VltraCounts, UsagePool, UsageSummary } from '@/domain/Vltra'

const connected: VltraConnection = { status: 'connected', since: 0, failures: 0, version: '2.0.20' }

const counts: VltraCounts = {
  blocked: 2,
  finished: 4,
  snoozed: 0,
  working: 17,
  stuck: 2,
  waiting: 0,
  subagents: 0,
  handled: 12
}

afterEach(cleanup)

const renderHeader = (current: VltraScreen) => {
  render(
    <WithVltra actions={fakeActions().actions} now={0}>
      <VltraHeader screen={current} counts={counts} stream="live" connection={connected} />
    </WithVltra>
  )

  return screen.getByRole('navigation', { name: 'Pages' })
}

const renderTabs = (current: VltraScreen) => {
  render(
    <WithVltra actions={fakeActions().actions} now={0}>
      <BottomTabs screen={current} onNew={() => undefined} />
    </WithVltra>
  )

  return screen.getByRole('navigation', { name: 'Pages' })
}

const tabLinks = (tabs: HTMLElement) =>
  within(tabs)
    .getAllByRole('link')
    .map(link => [link.textContent, link.getAttribute('href')])

const currentTab = (tabs: HTMLElement) =>
  within(tabs)
    .getAllByRole('link')
    .find(link => link.getAttribute('aria-current') === 'page')?.textContent

describe('header', () => {
  it('shows the title, the tabs and the count line, desktop only, and no word while live', () => {
    const tabs = renderHeader('agents')

    expect(screen.getByRole('banner').className).toContain('max-lg:hidden')
    expect(screen.getByRole('heading', { name: 'Vltra' })).toBeTruthy()
    expect(tabLinks(tabs)).toEqual([
      ['Agents', '/'],
      ['Projects', '/?view=projects'],
      ['Stats', '/?view=stats'],
      ['Settings', '/?view=settings']
    ])
    expect(screen.getByLabelText('Session counts').textContent).toBe(
      '6 need you · 17 working · 2 stuck'
    )
    expect(screen.getByRole('status').textContent).toBe('')
    expect(screen.queryByText('live')).toBeNull()
  })

  it('marks the tab showing, with no mode toggle', () => {
    expect(currentTab(renderHeader('agents'))).toBe('Agents')
    expect(screen.queryByRole('group', { name: 'Agents view' })).toBeNull()

    cleanup()

    expect(currentTab(renderHeader('projects'))).toBe('Projects')
  })

  it('has no New or ? button: the launcher and the keys are on keys (c, ⌘K, ?, ⌘/)', () => {
    renderHeader('agents')

    const header = screen.getByRole('banner')

    expect(within(header).queryByRole('button', { name: 'New' })).toBeNull()
    expect(within(header).queryByRole('button', { name: 'Keyboard shortcuts' })).toBeNull()
    expect(within(header).queryByText('?')).toBeNull()
  })
})

describe('new', () => {
  it("opens the launcher from the phone's tab bar +", () => {
    let opened = 0

    render(
      <WithVltra actions={fakeActions().actions} now={0}>
        <BottomTabs
          screen="agents"
          onNew={() => {
            opened += 1
          }}
        />
      </WithVltra>
    )

    fireEvent.click(screen.getByRole('button', { name: 'New (launcher)' }))

    expect(opened).toBe(1)
  })
})

describe('tab bar', () => {
  it("is the phone's chrome: the header's tabs and +", () => {
    const bar = renderTabs('agents')

    expect(bar.className).toContain('lg:hidden')
    expect(tabLinks(bar)).toEqual([
      ['Agents', '/'],
      ['Projects', '/?view=projects'],
      ['Stats', '/?view=stats'],
      // A drawn gear where the word does not fit; the name stays for screen readers.
      ['Settings', '/?view=settings']
    ])
    expect(within(bar).getByRole('link', { name: 'Settings' }).querySelector('svg')).toBeTruthy()
    expect(within(bar).getByRole('button', { name: 'New (launcher)' })).toBeTruthy()
  })

  it('marks the tab showing', () => {
    expect(currentTab(renderTabs('agents'))).toBe('Agents')

    cleanup()

    expect(currentTab(renderTabs('projects'))).toBe('Projects')
  })
})

describe('tab bar count', () => {
  const agentsCount = (needYou: number) => {
    render(
      <WithVltra actions={fakeActions().actions} now={0}>
        <BottomTabs screen="projects" needYou={needYou} />
      </WithVltra>
    )

    const agents = within(screen.getByRole('navigation', { name: 'Pages' })).getByRole('link', {
      name: 'Agents'
    })

    return agents.querySelector('[data-count]')
  }

  it('follows Agents with how many need you, in green, keeping the tab named Agents', () => {
    const count = agentsCount(3)

    expect(count?.textContent).toBe('3')
    expect(count?.className).toContain('text-attention')
  })

  it('shows no count when nothing needs you', () => {
    expect(agentsCount(0)).toBeNull()
  })
})

describe('count line', () => {
  it('reads N need you · N working · N stuck (need you = blocked + finished)', () => {
    render(<CountLine counts={counts} />)

    expect(screen.getByLabelText('Session counts').textContent).toBe(
      '6 need you · 17 working · 2 stuck'
    )
  })

  it('says how many working sessions only wait, when any', () => {
    render(<CountLine counts={{ ...counts, waiting: 5 }} />)

    expect(screen.getByLabelText('Session counts').textContent).toBe(
      '6 need you · 17 working (5 waiting) · 2 stuck'
    )
  })

  it('says how many subagents run, when any, beside the waiting ones', () => {
    render(<CountLine counts={{ ...counts, subagents: 1 }} />)

    expect(screen.getByLabelText('Session counts').textContent).toBe(
      '6 need you · 17 working (1 subagent) · 2 stuck'
    )

    cleanup()
    render(<CountLine counts={{ ...counts, waiting: 5, subagents: 7 }} />)

    expect(screen.getByLabelText('Session counts').textContent).toBe(
      '6 need you · 17 working (5 waiting, 7 subagents) · 2 stuck'
    )
  })

  it('leaves every part out at zero, so nothing going on is an empty line', () => {
    const quiet: VltraCounts = {
      blocked: 0,
      finished: 0,
      working: 0,
      stuck: 0,
      waiting: 0,
      subagents: 0,
      snoozed: 0,
      handled: 3
    }

    render(<CountLine counts={{ ...quiet, blocked: 1 }} />)

    expect(screen.getByLabelText('Session counts').textContent).toBe('1 needs you')

    cleanup()
    render(<CountLine counts={{ ...quiet, working: 2, stuck: 1 }} />)

    expect(screen.getByLabelText('Session counts').textContent).toBe('2 working · 1 stuck')

    cleanup()
    render(<CountLine counts={quiet} />)

    expect(screen.getByLabelText('Session counts').textContent).toBe('')
  })

  it("shows a blocked row's running subagents even with nothing working", () => {
    render(<CountLine counts={{ ...counts, working: 0, stuck: 0, subagents: 2 }} />)

    expect(screen.getByLabelText('Session counts').textContent).toBe(
      '6 need you · 0 working (2 subagents)'
    )
  })
})

describe('usage line', () => {
  const hour = 60 * 60 * 1000

  const usage: UsageSummary = {
    pools: [
      {
        provider: 'anthropic',
        name: 'Claude',
        reading: { left: 45, capacity: 100 },
        resetAt: 5 * 24 * hour,
        stale: false,
        activeAccounts: ['me@x.com'],
        loggedOutAccounts: [],
        windows: [
          { account: 'me@x.com', label: '5-hour', left: 89, resetsAt: 3 * hour },
          { account: 'me@x.com', label: 'Weekly', left: 45, resetsAt: 5 * 24 * hour }
        ]
      },
      {
        provider: 'codex',
        name: 'Codex',
        // 15% of 200% is 7.5% of the pool: low.
        reading: { left: 15, capacity: 200 },
        stale: false,
        // The proxy routes Codex to b, so its windows come first.
        activeAccounts: ['b@x.com'],
        loggedOutAccounts: [],
        windows: [
          { account: 'b@x.com', label: 'Weekly', left: 15 },
          { account: 'a@x.com', label: 'Weekly', left: 0 }
        ]
      },
      {
        provider: 'opencode-go',
        name: 'Go',
        reading: undefined,
        stale: true,
        activeAccounts: [],
        loggedOutAccounts: [],
        windows: []
      }
    ]
  }

  it("reads each pool's % left and first reset, a low one in red", () => {
    render(<UsageLine usage={usage} now={0} />)

    const line = screen.getByLabelText('Usage left')

    expect(line.textContent).toBe('Claude 45% 5d · Codex 15% · Go –')
    expect(within(line).getByText('45%').className).not.toContain('text-destructive')
    expect(within(line).getByText('15%').className).toContain('text-destructive')
  })

  it("shows a pool's accounts on hover, each window as a bar of what is left", async () => {
    render(<UsageLine usage={usage} now={0} />)

    fireEvent.focus(screen.getByRole('button', { name: /Codex/ }))

    const b = await screen.findByRole('region', { name: 'b@x.com' })

    expect(screen.getByText('15% of 200% left')).toBeTruthy()
    expect(within(b).getByText('15% left').className).not.toContain('text-destructive')
    expect(within(b).getByRole('meter', { name: 'Weekly' }).getAttribute('aria-valuenow')).toBe(
      '15'
    )
    expect(
      within(screen.getByRole('region', { name: 'a@x.com' })).getByText('0% left').className
    ).toContain('text-destructive')
  })

  it('lists the account the proxy routes to first, marked active', async () => {
    render(<UsageLine usage={usage} now={0} />)

    fireEvent.focus(screen.getByRole('button', { name: /Codex/ }))

    const b = await screen.findByRole('region', { name: 'b@x.com' })
    const a = screen.getByRole('region', { name: 'a@x.com' })

    expect(b.compareDocumentPosition(a) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(within(b).getByRole('heading').textContent).toBe('b@x.comactive')
    expect(within(a).getByRole('heading').textContent).toBe('a@x.com')
  })

  it('flags logged-out accounts in red, on the line and in the details', async () => {
    const claude: UsagePool = {
      provider: 'anthropic',
      name: 'Claude',
      reading: { left: 78, capacity: 100 },
      resetAt: 4 * 24 * hour,
      stale: false,
      activeAccounts: ['me@x.com'],
      loggedOutAccounts: ['gone@x.com'],
      windows: [
        { account: 'me@x.com', label: 'Weekly', left: 78 },
        { account: 'gone@x.com', label: 'Weekly', left: 90 }
      ]
    }

    render(<UsageLine usage={{ pools: [claude] }} now={0} />)

    const line = screen.getByLabelText('Usage left')

    expect(line.textContent).toBe('Claude 78% 4d (1 logged out)')
    expect(within(line).getByText('(1 logged out)').className).toContain('text-destructive')

    fireEvent.focus(screen.getByRole('button', { name: /Claude/ }))

    const gone = await screen.findByRole('region', { name: 'gone@x.com' })

    expect(within(gone).getByRole('heading').textContent).toBe('gone@x.comlogged out')
    expect(within(gone).getByText('logged out').className).toContain('text-destructive')
    expect(
      within(screen.getByRole('region', { name: 'me@x.com' })).getByRole('heading').textContent
    ).toBe('me@x.comactive')
  })

  it('names each window with its time to reset, and says when a pool has no reading', () => {
    const [claude, , go] = usage.pools

    if (claude === undefined || go === undefined) throw new Error('fixture')

    const { container } = render(<UsagePoolDetail pool={claude} now={0} />)

    expect(
      Array.from(
        container.querySelectorAll('[role=meter]'),
        meter => meter.parentElement?.textContent
      )
    ).toEqual(['5-hour3h89% left', 'Weekly5d45% left'])

    cleanup()
    render(<UsagePoolDetail pool={go} now={0} />)

    expect(screen.getByText('unavailable (last reading)')).toBeTruthy()
  })

  it('shows in the header once loaded', () => {
    render(
      <WithVltra actions={fakeActions().actions} now={0}>
        <VltraHeader
          screen="agents"
          counts={counts}
          stream="live"
          connection={connected}
          usage={usage}
          now={0}
        />
      </WithVltra>
    )

    expect(screen.getByLabelText('Usage left')).toBeTruthy()
  })
})

describe('connection indicator', () => {
  it('is live only when both the stream and OpenCode are connected', () => {
    expect(linkStatus('live', connected)).toMatchObject({ label: 'live', healthy: true })
    expect(linkStatus('reconnecting', connected)).toMatchObject({
      label: 'reconnecting…',
      healthy: false
    })

    expect(
      linkStatus('live', { ...connected, status: 'disconnected', error: 'connection refused' })
    ).toMatchObject({
      label: 'reconnecting to OpenCode…',
      detail: expect.stringContaining('connection refused'),
      healthy: false,
      failed: false
    })
  })

  it('calls OpenCode unreachable once attempts to reach it fail', () => {
    expect(
      linkStatus('live', { ...connected, status: 'disconnected', failures: 2, error: 'refused' })
    ).toMatchObject({ label: 'OpenCode unreachable', healthy: false, failed: true })
  })
})

describe('connection (desktop header)', () => {
  const status = () => within(screen.getByRole('banner')).getByRole('status')

  const header = (stream: 'live' | 'reconnecting', connection: VltraConnection) => (
    <WithVltra actions={fakeActions().actions} now={0}>
      <VltraHeader screen="agents" counts={counts} stream={stream} connection={connection} />
    </WithVltra>
  )

  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    cleanup()
    vi.useRealTimers()
  })

  it('shows nothing while live, and `reconnecting…` muted once a reconnect lasts 3s', () => {
    const { rerender } = render(header('live', connected))

    expect(status().textContent).toBe('')

    rerender(header('reconnecting', connected))

    expect(status().textContent).toBe('')

    act(() => {
      vi.advanceTimersByTime(3000)
    })

    const label = within(status()).getByText('reconnecting…')

    expect(label.className).toContain('text-muted-foreground')

    rerender(header('live', connected))

    expect(status().textContent).toBe('')
  })

  it('says OpenCode is unreachable in red', () => {
    render(header('live', { ...connected, status: 'disconnected', failures: 3 }))

    act(() => {
      vi.advanceTimersByTime(3000)
    })

    expect(within(status()).getByText('OpenCode unreachable').className).toContain(
      'text-destructive'
    )
  })
})

describe('connection line (phone)', () => {
  const lost: VltraConnection = {
    ...connected,
    status: 'disconnected',
    error: 'connection refused'
  }

  const line = () => screen.getByRole('status')

  const wait = (ms: number) => {
    act(() => {
      vi.advanceTimersByTime(ms)
    })
  }

  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    cleanup()
    vi.useRealTimers()
  })

  it('says nothing while live, nor through a reconnect under 3s', () => {
    const { rerender } = render(<ConnectionLine stream="live" connection={connected} />)

    expect(line().className).toContain('lg:hidden')
    expect(line().textContent).toBe('')

    rerender(<ConnectionLine stream="reconnecting" connection={connected} />)
    wait(2999)

    expect(line().textContent).toBe('')

    rerender(<ConnectionLine stream="live" connection={connected} />)
    wait(5000)

    expect(line().textContent).toBe('')
  })

  it('shows once a reconnect lasts 3s, and goes the moment the link is back', () => {
    const { rerender } = render(<ConnectionLine stream="reconnecting" connection={connected} />)

    wait(3000)

    expect(line().textContent).toContain('reconnecting…')

    rerender(<ConnectionLine stream="live" connection={connected} />)

    expect(line().textContent).toBe('')
  })

  it('names OpenCode when Vltra lost it, muted while reconnecting, red once unreachable', () => {
    const { rerender } = render(<ConnectionLine stream="live" connection={lost} />)

    wait(3000)

    expect(line().textContent).toContain('reconnecting to OpenCode…')
    expect(line().textContent).toContain('connection refused')
    expect(line().firstElementChild?.className).toContain('text-muted-foreground')

    rerender(<ConnectionLine stream="live" connection={{ ...lost, failures: 1 }} />)

    expect(line().textContent).toContain('OpenCode unreachable')
    expect(line().firstElementChild?.className).toContain('text-destructive')
  })

  it('starts the wait over when the page shows again (a woken phone)', () => {
    render(<ConnectionLine stream="reconnecting" connection={connected} />)

    wait(5000)

    expect(line().textContent).toContain('reconnecting…')

    act(() => {
      document.dispatchEvent(new Event('visibilitychange'))
    })

    expect(line().textContent).toBe('')

    wait(2999)

    expect(line().textContent).toBe('')

    wait(1)

    expect(line().textContent).toContain('reconnecting…')
  })
})
