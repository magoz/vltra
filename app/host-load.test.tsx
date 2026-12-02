import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { HostLoad } from '@/app/host-load'
import {
  fakeActions,
  TestDashboard,
  testLocation,
  WithVltra
} from '@/app/testing/dashboard-fixtures'
import {
  heaviestList,
  neighbourStallHost,
  quietHost,
  swappingHost
} from '@/app/testing/host-fixtures'
import { phoneFetch } from '@/app/testing/phone'
import { now, vltraLive } from '@/app/testing/vltra-scenario'
import type { HostSummary } from '@/lib/data/vltra/types'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const renderLoad = (host: HostSummary) =>
  render(
    <WithVltra actions={fakeActions().actions} now={0}>
      <HostLoad host={host} />
    </WithVltra>
  )

const line = () => screen.getByLabelText('Host load')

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

  it('keeps RAM in ink while another job stalls alone, and names it muted in the panel', async () => {
    phoneFetch({ heaviest: heaviestList })
    renderLoad(neighbourStallHost)

    expect(line().textContent).toBe('CPU 35% · RAM 39%')
    expect(line().querySelector('.text-destructive')).toBeNull()

    fireEvent.focus(within(line()).getByRole('button'))

    const resources = await screen.findByRole('group', { name: 'Resources' })

    const note = within(resources).getByText(
      'everystate ×4 (o-o · feat/owner-context-cache) waits on memory 16% of the time; OpenCode unaffected'
    )

    expect(note.className).toContain('text-muted-foreground')
    expect(within(resources).getByRole('meter', { name: 'Swap' }).getAttribute('data-low')).toBe(
      'false'
    )
  })

  it('turns CPU red once the 1-minute load reaches the cores', () => {
    renderLoad({ ...quietHost, load: { one: 33, five: 30, fifteen: 20 } })

    expect(within(line()).getByText('103%').closest('.text-destructive')?.textContent).toBe(
      'CPU 103%'
    )
  })

  it('opens the panel on focus: resources, notes, then the heaviest, read while open', async () => {
    const fetched = phoneFetch({ heaviest: heaviestList })

    renderLoad(swappingHost)

    fireEvent.focus(within(line()).getByRole('button'))

    const resources = await screen.findByRole('group', { name: 'Resources' })
    const panel = resources.parentElement

    if (panel === null) throw new Error('no panel')

    expect(within(panel).getByText('box')).toBeTruthy()
    expect(within(panel).getByText('up 32 days · 32 cores')).toBeTruthy()

    const meter = (name: string) => within(resources).getByRole('meter', { name })
    const filled = (name: string) => meter(name).querySelectorAll('[data-filled="true"]').length

    expect(filled('CPU')).toBe(9)
    expect(meter('CPU').getAttribute('data-low')).toBe('false')
    expect(filled('RAM')).toBe(4)
    expect(filled('Swap')).toBe(7)
    expect(meter('Swap').getAttribute('data-low')).toBe('true')
    expect(filled('Disk')).toBe(7)
    expect(within(resources).getByText('30 / 32')).toBeTruthy()
    expect(within(resources).getByText('28 / 62 GB')).toBeTruthy()
    expect(within(resources).getByText('115 / 160 GB')).toBeTruthy()
    expect(
      within(resources).getByText(
        'load 29.6 · 22.7 · 18.4 (1, 5, 15 min); waited for a CPU 10% of the time'
      )
    ).toBeTruthy()
    expect(
      within(resources).getByText('OpenCode waits on memory 7% of the time').className
    ).toContain('text-destructive')

    const heaviest = within(panel).getByRole('region', { name: 'Heaviest' })

    await waitFor(() => expect(within(heaviest).getAllByRole('listitem')).toHaveLength(5))

    expect(
      within(heaviest)
        .getAllByRole('listitem')
        .map(item => item.textContent)
    ).toEqual([
      'everystate19 cores4.4 GBo-o · fix/lost-send-ack · Model checking',
      'next-server0.12.8 GBspeldosa · feat/sales-page-redesign · no session',
      'opencode0.41.0 GBOpenCode itself',
      'workerd ×20.71.7 GB~/scratch',
      'next-server0.20.8 GBVltra itself'
    ])
    expect(
      within(heaviest)
        .getByRole('link', { name: /Model checking/ })
        .getAttribute('href')
    ).toBe('/?session=ses_busy')
    expect(fetched.requests).toContain('/api/vltra/host/heaviest')
  })

  it('reads RAM without swap, and its stall under it', async () => {
    renderLoad({ ...swappingHost, swap: undefined })

    expect(line().textContent).toBe('CPU 93% · RAM 45%')

    fireEvent.focus(within(line()).getByRole('button'))

    const resources = await screen.findByRole('group', { name: 'Resources' })

    expect(within(resources).queryByRole('meter', { name: 'Swap' })).toBeNull()
    expect(within(resources).getByRole('meter', { name: 'RAM' }).getAttribute('data-low')).toBe(
      'true'
    )
    expect(within(resources).getByText('OpenCode waits on memory 7% of the time')).toBeTruthy()
  })
})

describe('host load in the dashboard', () => {
  it('sits after the usage line and a hairline; a session link opens the session', async () => {
    phoneFetch({ host: swappingHost, heaviest: heaviestList })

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
