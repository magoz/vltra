import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { fakeActions, TestDashboard, testLocation } from '@/app/testing/dashboard-fixtures'
import type { NavCall } from '@/app/testing/dashboard-fixtures'
import { vltraLive, now, rowIDs } from '@/app/testing/vltra-scenario'
import type { LiveVltra } from '@/lib/data/vltra/board'

const renderFocus = (
  options: {
    readonly project?: string
    readonly session?: string
    readonly live?: LiveVltra
  } = {}
) => {
  const actions = fakeActions()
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

const press = (key: string, target: Element = document.body) => fireEvent.keyDown(target, { key })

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

describe('focus mode', () => {
  it('is the default: the needs-me list and a quiet right side, no board', () => {
    renderFocus()

    expect(screen.queryByRole('tablist', { name: 'Columns' })).toBeNull()
    expect(screen.queryByRole('region', { name: 'Working' })).toBeNull()
    expect(headerTab('Focus').getAttribute('aria-current')).toBe('page')
    expect(within(pane()).getByText('Pick a session on the left')).toBeTruthy()
    expect(testLocation()).toBe('/')
  })

  it('lists only blocked, then finished, each newest first', () => {
    renderFocus()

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

  it("ignores Agents' project filter: everything that needs me", () => {
    renderFocus({ project: 'other' })

    expect(rowIDs(list())).toEqual(['ses_wait_new', 'ses_wait_old', 'ses_done_new', 'ses_done_old'])
    expect(screen.queryByRole('button', { name: 'Clear the Other filter' })).toBeNull()
  })

  it('opens a clicked row inline: its OpenCode chat, no Summary tab', () => {
    const { live, calls } = renderFocus()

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
    const { live } = renderFocus({ session: 'ses_busy' })

    expect(rowIDs(list())).not.toContain('ses_busy')
    expect(iframe()?.getAttribute('src')).toBe(webLink(live, 'ses_busy'))
  })

  it('opens the next session when the open one is handled, then the empty state', async () => {
    const { live, calls } = renderFocus({ live: finishedOnly() })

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
    const { live } = renderFocus()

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
    const { live, calls } = renderFocus({ live: finishedOnly() })

    open('Done old')
    fireEvent.click(within(pane()).getByRole('button', { name: 'Done' }))

    expect(iframe()?.getAttribute('src')).toBe(webLink(live, 'ses_done_new'))
    expect(testLocation()).toBe('/?session=ses_done_new')
    await waitFor(() =>
      expect(calls()).toEqual([{ action: 'markHandled', input: { sessionID: 'ses_done_old' } }])
    )
  })

  it('goes back to the list from a full-screen session (phone)', () => {
    renderFocus()

    expect(pane().className).toContain('max-lg:hidden')

    open('Wait old')
    fireEvent.click(within(pane()).getByRole('button', { name: 'Back to Vltra' }))

    expect(pane().className).toContain('max-lg:hidden')
    expect(within(pane()).getByText('Pick a session on the left')).toBeTruthy()
    expect(testLocation()).toBe('/')
  })
})

describe('tabs', () => {
  it('switches Focus ↔ Agents in place, keeping the filter and the open session', () => {
    const { navigations } = renderFocus({ project: 'prj_vltra', session: 'ses_done_old' })

    fireEvent.click(headerTab('Agents'))

    expect(screen.getByRole('region', { name: 'Working' })).toBeTruthy()
    expect(screen.queryByText('Blocked')).toBeNull()
    expect(testLocation()).toBe('/?view=agents&project=prj_vltra&session=ses_done_old')
    // On the board, the session is the split's chat beside the columns.
    expect(within(pane()).getByRole('heading', { name: 'Done old' })).toBeTruthy()
    expect(headerTab('Agents').getAttribute('aria-current')).toBe('page')

    // `b` no longer toggles Focus ↔ Agents.
    press('b')

    expect(screen.getByRole('region', { name: 'Working' })).toBeTruthy()

    fireEvent.click(headerTab('Focus'))

    expect(screen.queryByRole('region', { name: 'Working' })).toBeNull()
    expect(testLocation()).toBe('/?project=prj_vltra&session=ses_done_old')
    expect(navigations).toEqual([
      { kind: 'show', screen: 'agents', project: 'prj_vltra' },
      { kind: 'show', screen: 'focus', project: 'prj_vltra' }
    ])
  })

  it('the logo opens Focus in place, keeping the open session', () => {
    const { navigations } = renderFocus({ session: 'ses_done_old' })

    press('3')

    const logo = headerTab('Vltra')

    expect(logo.getAttribute('href')).toBe('/?session=ses_done_old')
    expect(logo.getAttribute('aria-current')).toBeNull()

    fireEvent.click(logo)

    expect(testLocation()).toBe('/?session=ses_done_old')
    expect(headerTab('Focus').getAttribute('aria-current')).toBe('page')
    expect(navigations.at(-1)).toEqual({ kind: 'show', screen: 'focus' })
  })

  it('switches with 1 / 2 / 3, all on the one page', () => {
    const { navigations } = renderFocus({ project: 'prj_vltra' })

    expect(screen.queryByRole('group', { name: 'Agents view' })).toBeNull()

    press('2')

    expect(screen.getByRole('region', { name: 'Working' })).toBeTruthy()
    expect(testLocation()).toBe('/?view=agents&project=prj_vltra')

    press('3')

    expect(testLocation()).toBe('/?view=projects')
    expect(headerTab('Projects').getAttribute('aria-current')).toBe('page')
    // From Projects, Focus and Agents start unfiltered.
    expect(headerTab('Agents').getAttribute('href')).toBe('/?view=agents')

    press('2')

    expect(screen.getByRole('region', { name: 'Working' })).toBeTruthy()

    press('1')

    expect(screen.queryByRole('region', { name: 'Working' })).toBeNull()
    expect(testLocation()).toBe('/')
    expect(navigations).toEqual([
      { kind: 'show', screen: 'agents', project: 'prj_vltra' },
      { kind: 'show', screen: 'projects', project: undefined },
      { kind: 'show', screen: 'agents', project: undefined },
      { kind: 'show', screen: 'focus', project: undefined }
    ])
  })

  it('⌘1–⌘9 (or ⌃1–⌃9) open the Nth session of the list, from any tab; ⌘⌥1–⌘⌥3 switch tabs', () => {
    renderFocus()

    const chord = (code: string, altKey = false) =>
      fireEvent.keyDown(document.body, { key: code.slice(-1), code, metaKey: true, altKey })

    chord('Digit3')

    expect(testLocation()).toBe('/?session=ses_done_new')

    chord('Digit2', true)

    expect(testLocation()).toBe('/?view=agents&session=ses_done_new')

    // From another tab, the Nth session opens in Focus.
    chord('Digit1')

    expect(testLocation()).toBe('/?session=ses_wait_new')

    chord('Digit3', true)

    expect(testLocation()).toBe('/?view=projects&session=ses_wait_new')

    // Past the end of the list, nothing happens (and the browser still does not get it).
    const past = new KeyboardEvent('keydown', {
      key: '9',
      code: 'Digit9',
      metaKey: true,
      bubbles: true,
      cancelable: true
    })

    document.body.dispatchEvent(past)

    expect(past.defaultPrevented).toBe(true)
    expect(testLocation()).toBe('/?view=projects&session=ses_wait_new')

    // Ctrl does the same.
    fireEvent.keyDown(document.body, { key: '3', code: 'Digit3', ctrlKey: true })

    expect(testLocation()).toBe('/?session=ses_done_new')
  })

  it("switches with the phone's tabs, keeping the filter between Focus and Agents", () => {
    const { navigations } = renderFocus({ project: 'prj_vltra' })

    expect(tab('Focus').getAttribute('aria-current')).toBe('page')

    fireEvent.click(tab('Agents'))

    expect(screen.getByRole('region', { name: 'Working' })).toBeTruthy()
    expect(testLocation()).toBe('/?view=agents&project=prj_vltra')
    expect(tab('Agents').getAttribute('aria-current')).toBe('page')

    fireEvent.click(tab('Projects'))

    expect(testLocation()).toBe('/?view=projects')
    expect(tab('Projects').getAttribute('aria-current')).toBe('page')

    // Focus is the needs-me list, whichever tab was showing last.
    fireEvent.click(tab('Focus'))

    expect(screen.queryByRole('region', { name: 'Working' })).toBeNull()
    expect(testLocation()).toBe('/')
    expect(navigations).toEqual([
      { kind: 'show', screen: 'agents', project: 'prj_vltra' },
      { kind: 'show', screen: 'projects', project: undefined },
      { kind: 'show', screen: 'focus', project: undefined }
    ])
  })
})

describe('keyboard', () => {
  it('j / k move a cursor, Enter opens on the right (the cursor gives way), Escape clears', () => {
    const { live } = renderFocus()

    // Nothing is marked until the keys move.
    expect(cursorID()).toBeUndefined()

    press('j')
    expect(cursorID()).toBe('ses_wait_new')

    press('ArrowDown')
    press('j')
    press('j')
    press('k')
    expect(cursorID()).toBe('ses_done_new')

    press('Enter')

    expect(iframe()?.getAttribute('src')).toBe(webLink(live, 'ses_done_new'))
    // Only the open session is marked now.
    expect(cursorID()).toBeUndefined()
    expect(row('ses_done_new').querySelector('[data-selected="true"]')).not.toBeNull()

    press('Escape')

    expect(iframe()).toBeNull()
    expect(within(pane()).getByText('Pick a session on the left')).toBeTruthy()
    expect(testLocation()).toBe('/')
  })

  it('h marks the focused finished session handled and opens the next', async () => {
    const { live, calls } = renderFocus()

    // Blocked sessions are answered, not handled.
    press('h')
    expect(calls()).toEqual([])

    press('j')
    press('j')
    press('j')
    press('h')

    expect(rowIDs(list())).toEqual(['ses_wait_new', 'ses_wait_old', 'ses_done_old'])
    expect(row('ses_done_old').querySelector('[data-selected="true"]')).not.toBeNull()
    expect(iframe()?.getAttribute('src')).toBe(webLink(live, 'ses_done_old'))

    await waitFor(() =>
      expect(calls()).toEqual([{ action: 'markHandled', input: { sessionID: 'ses_done_new' } }])
    )
  })

  it('h handles the open session when the focused row is blocked', async () => {
    const { live, calls } = renderFocus({ session: 'ses_done_old' })

    // Only the open session is marked; the keys start from it.
    expect(cursorID()).toBeUndefined()

    press('k')
    press('k')
    press('k')
    expect(cursorID()).toBe('ses_wait_new')

    press('h')

    await waitFor(() =>
      expect(calls()).toEqual([{ action: 'markHandled', input: { sessionID: 'ses_done_old' } }])
    )
    // The last one: the one before it opens.
    expect(iframe()?.getAttribute('src')).toBe(webLink(live, 'ses_done_new'))
  })

  it('⌘D marks the open session done and opens the next, not a blocked one', async () => {
    const { live, calls } = renderFocus({ session: 'ses_done_new' })

    // `fireEvent` is false once the default is prevented.
    const commandD = () =>
      fireEvent.keyDown(document.body, { key: 'd', code: 'KeyD', metaKey: true })

    // Taken from the browser (no bookmark), whatever it does.
    expect(commandD()).toBe(false)
    expect(rowIDs(list())).toEqual(['ses_wait_new', 'ses_wait_old', 'ses_done_old'])
    expect(iframe()?.getAttribute('src')).toBe(webLink(live, 'ses_done_old'))

    open('Wait old')
    commandD()

    await waitFor(() =>
      expect(calls()).toEqual([{ action: 'markHandled', input: { sessionID: 'ses_done_new' } }])
    )
    expect(iframe()?.getAttribute('src')).toBe(webLink(live, 'ses_wait_old'))
  })
})

describe('snooze', () => {
  const dialog = () => screen.getByRole('dialog')

  it('a row snoozes until a day: it leaves the list for Snoozed, and the next opens', async () => {
    const { live, calls } = renderFocus({ live: finishedOnly(), session: 'ses_done_old' })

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
    const { calls } = renderFocus({ session: 'ses_done_new' })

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
    const { calls } = renderFocus({ session: 'ses_done_new' })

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
    const { calls } = renderFocus({ session: 'ses_done_new' })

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

  it("Resnooze in Snoozed picks a new time; the toast's Undo restores the old one", async () => {
    const live = finishedOnly()
    const old = live.rows.get('ses_done_old')
    const until = now + 60 * 60 * 1000

    if (old === undefined) throw new Error('no row ses_done_old')

    // Undo reads the old snooze as still ahead by the wall clock.
    vi.useFakeTimers({ toFake: ['Date'], now })
    onTestFinished(() => {
      vi.useRealTimers()
    })

    const { calls } = renderFocus({
      live: { ...live, rows: new Map(live.rows).set(old.id, { ...old, snoozedUntil: until }) }
    })

    const snoozed = screen.getByRole('region', { name: 'Snoozed' })

    fireEvent.click(within(snoozed).getByRole('button', { name: /Snoozed/ }))
    fireEvent.click(within(snoozed).getByRole('button', { name: 'Resnooze' }))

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
    renderFocus({ session: 'ses_wait_new' })

    press('s')

    expect(screen.queryByRole('dialog')).toBeNull()
    expect(within(row('ses_wait_new')).queryByRole('button', { name: 'Snooze' })).toBeNull()
  })
})
