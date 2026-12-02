import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { pressKey, pressLeader } from '@/app/testing/keys'
import { fakeActions, TestDashboard, testLocation } from '@/app/testing/dashboard-fixtures'
import type { NavCall } from '@/app/testing/dashboard-fixtures'
import { vltraLive, now, rowIDs } from '@/app/testing/vltra-scenario'
import type { LiveVltra } from '@/lib/data/vltra/board'

const renderAgents = (
  options: {
    readonly project?: string
    readonly session?: string
    readonly live?: LiveVltra
    readonly failWith?: string
  } = {}
) => {
  const actions = fakeActions(options.failWith)
  const navigations: Array<NavCall> = []
  const live = options.live ?? vltraLive()

  render(
    <TestDashboard
      live={live}
      now={now}
      actions={actions.actions}
      navigations={navigations}
      {...(options.project === undefined ? {} : { project: options.project })}
      {...(options.session === undefined ? {} : { session: options.session })}
    />
  )

  // Opening a session also marks it viewed in OpenCode; these tests follow the other actions.
  const calls = () => actions.calls.filter(call => call.action !== 'markViewed')

  return { calls, navigations, live }
}

/** The vltra without its blocked sessions: two finished ones left to handle. */
const finishedOnly = () => {
  const live = vltraLive()
  const rows = new Map(live.rows)

  rows.delete('ses_wait_old')
  rows.delete('ses_wait_new')

  return { ...live, rows }
}

/** `live` with session `id` running again, as after a message sent in its chat. */
const working = (live: LiveVltra, id: string): LiveVltra => {
  const row = live.rows.get(id)

  if (row === undefined) throw new Error(`no row ${id}`)

  return { ...live, rows: new Map(live.rows).set(id, { ...row, state: 'working', running: true }) }
}

const webLink = (live: LiveVltra, id: string) => {
  const row = live.rows.get(id)

  if (row === undefined) throw new Error(`no row ${id}`)

  return row.links.web
}

const list = () => screen.getByRole('region', { name: 'Need you' })

const pane = () => screen.getByRole('region', { name: 'Session' })

const row = (id: string) => {
  const found = list().querySelector(`li[data-session="${id}"]`)

  if (!(found instanceof HTMLElement)) throw new Error(`no row ${id}`)

  return found
}

const open = (title: string) => fireEvent.click(within(list()).getByRole('link', { name: title }))

const iframe = () => pane().querySelector('iframe')

const cursorID = () =>
  list().querySelector('li[data-cursor="true"]')?.getAttribute('data-session') ?? undefined

/** A docked section (Working, Snoozed, Done). */
const section = (name: string) => screen.getByRole('region', { name })

/** A docked section's header, which folds it. */
const toggle = (name: string) => {
  const found = section(name).querySelector('button[aria-expanded]')

  if (!(found instanceof HTMLElement)) throw new Error(`no header for ${name}`)

  return found
}

const sectionNames = () =>
  Array.from(document.querySelectorAll('section[data-section]'), item =>
    item.getAttribute('aria-label')
  )

/** Any session row on the page: the list's or a docked section's. */
const card = (id: string) => {
  const found = document.querySelector(`main li[data-session="${id}"]`)

  if (!(found instanceof HTMLElement)) throw new Error(`no card ${id}`)

  return found
}

/** The keyboard cursor anywhere in the sidebar: a session row's id. */
const anyCursorID = () =>
  document.querySelector('main li[data-cursor="true"]')?.getAttribute('data-session') ?? undefined

const projectPicker = () => screen.getByRole('combobox', { name: 'Project filter' })

const press = pressKey

/** A key on its own, no leader: typed, or (Enter, Escape, the arrows) Vltra's. */
const plain = (key: string, target: Element = document.body) => fireEvent.keyDown(target, { key })

/** The desktop header's tab `name`. */
const headerTab = (name: string) => within(screen.getByRole('banner')).getByRole('link', { name })

/** The phone's tab bar (the desktop header's tabs come first). */
const tabBar = () => {
  const bar = screen.getAllByRole('navigation', { name: 'Pages' })[1]

  if (bar === undefined) throw new Error('no tab bar')

  return bar
}

const tab = (name: string) => within(tabBar()).getByRole('link', { name })

beforeEach(() => {
  // Which docked section is open is kept in this browser: every test starts with none.
  window.localStorage.clear()
  // The launcher loads its list; answer with nothing.
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.resolve(new Response('{}', { status: 404 })))
  )
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('agents', () => {
  it('is the default: the needs-me list, the docked sections folded, a quiet right side', () => {
    renderAgents()

    expect(headerTab('Agents').getAttribute('aria-current')).toBe('page')
    // Snoozed only shows while something is snoozed.
    expect(sectionNames()).toEqual(['Working', 'Done'])
    expect(toggle('Working').getAttribute('aria-expanded')).toBe('false')
    expect(toggle('Done').getAttribute('aria-expanded')).toBe('false')
    expect(within(pane()).getByText('Pick a session on the left')).toBeTruthy()
    expect(testLocation()).toBe('/')
  })

  it('lists only blocked, then finished, each newest first', () => {
    renderAgents()

    expect(rowIDs(list())).toEqual(['ses_wait_new', 'ses_wait_old', 'ses_done_new', 'ses_done_old'])
    // One list: no headings, no filter; blocked rows carry the badge.
    expect(within(list()).queryAllByRole('heading')).toEqual([])
    expect(within(list()).queryByRole('combobox', { name: 'Project' })).toBeNull()
    expect(within(row('ses_wait_old')).getByText('blocked')).toBeTruthy()
    expect(within(row('ses_done_old')).queryByText('blocked')).toBeNull()
    // Rows are titles (and Handled when finished, on hover only: touch swipes); asks and run
    // facts are in the chat.
    expect(row('ses_wait_old').textContent).not.toContain('pnpm test per_old')
    expect(within(row('ses_wait_old')).queryByRole('button')).toBeNull()
    const done = within(row('ses_done_old')).getByRole('button', { name: 'Done' })
    expect(done.className.split(' ')).toEqual(
      expect.arrayContaining(['hidden', 'pointer-fine:group-hover/card:inline-flex'])
    )
    expect(done.className.split(' ')).not.toContain('inline-flex')
    expect(within(row('ses_done_old')).getByRole('img', { name: 'Finished · failed' })).toBeTruthy()
    expect(within(row('ses_done_old')).queryByText('run failed')).toBeNull()
    // Working and handled sessions are not listed, but the count line still has them.
    expect(screen.getByLabelText('Session counts').textContent).toBe(
      '4 need you · 3 working · 2 stuck'
    )
  })

  it('narrows the list and every section to the filtered project', () => {
    renderAgents({ project: 'prj_box' })

    expect(projectPicker().textContent).toBe('box')
    expect(rowIDs(list())).toEqual([])
    expect(within(list()).getByText('Nothing needs you.')).toBeTruthy()
    expect(toggle('Working').textContent).toContain('0')

    fireEvent.click(toggle('Done'))

    expect(rowIDs(section('Done'))).toEqual(['ses_box'])
  })

  it('starts a new session from beside the filter, not a new project', () => {
    renderAgents()

    const button = screen.getByRole('button', { name: /New session/ })

    expect(button.textContent).toBe('New session⌘K')
    fireEvent.click(button)

    expect(screen.getByRole('dialog')).toBeTruthy()
  })

  it('opens a clicked row inline: its OpenCode chat, no Summary tab', () => {
    const { live, calls } = renderAgents()

    open('Done old')

    expect(within(pane()).getByRole('heading', { name: 'Done old' })).toBeTruthy()
    expect(within(pane()).queryByRole('tab')).toBeNull()
    expect(iframe()?.getAttribute('src')).toBe(webLink(live, 'ses_done_old'))
    expect(row('ses_done_old').querySelector('[data-selected="true"]')).not.toBeNull()
    expect(testLocation()).toBe('/?session=ses_done_old')
    // The phone shows it full screen.
    expect(pane().className).toContain('max-lg:fixed')
    expect(calls()).toEqual([])

    open('Wait old')

    expect(within(pane()).getByRole('heading', { name: 'Wait old' })).toBeTruthy()
    expect(iframe()?.getAttribute('src')).toBe(webLink(live, 'ses_wait_old'))
  })

  it('shows a session opened from elsewhere inline, even when it is not listed', () => {
    const { live } = renderAgents({ session: 'ses_busy' })

    expect(rowIDs(list())).not.toContain('ses_busy')
    expect(iframe()?.getAttribute('src')).toBe(webLink(live, 'ses_busy'))
  })

  it('opens the next session when the open one is handled, then the empty state', async () => {
    const { live, calls } = renderAgents({ live: finishedOnly() })

    expect(within(pane()).getByText('Pick a session on the left')).toBeTruthy()

    open('Done old')
    fireEvent.click(within(row('ses_done_old')).getByRole('button', { name: 'Done' }))

    expect(rowIDs(list())).toEqual(['ses_done_new'])
    expect(iframe()?.getAttribute('src')).toBe(webLink(live, 'ses_done_new'))
    expect(testLocation()).toBe('/?session=ses_done_new')

    fireEvent.click(within(row('ses_done_new')).getByRole('button', { name: 'Done' }))

    expect(rowIDs(list())).toEqual([])
    expect(iframe()).toBeNull()
    expect(within(pane()).getByText('Nothing needs you')).toBeTruthy()
    expect(within(list()).getByText('Nothing needs you.')).toBeTruthy()
    expect(pane().className).toContain('max-lg:hidden')
    await waitFor(() =>
      expect(calls()).toEqual([
        { action: 'markHandled', input: { sessionID: 'ses_done_old' } },
        { action: 'markHandled', input: { sessionID: 'ses_done_new' } }
      ])
    )
  })

  it('leaves the open session alone when another row is handled', () => {
    const { live } = renderAgents()

    open('Done new')
    fireEvent.click(within(row('ses_done_old')).getByRole('button', { name: 'Done' }))

    expect(rowIDs(list())).toEqual(['ses_wait_new', 'ses_wait_old', 'ses_done_new'])
    expect(iframe()?.getAttribute('src')).toBe(webLink(live, 'ses_done_new'))
  })

  it('marks only the open session, and no row once it leaves the list', () => {
    const live = vltraLive()
    const actions = fakeActions().actions

    const view = render(
      <TestDashboard live={live} now={now} actions={actions} session="ses_done_old" />
    )

    expect(cursorID()).toBeUndefined()
    expect(row('ses_done_old').querySelector('[data-selected="true"]')).not.toBeNull()

    // A message sent in the chat: the session works again and leaves the needs-me list.
    view.rerender(
      <TestDashboard live={working(live, 'ses_done_old')} now={now} actions={actions} />
    )

    expect(rowIDs(list())).toEqual(['ses_wait_new', 'ses_wait_old', 'ses_done_new'])
    expect(cursorID()).toBeUndefined()
    expect(list().querySelector('[data-selected="true"]')).toBeNull()
    // The chat stays open.
    expect(iframe()?.getAttribute('src')).toBe(webLink(live, 'ses_done_old'))
  })

  it("handles from the chat's toolbar (phone) and opens the next session", async () => {
    const { live, calls } = renderAgents({ live: finishedOnly() })

    open('Done old')
    fireEvent.click(within(pane()).getByRole('button', { name: 'Done' }))

    expect(iframe()?.getAttribute('src')).toBe(webLink(live, 'ses_done_new'))
    expect(testLocation()).toBe('/?session=ses_done_new')
    await waitFor(() =>
      expect(calls()).toEqual([{ action: 'markHandled', input: { sessionID: 'ses_done_old' } }])
    )
  })

  it('goes back to the list from a full-screen session (phone)', () => {
    renderAgents()

    expect(pane().className).toContain('max-lg:hidden')

    open('Wait old')
    fireEvent.click(within(pane()).getByRole('button', { name: 'Back to Vltra' }))

    expect(pane().className).toContain('max-lg:hidden')
    expect(within(pane()).getByText('Pick a session on the left')).toBeTruthy()
    expect(testLocation()).toBe('/')
  })
})

describe('sections', () => {
  it('docks Working, Snoozed and Done under the list, one open at a time, remembered', () => {
    renderAgents()

    // A folded Working still says what is stuck.
    expect(toggle('Working').textContent).toBe('▸ Working2 stuck3')
    expect(toggle('Done').textContent).toBe('▸ Donelast 24h · 3')

    fireEvent.click(toggle('Working'))

    // Stuck first (both), then by latest activity.
    expect(rowIDs(section('Working'))).toEqual(['ses_retry', 'ses_run', 'ses_busy'])
    expect(within(card('ses_retry')).getByText('feat-x')).toBeTruthy()
    expect(within(card('ses_retry')).getByText('retrying (2×, rate limited)')).toBeTruthy()
    expect(within(card('ses_run')).getByText('quiet 15m')).toBeTruthy()

    fireEvent.click(toggle('Done'))

    expect(toggle('Working').getAttribute('aria-expanded')).toBe('false')
    expect(rowIDs(section('Working'))).toEqual([])
    expect(rowIDs(section('Done'))).toEqual(['ses_tmp', 'ses_handled', 'ses_box'])
    // Other sessions go by their directory.
    expect(within(card('ses_tmp')).getByText('scratch')).toBeTruthy()

    cleanup()
    renderAgents()

    expect(toggle('Done').getAttribute('aria-expanded')).toBe('true')

    fireEvent.click(toggle('Done'))

    expect(toggle('Done').getAttribute('aria-expanded')).toBe('false')
  })

  it('moves a session to Done with a toast, and Undo brings it back', async () => {
    const { calls } = renderAgents()

    fireEvent.click(toggle('Done'))
    fireEvent.click(within(card('ses_done_new')).getByRole('button', { name: 'Done' }))

    expect(rowIDs(list())).toEqual(['ses_wait_new', 'ses_wait_old', 'ses_done_old'])
    expect(rowIDs(section('Done'))).toEqual(['ses_tmp', 'ses_done_new', 'ses_handled', 'ses_box'])

    // Sonner's toasts outlive a test: take this session's.
    const toast = await waitFor(() => {
      const found = Array.from(document.querySelectorAll('[data-sonner-toast]')).find(item =>
        item.textContent?.includes('Done new')
      )

      if (!(found instanceof HTMLElement)) throw new Error('no toast for Done new')

      return found
    })

    fireEvent.click(within(toast).getByRole('button', { name: 'Undo' }))

    await waitFor(() =>
      expect(calls()).toEqual([
        { action: 'markHandled', input: { sessionID: 'ses_done_new' } },
        { action: 'reopen', input: { sessionID: 'ses_done_new' } }
      ])
    )
    expect(rowIDs(list())).toEqual(['ses_wait_new', 'ses_wait_old', 'ses_done_new', 'ses_done_old'])
  })

  it('puts a session back and says why when marking done fails', async () => {
    renderAgents({ failWith: 'OpenCode is not reachable' })

    fireEvent.click(within(card('ses_done_new')).getByRole('button', { name: 'Done' }))

    expect(await screen.findByText('Could not mark done: OpenCode is not reachable')).toBeTruthy()
    expect(rowIDs(list())).toContain('ses_done_new')
  })

  it('reopens a done session into the list', async () => {
    const { calls } = renderAgents()

    fireEvent.click(toggle('Done'))
    fireEvent.click(within(card('ses_handled')).getByRole('button', { name: 'Reopen' }))

    expect(rowIDs(list())).toEqual([
      'ses_wait_new',
      'ses_wait_old',
      'ses_done_new',
      'ses_handled',
      'ses_done_old'
    ])
    await waitFor(() =>
      expect(calls()).toEqual([{ action: 'reopen', input: { sessionID: 'ses_handled' } }])
    )
  })

  it('keeps Done to the last 24h and links the rest to Projects', () => {
    const { navigations } = renderAgents()

    fireEvent.click(toggle('Done'))

    // ses_ancient (30 days) is left out.
    const more = within(section('Done')).getByRole('link', { name: '1 more → Projects' })

    expect(more.getAttribute('href')).toBe('/?view=projects')

    fireEvent.click(more)

    expect(navigations).toEqual([{ kind: 'show', screen: 'projects', project: undefined }])
    // Unfiltered, Projects shows its first project's page.
    expect(screen.getByRole('article', { name: 'vltra' })).toBeTruthy()
  })

  it('opens a working session from its section', () => {
    const { live } = renderAgents()

    fireEvent.click(toggle('Working'))
    fireEvent.click(within(card('ses_busy')).getByRole('link', { name: 'Busy run' }))

    expect(iframe()?.getAttribute('src')).toBe(webLink(live, 'ses_busy'))
    expect(card('ses_busy').querySelector('[data-selected="true"]')).not.toBeNull()
  })
})

describe('project filter', () => {
  it('filters from the picker, which / opens on its search', async () => {
    const { navigations } = renderAgents()

    expect(projectPicker().textContent).toBe('All projects')

    press('/')

    const search = await screen.findByRole('combobox', { name: 'Search projects' })

    await waitFor(() => expect(document.activeElement).toBe(search))
    // Typing in the search leaves the list's keys alone, and narrows the projects.
    plain('j', search)
    expect(cursorID()).toBeUndefined()
    fireEvent.change(search, { target: { value: 'oth' } })
    expect(screen.getAllByRole('option').map(option => option.textContent)).toEqual(['Other'])

    fireEvent.click(screen.getByRole('option', { name: 'Other' }))

    expect(navigations).toEqual([{ kind: 'filter', project: 'other' }])
    expect(projectPicker().textContent).toBe('Other')
    expect(rowIDs(list())).toEqual([])

    fireEvent.click(toggle('Done'))

    expect(rowIDs(section('Done'))).toEqual(['ses_tmp'])

    fireEvent.click(projectPicker())
    fireEvent.click(await screen.findByRole('option', { name: 'All projects' }))

    expect(rowIDs(list())).toEqual(['ses_wait_new', 'ses_wait_old', 'ses_done_new', 'ses_done_old'])
  })
})

describe('tabs', () => {
  it('switches in place, keeping the open session and the project (its page on Projects)', () => {
    const { navigations } = renderAgents({ project: 'prj_box', session: 'ses_done_old' })

    fireEvent.click(headerTab('Projects'))

    expect(testLocation()).toBe('/?view=projects&project=prj_box&session=ses_done_old')
    // On Projects, the filter is the project whose page shows, the session the split's chat.
    expect(screen.getByRole('article', { name: 'box' })).toBeTruthy()
    expect(within(pane()).getByRole('heading', { name: 'Done old' })).toBeTruthy()
    expect(headerTab('Projects').getAttribute('aria-current')).toBe('page')

    fireEvent.click(headerTab('Agents'))

    expect(testLocation()).toBe('/?project=prj_box&session=ses_done_old')
    expect(navigations).toEqual([
      { kind: 'show', screen: 'projects', project: 'prj_box' },
      { kind: 'show', screen: 'agents', project: 'prj_box' }
    ])
  })

  it('the logo opens Agents in place, keeping the open session', () => {
    const { navigations } = renderAgents({ session: 'ses_done_old' })

    press('p')

    const logo = headerTab('Vltra')

    expect(logo.getAttribute('href')).toBe('/?session=ses_done_old')
    expect(logo.getAttribute('aria-current')).toBeNull()

    fireEvent.click(logo)

    expect(testLocation()).toBe('/?session=ses_done_old')
    expect(headerTab('Agents').getAttribute('aria-current')).toBe('page')
    expect(navigations.at(-1)).toEqual({ kind: 'show', screen: 'agents' })
  })

  it('switches with a tab key, or the leader (⌘G, ⌃G) then one, all on the one page', () => {
    const { navigations } = renderAgents({ project: 'prj_vltra' })

    expect(plain('p')).toBe(false)

    expect(testLocation()).toBe('/?view=projects&project=prj_vltra')
    expect(headerTab('Projects').getAttribute('aria-current')).toBe('page')
    // From a project's page, Agents is filtered to it.
    expect(headerTab('Agents').getAttribute('href')).toBe('/?project=prj_vltra')

    // A key that means nothing is swallowed; Escape cancels.
    expect(press('x')).toBe(false)
    pressLeader()
    expect(plain('Escape')).toBe(false)
    expect(testLocation()).toBe('/?view=projects&project=prj_vltra')

    // ⌃G on the Mac, Ctrl+G elsewhere.
    expect(pressLeader(document.body, { ctrlKey: true })).toBe(false)
    plain('a')

    expect(rowIDs(list())).toEqual(['ses_wait_new', 'ses_wait_old', 'ses_done_new', 'ses_done_old'])
    expect(testLocation()).toBe('/?project=prj_vltra')
    expect(navigations).toEqual([
      { kind: 'show', screen: 'projects', project: 'prj_vltra' },
      { kind: 'show', screen: 'agents', project: 'prj_vltra' }
    ])
  })

  it('1–9 open the Nth session of the list, from any tab', () => {
    renderAgents()

    plain('3')

    expect(testLocation()).toBe('/?session=ses_done_new')

    press('p')

    expect(testLocation()).toBe('/?view=projects&session=ses_done_new')

    // From another tab, the Nth session opens in Agents.
    press('1')

    expect(testLocation()).toBe('/?session=ses_wait_new')

    // Past the end of the list, nothing happens.
    press('9')

    expect(testLocation()).toBe('/?session=ses_wait_new')
  })

  it('leaves ⌘1–⌘9 and Ctrl+1–Ctrl+9 to the browser, which switches its tabs with them', () => {
    renderAgents()

    for (const modifier of [{ metaKey: true }, { ctrlKey: true }]) {
      const tabKey = new KeyboardEvent('keydown', {
        key: '1',
        code: 'Digit1',
        ...modifier,
        bubbles: true,
        cancelable: true
      })

      document.body.dispatchEvent(tabKey)

      expect(tabKey.defaultPrevented).toBe(false)
    }

    expect(testLocation()).toBe('/')
  })

  it('on Agents, 1–9 count everything the sidebar shows: the headers and an open section too', () => {
    const { live } = renderAgents()

    plain('5')
    expect(toggle('Working').getAttribute('data-cursor')).toBe('true')
    expect(iframe()).toBeNull()

    plain('Enter')
    plain('6')
    expect(iframe()?.getAttribute('src')).toBe(webLink(live, 'ses_retry'))
    expect(toggle('Working').getAttribute('data-cursor')).toBe('false')
  })

  it('the digits count the list as it shows, filtered', () => {
    renderAgents({ project: 'prj_box' })

    press('1')

    expect(testLocation()).toBe('/?project=prj_box')
  })

  it('the leader works while typing, and its key is never typed', async () => {
    const { live, calls } = renderAgents({ session: 'ses_done_new' })
    const field = document.createElement('textarea')

    document.body.append(field)
    onTestFinished(() => field.remove())

    // Typing: keys are the field's.
    expect(plain('e', field)).toBe(true)
    expect(calls()).toEqual([])

    // The leader, then `e`: done, and the next opens; the `e` is never typed.
    expect(pressLeader(field)).toBe(false)
    expect(plain('e', field)).toBe(false)
    await waitFor(() =>
      expect(calls()).toEqual([{ action: 'markHandled', input: { sessionID: 'ses_done_new' } }])
    )
    expect(iframe()?.getAttribute('src')).toBe(webLink(live, 'ses_done_old'))

    // Only the one key: the next is typed again.
    expect(plain('3', field)).toBe(true)

    press('1', field)
    expect(testLocation()).toBe('/?session=ses_wait_new')

    press('p', field)
    expect(testLocation()).toBe('/?view=projects&session=ses_wait_new')

    // Escape after the leader cancels; a key it does not know is swallowed, not typed.
    pressLeader(field)
    expect(plain('Escape', field)).toBe(false)
    expect(plain('x', field)).toBe(true)
    expect(press('x', field)).toBe(false)
  })

  it('a session opened from the keyboard keeps the focus off the chat; one clicked gets it', () => {
    renderAgents()

    plain('3')

    const frame = iframe()

    if (frame === null) throw new Error('no chat')

    // OpenCode (or the auto-focus) takes the focus as its composer shows: it comes back.
    frame.focus()
    expect(document.activeElement).not.toBe(frame)

    const row = within(list()).getByRole('link', { name: 'Wait old' })

    fireEvent.pointerDown(row)
    open('Wait old')
    frame.focus()
    expect(document.activeElement).toBe(frame)
  })

  it('in the installed app, Ctrl (⌘ / ⌃ on the Mac) + a key works as the leader then the key', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query === '(display-mode: standalone)'
    }))
    onTestFinished(() => {
      vi.unstubAllGlobals()
    })

    const { live, calls } = renderAgents({ session: 'ses_done_new' })
    const field = document.createElement('textarea')

    document.body.append(field)
    onTestFinished(() => field.remove())

    // Typing, no leader: Ctrl+E is done, and the next opens.
    expect(fireEvent.keyDown(field, { key: 'e', code: 'KeyE', ctrlKey: true })).toBe(false)
    await waitFor(() =>
      expect(calls()).toEqual([{ action: 'markHandled', input: { sessionID: 'ses_done_new' } }])
    )
    expect(iframe()?.getAttribute('src')).toBe(webLink(live, 'ses_done_old'))

    // No browser tabs in the app: Ctrl+1 is the first session, which gets the caret (no hold).
    expect(fireEvent.keyDown(field, { key: '1', code: 'Digit1', ctrlKey: true })).toBe(false)
    expect(testLocation()).toBe('/?session=ses_wait_new')

    const frame = iframe()

    if (frame === null) throw new Error('no chat')

    frame.focus()
    expect(document.activeElement).toBe(frame)

    // Ctrl+A stays select all (off the Mac, Ctrl edits): Agents is `a` or ⌘G a there.
    expect(fireEvent.keyDown(field, { key: 'a', code: 'KeyA', ctrlKey: true })).toBe(true)
  })

  it('in a browser tab, Ctrl + a key stays the browser’s', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: false }))
    onTestFinished(() => {
      vi.unstubAllGlobals()
    })

    const { calls } = renderAgents({ session: 'ses_done_new' })

    expect(fireEvent.keyDown(document.body, { key: '1', code: 'Digit1', ctrlKey: true })).toBe(true)
    expect(fireEvent.keyDown(document.body, { key: 'e', code: 'KeyE', ctrlKey: true })).toBe(true)
    expect(testLocation()).toBe('/?session=ses_done_new')
    expect(calls()).toEqual([])
  })

  it('the leader waits 1.5s for its key', () => {
    vi.useFakeTimers({ toFake: ['Date'], now })
    onTestFinished(() => {
      vi.useRealTimers()
    })

    const { calls } = renderAgents({ session: 'ses_done_new' })
    const field = document.createElement('textarea')

    document.body.append(field)
    onTestFinished(() => field.remove())

    pressLeader(field)
    vi.setSystemTime(now + 1600)

    expect(plain('e', field)).toBe(true)
    expect(calls()).toEqual([])
  })

  it("switches with the phone's tabs", () => {
    const { navigations } = renderAgents({ project: 'prj_vltra' })

    expect(tab('Agents').getAttribute('aria-current')).toBe('page')

    fireEvent.click(tab('Projects'))

    expect(testLocation()).toBe('/?view=projects&project=prj_vltra')
    expect(tab('Projects').getAttribute('aria-current')).toBe('page')

    fireEvent.click(tab('Settings'))
    fireEvent.click(tab('Agents'))

    // Settings has no project: from it, Agents starts unfiltered.
    expect(testLocation()).toBe('/')
    expect(navigations).toEqual([
      { kind: 'show', screen: 'projects', project: 'prj_vltra' },
      { kind: 'show', screen: 'settings', project: undefined },
      { kind: 'show', screen: 'agents', project: undefined }
    ])
  })
})

describe('keyboard', () => {
  it('j / k go on into the docked headers; Enter folds one, then j opens its rows', () => {
    const { live } = renderAgents()

    for (const _ of [1, 2, 3, 4]) press('j')

    expect(iframe()?.getAttribute('src')).toBe(webLink(live, 'ses_done_old'))

    press('j')

    expect(toggle('Working').getAttribute('data-cursor')).toBe('true')
    // The session stays open under the header.
    expect(iframe()?.getAttribute('src')).toBe(webLink(live, 'ses_done_old'))

    press('Enter')

    expect(toggle('Working').getAttribute('aria-expanded')).toBe('true')

    press('j')

    expect(iframe()?.getAttribute('src')).toBe(webLink(live, 'ses_retry'))
    expect(anyCursorID()).toBeUndefined()

    // Back up through the header onto the list.
    press('k')
    expect(toggle('Working').getAttribute('data-cursor')).toBe('true')
    press('k')
    expect(iframe()?.getAttribute('src')).toBe(webLink(live, 'ses_done_old'))
  })

  it('ignores the keys while typing (but after the leader) and with modifiers', () => {
    const { calls } = renderAgents({ session: 'ses_done_new' })
    const input = document.createElement('textarea')

    document.body.append(input)

    try {
      plain('j', input)
      plain('e', input)
      fireEvent.keyDown(document.body, { key: 'j', metaKey: true })

      expect(anyCursorID()).toBeUndefined()
      expect(calls()).toEqual([])
    } finally {
      input.remove()
    }
  })

  it('j / k open the sessions as they move, from the open one; Escape closes', () => {
    const { live } = renderAgents()

    expect(cursorID()).toBeUndefined()

    press('j')
    expect(iframe()?.getAttribute('src')).toBe(webLink(live, 'ses_wait_new'))

    press('ArrowDown')
    press('j')
    press('j')
    press('k')

    expect(iframe()?.getAttribute('src')).toBe(webLink(live, 'ses_done_new'))
    expect(testLocation()).toBe('/?session=ses_done_new')
    // Only the open session is marked.
    expect(cursorID()).toBeUndefined()
    expect(row('ses_done_new').querySelector('[data-selected="true"]')).not.toBeNull()

    press('Escape')

    expect(iframe()).toBeNull()
    expect(within(pane()).getByText('Pick a session on the left')).toBeTruthy()
    expect(testLocation()).toBe('/')

    // From a session opened with a click, the keys go on from it.
    open('Wait old')
    press('j')
    expect(testLocation()).toBe('/?session=ses_done_new')
  })

  it('e marks the open finished session done and opens the next', async () => {
    const { live, calls } = renderAgents()

    // Blocked sessions are answered, not handled.
    press('e')
    expect(calls()).toEqual([])

    press('j')
    press('j')
    press('j')
    press('e')

    expect(rowIDs(list())).toEqual(['ses_wait_new', 'ses_wait_old', 'ses_done_old'])
    expect(row('ses_done_old').querySelector('[data-selected="true"]')).not.toBeNull()
    expect(iframe()?.getAttribute('src')).toBe(webLink(live, 'ses_done_old'))

    await waitFor(() =>
      expect(calls()).toEqual([{ action: 'markHandled', input: { sessionID: 'ses_done_new' } }])
    )
  })

  it('e marks the open session done when the cursor is on a header', async () => {
    const { live, calls } = renderAgents({ session: 'ses_done_old' })

    press('j')
    expect(toggle('Working').getAttribute('data-cursor')).toBe('true')

    press('e')

    await waitFor(() =>
      expect(calls()).toEqual([{ action: 'markHandled', input: { sessionID: 'ses_done_old' } }])
    )
    // The last one: the one before it opens.
    expect(iframe()?.getAttribute('src')).toBe(webLink(live, 'ses_done_new'))
  })

  it('leaves ⌘D to the browser (its bookmark)', () => {
    const { calls } = renderAgents({ session: 'ses_done_new' })

    expect(fireEvent.keyDown(document.body, { key: 'd', code: 'KeyD', metaKey: true })).toBe(true)
    expect(calls()).toEqual([])
  })
})

describe('snooze', () => {
  const dialog = () => screen.getByRole('dialog')

  it('a row snoozes until a day: it leaves the list for Snoozed, and the next opens', async () => {
    const { live, calls } = renderAgents({ live: finishedOnly(), session: 'ses_done_old' })

    fireEvent.click(within(row('ses_done_old')).getByRole('button', { name: 'Snooze' }))

    expect(within(dialog()).getByText('Done old')).toBeTruthy()

    fireEvent.click(within(dialog()).getByRole('button', { name: /Tomorrow/ }))

    expect(screen.queryByRole('dialog')).toBeNull()
    expect(rowIDs(list())).toEqual(['ses_done_new'])
    expect(iframe()?.getAttribute('src')).toBe(webLink(live, 'ses_done_new'))

    // Tomorrow at 09:00, local: the default wake time.
    const tomorrow = new Date(now)

    tomorrow.setDate(tomorrow.getDate() + 1)
    tomorrow.setHours(9, 0, 0, 0)

    await waitFor(() =>
      expect(calls()).toEqual([
        { action: 'snooze', input: { sessionID: 'ses_done_old', until: tomorrow.getTime() } }
      ])
    )

    const snoozed = screen.getByRole('region', { name: 'Snoozed' })
    const toggle = within(snoozed).getByRole('button', { name: /Snoozed/ })

    expect(toggle.textContent).toContain('1')
    fireEvent.click(toggle)

    const sleeping = within(snoozed).getByRole('list', { name: 'Snoozed sessions' })

    expect(within(sleeping).getByText('Done old')).toBeTruthy()
    expect(within(sleeping).getByText('tomorrow 9:00')).toBeTruthy()

    fireEvent.click(within(sleeping).getByRole('button', { name: 'Wake' }))

    await waitFor(() =>
      expect(calls()).toContainEqual({ action: 'unsnooze', input: { sessionID: 'ses_done_old' } })
    )
    expect(rowIDs(list())).toEqual(['ses_done_new', 'ses_done_old'])
  })

  it("s opens the picker for the open finished session; 2 picks Monday; the toast's Undo wakes it", async () => {
    const { calls } = renderAgents({ session: 'ses_done_new' })

    press('s')
    fireEvent.keyDown(dialog(), { key: '2' })

    expect(screen.queryByRole('dialog')).toBeNull()
    expect(rowIDs(list())).not.toContain('ses_done_new')

    // Sonner's toasts outlive a test: take this session's.
    const toast = await waitFor(() => {
      const found = Array.from(document.querySelectorAll('[data-sonner-toast]')).find(
        item => item.textContent?.includes('Snoozed until') && item.textContent.includes('Done new')
      )

      if (!(found instanceof HTMLElement)) throw new Error('no toast for Done new')

      return found
    })

    fireEvent.click(within(toast).getByRole('button', { name: 'Undo' }))

    await waitFor(() => expect(calls().map(call => call.action)).toEqual(['snooze', 'unsnooze']))
    expect(rowIDs(list())).toContain('ses_done_new')
  })

  it('a day of the calendar at a time of my own', async () => {
    const { calls } = renderAgents({ session: 'ses_done_new' })

    press('s')

    const submit = () =>
      within(dialog()).getByRole('button', { name: /Snooze until|Pick a later time/ })

    // Before a day is clicked: the next time the wake time comes.
    expect(submit()).toHaveProperty('disabled', false)

    const target = new Date(now)

    target.setDate(target.getDate() + 2)

    const iso = `${target.getFullYear()}-${String(target.getMonth() + 1).padStart(2, '0')}-${String(target.getDate()).padStart(2, '0')}`
    const cell = dialog().querySelector(`td[data-day="${iso}"] button`)

    if (!(cell instanceof HTMLElement)) throw new Error(`no day ${iso}`)

    fireEvent.click(cell)

    const time = within(dialog()).getByRole('textbox', { name: 'Time' })

    // Starts at the wake time; a half-typed time is marked, the last valid one stays.
    expect(time).toHaveProperty('value', '09:00')
    fireEvent.change(time, { target: { value: '18:3' } })
    expect(time.getAttribute('aria-invalid')).toBe('true')
    fireEvent.change(time, { target: { value: '18:30' } })

    target.setHours(18, 30, 0, 0)
    expect(submit().textContent).toMatch(/^Snooze until \w{3} 18:30$/)

    fireEvent.click(submit())

    expect(screen.queryByRole('dialog')).toBeNull()
    await waitFor(() =>
      expect(calls()).toEqual([
        { action: 'snooze', input: { sessionID: 'ses_done_new', until: target.getTime() } }
      ])
    )
  })

  it('a time alone snoozes until it next comes: today while ahead, else tomorrow', async () => {
    const { calls } = renderAgents({ session: 'ses_done_new' })

    const clock = (at: Date) =>
      `${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`

    const later = new Date(now + 2 * 60 * 60 * 1000)
    const earlier = new Date(now - 2 * 60 * 60 * 1000)

    later.setSeconds(0, 0)
    earlier.setSeconds(0, 0)
    earlier.setDate(earlier.getDate() + 1)

    for (const target of [later, earlier]) {
      press('s')
      fireEvent.change(within(dialog()).getByRole('textbox', { name: 'Time' }), {
        target: { value: clock(target) }
      })
      fireEvent.click(within(dialog()).getByRole('button', { name: /Snooze until/ }))
    }

    await waitFor(() =>
      expect(calls()).toEqual([
        { action: 'snooze', input: { sessionID: 'ses_done_new', until: later.getTime() } },
        // Snoozing the open session opened the next one, which `s` snoozes now.
        { action: 'snooze', input: { sessionID: 'ses_done_old', until: earlier.getTime() } }
      ])
    )
  })

  it("Snooze in Snoozed picks a new time; the toast's Undo restores the old one", async () => {
    const live = finishedOnly()
    const old = live.rows.get('ses_done_old')
    const until = now + 60 * 60 * 1000

    if (old === undefined) throw new Error('no row ses_done_old')

    // Undo reads the old snooze as still ahead by the wall clock.
    vi.useFakeTimers({ toFake: ['Date'], now })
    onTestFinished(() => {
      vi.useRealTimers()
    })

    const { calls } = renderAgents({
      live: { ...live, rows: new Map(live.rows).set(old.id, { ...old, snoozedUntil: until }) }
    })

    const snoozed = screen.getByRole('region', { name: 'Snoozed' })

    fireEvent.click(within(snoozed).getByRole('button', { name: /Snoozed/ }))
    fireEvent.click(within(snoozed).getByRole('button', { name: 'Snooze' }))

    expect(within(dialog()).getByText('Done old')).toBeTruthy()

    fireEvent.click(within(dialog()).getByRole('button', { name: /Tomorrow/ }))

    const tomorrow = new Date(now)

    tomorrow.setDate(tomorrow.getDate() + 1)
    tomorrow.setHours(9, 0, 0, 0)

    expect(within(snoozed).getByText('tomorrow 9:00')).toBeTruthy()

    const toast = await waitFor(() => {
      const found = Array.from(document.querySelectorAll('[data-sonner-toast]')).find(
        item => item.textContent?.includes('Snoozed until') && item.textContent.includes('Done old')
      )

      if (!(found instanceof HTMLElement)) throw new Error('no toast for Done old')

      return found
    })

    fireEvent.click(within(toast).getByRole('button', { name: 'Undo' }))

    await waitFor(() =>
      expect(calls()).toEqual([
        { action: 'snooze', input: { sessionID: 'ses_done_old', until: tomorrow.getTime() } },
        { action: 'snooze', input: { sessionID: 'ses_done_old', until } }
      ])
    )
    // Still snoozed, back at the old time.
    expect(within(snoozed).getByText('Done old')).toBeTruthy()
    expect(within(snoozed).queryByText('tomorrow 9:00')).toBeNull()
  })

  it('a blocked session cannot be snoozed', () => {
    renderAgents({ session: 'ses_wait_new' })

    press('s')

    expect(screen.queryByRole('dialog')).toBeNull()
    expect(within(row('ses_wait_new')).queryByRole('button', { name: 'Snooze' })).toBeNull()
  })
})
