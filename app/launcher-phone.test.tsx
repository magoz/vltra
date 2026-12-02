import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { stubCloseWatcher } from '@/app/testing/close-watcher'
import { fakeActions, TestDashboard, testLocation } from '@/app/testing/dashboard-fixtures'
import type { FakeValues } from '@/app/testing/dashboard-fixtures'
import { phoneFetch, stubPhone } from '@/app/testing/phone'
import { hour, launcherList, now, vltraLive } from '@/app/testing/vltra-scenario'
import type { VltraScreen } from '@/app/vltra-href'
import type { LauncherEntry, LauncherList, LauncherWorktree } from '@/lib/data/vltra/types'

const minute = 60_000

const tally = { blocked: 0, working: 0, finished: 0, handled: 0 }

const oo = '/home/me/dev/repos/o-o'

/** What differs on some o-o worktrees: w5 works, w9 finished, w12's PR merged. */
const ooChanges = new Map<number, Partial<LauncherWorktree>>([
  [5, { sessions: { ...tally, working: 1 } }],
  [9, { sessions: { ...tally, finished: 1 } }],
  [12, { pr: { state: 'merged', number: 3 } }]
])

/** An o-o worktree `feat/wN`, active `N` hours ago. */
const ooWorktree = (n: number): LauncherWorktree => ({
  directory: `${oo}-w${n}`,
  branch: `feat/w${n}`,
  owner: 'dotfiles',
  pr: { state: 'none' },
  sessions: tally,
  activeAt: now - n * hour,
  ...ooChanges.get(n)
})

/** o-o with 13 worktrees in the launcher's order (latest first); subs, a plain folder. */
const ooEntry: LauncherEntry = {
  kind: 'repo',
  name: 'o-o',
  directory: oo,
  branch: 'main',
  sessions: tally,
  lastActivity: now - 10 * minute,
  worktrees: Array.from({ length: 13 }, (_, index) => ooWorktree(index + 1))
}

const subsEntry: LauncherEntry = {
  kind: 'folder',
  name: 'subs',
  directory: '/home/me/subs',
  sessions: tally,
  worktrees: []
}

const phoneList = (): LauncherList => {
  const list = launcherList()

  return {
    ...list,
    entries: [...list.entries.slice(0, 1), ooEntry, ...list.entries.slice(1), subsEntry]
  }
}

const renderPhone = (
  options: {
    readonly screen?: VltraScreen
    readonly project?: string
    readonly values?: Partial<FakeValues>
  } = {}
) => {
  const actions = fakeActions(undefined, options.values)

  phoneFetch({ list: phoneList() })
  render(
    <TestDashboard
      live={vltraLive()}
      now={now}
      actions={actions.actions}
      screen={options.screen ?? 'agents'}
      project={options.project}
    />
  )

  // Opening a session also marks it viewed in OpenCode; these tests follow the other actions.
  return { calls: () => actions.calls.filter(call => call.action !== 'markViewed') }
}

const launcher = () => screen.getByRole('dialog')

/** The radio rows (repositories, unfolded worktrees, or matches), by their text. */
const rows = () => within(launcher()).getAllByRole('radio')

const row = (text: string) => {
  const found = rows().find(item => item.textContent?.startsWith(text))

  if (found === undefined) throw new Error(`no row ${text}`)

  return found
}

const selected = () => rows().filter(item => item.getAttribute('aria-checked') === 'true')

/** The dock's `IN` line. */
const target = () => within(launcher()).getByText('In').nextElementSibling?.textContent

const button = (name: string | RegExp) => within(launcher()).getByRole('button', { name })

const openLauncher = async () => {
  fireEvent.click(screen.getByRole('button', { name: 'New (launcher)' }))
  await waitFor(() => expect(rows().length).toBeGreaterThan(1))
}

beforeEach(() => {
  window.localStorage.clear()
  stubPhone()
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('the launcher on the phone', () => {
  it('lists repositories and folders with what goes on there, the first selected, search not focused', async () => {
    renderPhone()

    await openLauncher()

    expect(within(launcher()).getByRole('heading', { name: 'New session' })).toBeTruthy()
    expect(document.activeElement).not.toBe(
      within(launcher()).getByRole('textbox', { name: 'Find a repo or worktree' })
    )
    expect(rows().map(item => item.textContent)).toEqual([
      'vltra4 need you · 2 working · 1m',
      'o-o10m',
      'box5h',
      'anvil',
      'subs'
    ])
    expect(within(row('vltra')).getByText('4 need you').className).toContain('text-attention')

    // Right of each: the worktree count (a fold button), the branch, or `folder`.
    expect(button('3 worktrees in vltra').textContent).toBe('3')
    expect(button('13 worktrees in o-o').getAttribute('aria-expanded')).toBe('false')
    expect(row('box').parentElement?.textContent).toBe('box5hmain')
    expect(row('subs').parentElement?.textContent).toBe('subsfolder')

    expect(selected()).toEqual([row('vltra')])
    expect(target()).toBe('vltra · main')
  })

  it("unfolds a repository's worktrees, busy ones first, ten then the rest on demand", async () => {
    renderPhone()

    await openLauncher()

    fireEvent.click(button('13 worktrees in o-o'))

    expect(button('13 worktrees in o-o').getAttribute('aria-expanded')).toBe('true')
    // Unfolding does not select.
    expect(target()).toBe('vltra · main')

    const branches = () =>
      Array.from(launcher().querySelectorAll('li[data-kind="worktree"]'), item =>
        item.textContent?.replace(/^└/, '')
      )

    expect(branches()).toEqual([
      'feat/w55h1 working',
      'feat/w99h1 needs you',
      'feat/w11h',
      'feat/w22h',
      'feat/w33h',
      'feat/w44h',
      'feat/w66h',
      'feat/w77h',
      'feat/w88h',
      'feat/w1010h'
    ])
    expect(within(row('└feat/w9')).getByText('1 needs you').className).toContain('text-attention')

    fireEvent.click(button('3 more · show'))

    expect(branches().slice(10)).toEqual([
      'feat/w1111h',
      'feat/w1212hmerged · retire',
      'feat/w1313h'
    ])
    expect(within(launcher()).queryByRole('button', { name: /more · show/ })).toBeNull()

    fireEvent.click(button('13 worktrees in o-o'))
    expect(branches()).toEqual([])
  })

  it('selects a tapped row; the dock acts there', async () => {
    const { calls } = renderPhone()

    await openLauncher()

    fireEvent.click(button('13 worktrees in o-o'))
    fireEvent.click(row('└feat/w9'))

    expect(selected()).toEqual([row('└feat/w9')])
    expect(target()).toBe('o-o · feat/w9')

    fireEvent.click(row('subs'))
    expect(target()).toBe('subs')
    // A plain folder has no worktrees.
    expect(button('New worktree…').hasAttribute('disabled')).toBe(true)

    fireEvent.click(row('o-o'))
    expect(target()).toBe('o-o · main')

    fireEvent.click(button('New session'))

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(calls()).toEqual([{ action: 'newSession', input: { directory: oo } }])
    expect(testLocation()).toBe('/?session=ses_opened')
  })

  it('folding the selected worktree away selects its repository', async () => {
    renderPhone()

    await openLauncher()

    fireEvent.click(button('13 worktrees in o-o'))
    fireEvent.click(row('└feat/w3'))
    fireEvent.click(button('13 worktrees in o-o'))

    expect(target()).toBe('o-o · main')
  })

  it('searches into one flat list, the match marked, the first match selected', async () => {
    renderPhone()

    await openLauncher()

    fireEvent.change(within(launcher()).getByRole('textbox', { name: 'Find a repo or worktree' }), {
      target: { value: 'done' }
    })

    expect(within(launcher()).getByRole('radiogroup', { name: 'Matches' })).toBeTruthy()
    expect(rows().map(item => item.textContent)).toEqual(['vltrafeat/done'])

    const marked = rows()[0]?.querySelector('mark')

    expect(marked?.textContent).toBe('done')
    expect(marked?.className).toContain('text-attention')
    expect(target()).toBe('vltra · feat/done')

    fireEvent.change(within(launcher()).getByRole('textbox', { name: 'Find a repo or worktree' }), {
      target: { value: 'w1' }
    })

    // Repositories and worktrees together; a tap moves the selection.
    expect(rows().length).toBeGreaterThan(1)
    expect(selected()).toEqual([rows()[0]])

    const second = rows()[1]

    if (second === undefined) throw new Error('no second match')

    fireEvent.click(second)
    expect(selected()).toEqual([second])
  })

  it('creates a worktree from the form: task, suggested branch, Create', async () => {
    const { calls } = renderPhone()

    await openLauncher()

    fireEvent.click(row('o-o'))
    fireEvent.click(button('New worktree…'))

    expect(within(launcher()).getByRole('heading', { name: 'New worktree in o-o' })).toBeTruthy()

    const task = within(launcher()).getByRole('textbox', { name: 'Task' })

    expect(document.activeElement).toBe(task)

    fireEvent.change(task, { target: { value: 'Port the worker' } })
    // Enter is a new line on the phone, never Create.
    fireEvent.keyDown(task, { key: 'Enter' })
    expect(calls()).toEqual([])

    await waitFor(() =>
      expect(within(launcher()).getByRole('textbox', { name: 'Branch' })).toHaveProperty(
        'value',
        'feat/suggested-name'
      )
    )
    expect(within(launcher()).getByText('suggested').className).toContain('text-attention')

    fireEvent.click(button('Create worktree'))

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(calls().at(-1)).toEqual({
      action: 'launch',
      input: { repoDir: oo, branch: 'feat/suggested-name', task: 'Port the worker' }
    })
    expect(await screen.findByText('Provisioning feat/suggested-name…')).toBeTruthy()
  })

  it("opens on the form from a project's page, the task focused", async () => {
    renderPhone({ screen: 'projects', project: 'prj_box' })

    fireEvent.click(await screen.findByRole('button', { name: 'New worktree…' }))

    expect(
      await within(launcher()).findByRole('heading', { name: 'New worktree in box' })
    ).toBeTruthy()
    await waitFor(() =>
      expect(document.activeElement).toBe(within(launcher()).getByRole('textbox', { name: 'Task' }))
    )
  })
})

describe("Android's back", () => {
  it('returns from the form to the list, the task kept, then closes the launcher', async () => {
    const back = stubCloseWatcher()

    renderPhone()

    await openLauncher()

    fireEvent.click(button('New worktree…'))
    fireEvent.change(within(launcher()).getByRole('textbox', { name: 'Task' }), {
      target: { value: 'Keep me' }
    })

    expect(back.count()).toBe(1)
    expect(back.back()).toBe(true)

    expect(within(launcher()).getByRole('heading', { name: 'New session' })).toBeTruthy()
    expect(within(launcher()).queryByRole('textbox', { name: 'Task' })).toBeNull()

    fireEvent.click(button('New worktree…'))
    expect(within(launcher()).getByRole('textbox', { name: 'Task' })).toHaveProperty(
      'value',
      'Keep me'
    )

    fireEvent.click(button('Back to the list'))
    expect(back.back()).toBe(true)

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(back.count()).toBe(0)
  })

  it('closes a sheet, and only the sheet over an open chat', async () => {
    const back = stubCloseWatcher()

    phoneFetch()
    render(
      <TestDashboard
        live={vltraLive()}
        now={now}
        actions={fakeActions().actions}
        session="ses_done_new"
      />
    )

    fireEvent.click(screen.getByRole('button', { name: 'More' }))
    expect(within(screen.getByRole('dialog')).getByText('Session')).toBeTruthy()

    expect(back.back()).toBe(true)

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    // The chat stays; with no overlay left, back is the browser's again (the chat's entry).
    expect(screen.getByRole('region', { name: 'Session' })).toBeTruthy()
    expect(testLocation()).toBe('/?session=ses_done_new')
    expect(back.back()).toBe(false)
  })

  it('closes the usage sheet', async () => {
    const back = stubCloseWatcher()

    phoneFetch()
    render(<TestDashboard live={vltraLive()} now={now} actions={fakeActions().actions} />)

    fireEvent.click(await screen.findByRole('button', { name: 'Usage left' }))
    expect(screen.getByRole('dialog', { name: 'Usage left' })).toBeTruthy()

    back.back()

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('leaves the desktop launcher to Escape', async () => {
    // The desktop layout (no phone stub).
    vi.unstubAllGlobals()

    const back = stubCloseWatcher()

    phoneFetch({ list: phoneList() })
    render(<TestDashboard live={vltraLive()} now={now} actions={fakeActions().actions} />)

    fireEvent.click(screen.getByRole('button', { name: /New session/ }))
    await waitFor(() => expect(screen.getByRole('dialog')).toBeTruthy())

    expect(back.count()).toBe(0)
  })
})
