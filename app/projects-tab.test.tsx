import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { toast } from 'sonner'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { pressKey } from '@/app/testing/keys'
import { fakeActions, TestDashboard, testLocation } from '@/app/testing/dashboard-fixtures'
import type { FakeValues, NavCall } from '@/app/testing/dashboard-fixtures'
import {
  launcherFetch,
  launcherList,
  now,
  rowIDs,
  vltraDone,
  vltraLive,
  vltraPi,
  withBranches
} from '@/app/testing/vltra-scenario'
import { VltraActionResult } from '@/app/vltra-action-result'
import type { VltraActions } from '@/app/vltra-actions'
import type { LauncherList } from '@/lib/data/vltra/types'

const vltra = '/home/me/dev/repos/vltra'

const featX = '/home/me/.local/share/opencode/worktree/vltra/feat-x'

const vltraOld = '/home/me/dev/repos/vltra-feat-old'

/** The scenario's list with a second worktree Vltra can retire (`feat/old`, its PR closed). */
const twoToRetire = (): LauncherList => {
  const list = launcherList()

  return {
    ...list,
    entries: list.entries.map(entry =>
      entry.kind === 'repo' && entry.name === 'vltra'
        ? {
            ...entry,
            worktrees: [
              ...entry.worktrees,
              {
                directory: vltraOld,
                branch: 'feat/old',
                owner: 'dotfiles',
                pr: { state: 'closed', number: 2, url: 'https://github.com/o/vltra/pull/2' },
                sessions: { blocked: 0, working: 0, finished: 0, handled: 0 },
                activeAt: now - 3 * 24 * 60 * 60 * 1000
              }
            ]
          }
        : entry
    )
  }
}

const idleA = '/home/me/dev/repos/vltra-mock-a'

const idleB = '/home/me/dev/repos/vltra-mock-b'

/** The scenario's list with two idle worktrees (no PR, nothing running), one of them Pi's. */
const twoIdle = (): LauncherList => {
  const list = launcherList()

  const idle = (directory: string, branch: string, owner: 'dotfiles' | 'other') => ({
    directory,
    branch,
    owner,
    pr: { state: 'none' as const },
    sessions: { blocked: 0, working: 0, finished: 0, handled: 0 },
    activeAt: now - 5 * 24 * 60 * 60 * 1000
  })

  return {
    ...list,
    entries: list.entries.map(entry =>
      entry.kind === 'repo' && entry.name === 'vltra'
        ? {
            ...entry,
            worktrees: [
              ...entry.worktrees,
              idle(idleA, 'mock/a', 'dotfiles'),
              idle(idleB, 'mock/b', 'other')
            ]
          }
        : entry
    )
  }
}

const renderProjects = (
  options: {
    readonly project?: string
    readonly list?: LauncherList
    /** What `retireWorktree` answers for a directory (else success). */
    readonly refuse?: ReadonlyMap<string, string>
    /** What the value actions answer (a retired branch's fate, the branch deletions). */
    readonly values?: Partial<FakeValues>
  } = {}
) => {
  const actions = fakeActions(undefined, options.values)
  const navigations: Array<NavCall> = []
  const refuse = options.refuse ?? new Map<string, string>()

  const retireWorktree: VltraActions['retireWorktree'] = input =>
    actions.actions.retireWorktree(input).then(result => {
      const message = refuse.get(input.directory)

      return message === undefined ? result : VltraActionResult.Error({ message })
    })

  vi.stubGlobal('fetch', vi.fn(launcherFetch(options.list)))
  render(
    <TestDashboard
      live={vltraLive()}
      now={now}
      actions={{ ...actions.actions, retireWorktree }}
      screen="projects"
      project={options.project}
      navigations={navigations}
    />
  )

  // Opening a session also marks it viewed in OpenCode; these tests follow the other actions.
  return { calls: () => actions.calls.filter(call => call.action !== 'markViewed'), navigations }
}

const projectList = () => screen.getByRole('complementary', { name: 'Project list' })

const listed = () =>
  Array.from(projectList().querySelectorAll('a[data-project]'), row => row.textContent)

const selected = () =>
  projectList().querySelector('a[aria-current="true"]')?.getAttribute('data-project')

const page = (name: string) => screen.getByRole('article', { name })

/** The list has the launcher's repositories once its list loads. */
const loaded = () => waitFor(() => expect(listed()).toHaveLength(3))

const chip = (name: RegExp) => within(page('vltra')).getByRole('button', { name })

const worktreeRow = (directory: string) => {
  const found = document.querySelector(`main [data-worktree="${directory}"]`)

  if (!(found instanceof HTMLElement)) throw new Error(`no worktree ${directory}`)

  return found
}

const pane = () => screen.queryByRole('region', { name: 'Session' })

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('the project list', () => {
  it('lists projects by latest activity with what is there, Other last, quiet ones folded', async () => {
    renderProjects()

    await loaded()

    expect(listed()).toEqual([
      'vltranow4 need you · 3 working · 1 PR · 2 to retire',
      'box5h1 done',
      'Other10m1 done'
    ])
    expect(within(projectList()).getByText('4 need you').className).toContain('text-attention')

    const fold = within(projectList()).getByRole('button', { name: /1 quiet for 30 days/ })

    expect(fold.getAttribute('aria-expanded')).toBe('false')

    fireEvent.click(fold)

    expect(listed().at(-1)).toBe('anvilno sessions yet')
  })

  it('shows the first project without a selection; a click selects in the URL', async () => {
    const { navigations } = renderProjects()

    await loaded()

    expect(selected()).toBe('prj_vltra')
    expect(page('vltra')).toBeTruthy()
    expect(testLocation()).toBe('/?view=projects')

    const box = within(projectList()).getByRole('link', { name: /^box/ })

    expect(box.getAttribute('href')).toBe('/?view=projects&project=prj_box')

    fireEvent.click(box)

    expect(navigations).toEqual([{ kind: 'filter', project: 'prj_box' }])
    expect(testLocation()).toBe('/?view=projects&project=prj_box')
    expect(selected()).toBe('prj_box')
    expect(page('box')).toBeTruthy()
  })

  it('finds a project by name, the quiet ones too', async () => {
    renderProjects()

    await loaded()

    fireEvent.change(screen.getByRole('textbox', { name: 'Find a project' }), {
      target: { value: 'anv' }
    })

    expect(listed()).toEqual(['anvilno sessions yet'])
  })

  it('opens the fold for a quiet project it shows', async () => {
    renderProjects({ project: '/home/me/dev/repos/anvil' })

    await waitFor(() => expect(selected()).toBe('/home/me/dev/repos/anvil'))
    expect(page('anvil')).toBeTruthy()
  })
})

describe('keyboard', () => {
  it('j / k and the arrows select projects, / finds, Enter opens Agents filtered', async () => {
    const { navigations } = renderProjects()

    await loaded()

    pressKey('j')
    expect(selected()).toBe('prj_box')

    pressKey('ArrowDown')
    expect(selected()).toBe('other')

    // The end of the list, while the quiet fold is shut.
    pressKey('j')
    expect(selected()).toBe('other')

    fireEvent.click(within(projectList()).getByRole('button', { name: /quiet for 30 days/ }))
    pressKey('j')
    expect(selected()).toBe('/home/me/dev/repos/anvil')

    pressKey('k')
    pressKey('ArrowUp')
    expect(selected()).toBe('prj_box')

    const find = screen.getByRole('textbox', { name: 'Find a project' })

    pressKey('/')
    expect(document.activeElement).toBe(find)
    find.blur()

    pressKey('Enter')

    expect(navigations.at(-1)).toEqual({ kind: 'show', screen: 'agents', project: 'prj_box' })
    expect(testLocation()).toBe('/?project=prj_box')
  })
})

describe('a project page', () => {
  it('has the name, path and counts, and New session in the repository', async () => {
    const { calls, navigations } = renderProjects()

    await loaded()

    const vltraPage = page('vltra')

    expect(within(vltraPage).getByRole('heading', { name: 'vltra' })).toBeTruthy()
    expect(within(vltraPage).getByText('~/dev/repos/vltra · 3 worktrees · 2 done')).toBeTruthy()

    fireEvent.click(within(vltraPage).getByRole('button', { name: 'New session' }))

    await waitFor(() =>
      expect(calls()).toEqual([{ action: 'newSession', input: { directory: vltra } }])
    )
    await waitFor(() => expect(navigations).toEqual([{ kind: 'open', session: 'ses_opened' }]))
  })

  it('New worktree… opens the launcher on the form, the repository chosen', async () => {
    renderProjects()

    await loaded()

    fireEvent.click(within(page('vltra')).getByRole('button', { name: 'New worktree…' }))

    expect(
      await within(screen.getByRole('dialog')).findByText('New worktree in vltra')
    ).toBeTruthy()
  })

  it('has no start buttons for Other', async () => {
    renderProjects({ project: 'other' })

    await loaded()

    expect(within(page('Other')).queryByRole('button', { name: 'New session' })).toBeNull()
    expect(within(page('Other')).getByText('sessions outside a repository · 1 done')).toBeTruthy()
  })

  it('Now lists what needs you, then what works; a click opens the chat beside the page', async () => {
    renderProjects()

    await loaded()

    const now = within(page('vltra')).getByRole('list', { name: 'Now' })

    expect(rowIDs(now).slice(0, 4)).toEqual([
      'ses_wait_new',
      'ses_wait_old',
      'ses_done_new',
      'ses_done_old'
    ])
    expect(rowIDs(now).toSorted()).toEqual(
      [
        'ses_busy',
        'ses_done_new',
        'ses_done_old',
        'ses_retry',
        'ses_run',
        'ses_wait_new',
        'ses_wait_old'
      ].toSorted()
    )
    // Where it runs, by its worktree's branch.
    expect(now.querySelector('li[data-session="ses_retry"]')?.textContent).toContain('feat/x · ')

    fireEvent.click(within(now).getByRole('link', { name: 'Busy run' }))

    expect(pane()?.querySelector('iframe')?.getAttribute('title')).toBe('Busy run')
    expect(page('vltra')).toBeTruthy()

    pressKey('Escape')
    expect(pane()).toBeNull()
  })

  it('says when nothing is going on', async () => {
    renderProjects({ project: 'prj_box' })

    await loaded()

    expect(within(page('box')).getByText('Nothing going on')).toBeTruthy()
  })
})

describe('worktrees', () => {
  it('filters by stage with counts, opening on In progress', async () => {
    renderProjects()

    await waitFor(() => expect(chip(/^In progress/).textContent).toBe('In progress1'))

    expect(chip(/^In progress/).getAttribute('aria-pressed')).toBe('true')
    expect(chip(/^In review/).textContent).toBe('In review0')
    expect(chip(/^Idle/).textContent).toBe('Idle0')
    expect(chip(/^Merged/).textContent).toBe('Merged2')

    const progress = within(worktreeRow(featX))

    expect(progress.getByText('feat/x')).toBeTruthy()
    expect(progress.getByText('1 working')).toBeTruthy()
    expect(progress.getByRole('link', { name: '#7 open' }).getAttribute('href')).toBe(
      'https://github.com/o/vltra/pull/7'
    )
    expect(progress.getByRole('link', { name: '#4' })).toBeTruthy()
    // Busy: no Retire.
    expect(progress.queryByRole('button', { name: 'Retire' })).toBeNull()

    fireEvent.click(chip(/^Merged/))

    expect(chip(/^Merged/).getAttribute('aria-pressed')).toBe('true')
    expect(document.querySelector(`main [data-worktree="${featX}"]`)).toBeNull()
    expect(within(worktreeRow(vltraDone)).getByText('#5 merged')).toBeTruthy()

    const pi = within(worktreeRow(vltraPi))

    expect(pi.getByText('pi')).toBeTruthy()
    expect(pi.getByText('#3 closed').className).toContain('text-destructive')
    expect(pi.getByRole('button', { name: 'Retire' })).toBeTruthy()
  })

  it('remembers the chip per project while the page lives', async () => {
    renderProjects()

    await waitFor(() => chip(/^Merged/))
    fireEvent.click(chip(/^Merged/))

    pressKey('j')
    pressKey('k')

    expect(chip(/^Merged/).getAttribute('aria-pressed')).toBe('true')
  })

  it('retires one worktree from its row after a confirmation', async () => {
    const { calls } = renderProjects()

    await waitFor(() => chip(/^Merged/))
    fireEvent.click(chip(/^Merged/))
    fireEvent.click(within(worktreeRow(vltraDone)).getByRole('button', { name: 'Retire' }))

    const confirm = await screen.findByRole('alertdialog', { name: 'Retire feat/done?' })

    fireEvent.click(within(confirm).getByRole('button', { name: 'Retire' }))

    await waitFor(() =>
      expect(calls()).toEqual([
        { action: 'retireWorktree', input: { projectID: 'prj_vltra', directory: vltraDone } }
      ])
    )
    expect(await screen.findByText('Retired feat/done')).toBeTruthy()
  })

  it('says what became of the branch: deleted, or kept with why', async () => {
    renderProjects({
      values: {
        retired: input =>
          input.directory === vltraDone
            ? { branch: { name: 'feat/done', outcome: 'deleted' } }
            : {
                branch: {
                  name: 'pi/thing',
                  outcome: 'kept',
                  reason: '3 commits only on this machine'
                }
              }
      }
    })

    await waitFor(() => chip(/^Merged/))
    fireEvent.click(chip(/^Merged/))

    for (const directory of [vltraDone, vltraPi]) {
      fireEvent.click(within(worktreeRow(directory)).getByRole('button', { name: 'Retire' }))
      fireEvent.click(
        within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Retire' })
      )
      await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    }

    expect(await screen.findByText('Retired feat/done and deleted its branch')).toBeTruthy()
    expect(
      await screen.findByText('Retired pi/thing; branch kept: 3 commits only on this machine')
    ).toBeTruthy()
  })

  it('says what became of its test databases', async () => {
    renderProjects({
      values: {
        retired: input =>
          input.directory === vltraDone
            ? {
                branch: { name: 'feat/done', outcome: 'deleted' },
                testDatabases: { outcome: 'removed', count: 1, volumes: 1 }
              }
            : { testDatabases: { outcome: 'unchecked', reason: 'Docker unreachable' } }
      }
    })

    await waitFor(() => chip(/^Merged/))
    fireEvent.click(chip(/^Merged/))

    for (const directory of [vltraDone, vltraPi]) {
      fireEvent.click(within(worktreeRow(directory)).getByRole('button', { name: 'Retire' }))

      const confirm = await screen.findByRole('alertdialog')

      expect(confirm.textContent).toContain('Its Docker containers and named volumes are removed')
      fireEvent.click(within(confirm).getByRole('button', { name: 'Retire' }))
      await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    }

    expect(
      await screen.findByText(
        'Retired feat/done and deleted its branch; test database and volume removed'
      )
    ).toBeTruthy()
    expect(
      await screen.findByText('Retired pi/thing; test databases not checked: Docker unreachable')
    ).toBeTruthy()
  })

  it('retires a Pi worktree from its row, saying worktree-manage does it', async () => {
    const { calls } = renderProjects()

    await waitFor(() => chip(/^Merged/))
    fireEvent.click(chip(/^Merged/))
    fireEvent.click(within(worktreeRow(vltraPi)).getByRole('button', { name: 'Retire' }))

    const confirm = await screen.findByRole('alertdialog', { name: 'Retire pi/thing?' })

    expect(confirm.textContent).toContain('Vltra retires the Pi worktree')
    expect(confirm.textContent).not.toContain('Herdr).')

    fireEvent.click(within(confirm).getByRole('button', { name: 'Retire' }))

    await waitFor(() =>
      expect(calls()).toEqual([
        { action: 'retireWorktree', input: { projectID: 'prj_vltra', directory: vltraPi } }
      ])
    )
    expect(await screen.findByText('Retired pi/thing')).toBeTruthy()
  })
})

describe('retire all', () => {
  it("offers the idle stage's worktrees in one go, ticked, keeping branches GitHub lacks", async () => {
    const { calls } = renderProjects({ list: twoIdle() })

    await loaded()
    fireEvent.click(chip(/^Idle/))

    fireEvent.click(await within(page('vltra')).findByRole('button', { name: 'Retire all 2…' }))

    const dialog = await screen.findByRole('alertdialog', { name: 'Retire 2 idle worktrees' })
    const boxes = within(dialog).getAllByRole('checkbox')

    expect(boxes.map(item => item.getAttribute('aria-label'))).toEqual(['mock/a', 'mock/b'])
    expect(boxes.every(item => item instanceof HTMLInputElement && item.checked)).toBe(true)
    expect(dialog.textContent).toContain('no PR · pi')

    fireEvent.click(within(dialog).getByRole('button', { name: 'Retire 2' }))

    await waitFor(() =>
      expect(calls().slice(0, 2)).toEqual([
        {
          action: 'retireWorktree',
          input: { projectID: 'prj_vltra', directory: idleA, keepBranch: true }
        },
        {
          action: 'retireWorktree',
          input: { projectID: 'prj_vltra', directory: idleB, keepBranch: true }
        }
      ])
    )
    // Its toast would outlive the test (sonner's store is global) and match the next one's.
    await screen.findByText(/^Retired 2 worktrees/)
    toast.dismiss()
  })

  it('has no Retire all for a single worktree, in progress or merged', async () => {
    renderProjects()

    await loaded()

    expect(within(page('vltra')).queryByRole('button', { name: /^Retire all/ })).toBeNull()
  })
})

describe('clean up', () => {
  it("counts every merged or closed worktree, then retires the ticked ones, Pi's too", async () => {
    const { calls } = renderProjects({ list: twoToRetire() })

    const box = await within(page('vltra')).findByRole('region', { name: 'Clean up' })

    expect(box.textContent).toBe('3 merged or closed.Retire 3…')

    fireEvent.click(within(box).getByRole('button', { name: 'Retire 3…' }))

    const dialog = await screen.findByRole('alertdialog', { name: 'Retire 3 worktrees' })
    const boxes = within(dialog).getAllByRole('checkbox')

    expect(boxes.map(item => item.getAttribute('aria-label'))).toEqual([
      'feat/old',
      'feat/done',
      'pi/thing'
    ])
    expect(boxes.every(item => item instanceof HTMLInputElement && item.checked)).toBe(true)
    expect(dialog.textContent).toContain('closed #3 · pi')
    expect(dialog.textContent).not.toContain('Herdr')

    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'feat/old' }))
    fireEvent.click(within(dialog).getByRole('button', { name: 'Retire 2' }))

    await waitFor(() =>
      expect(calls()).toEqual([
        {
          action: 'retireWorktree',
          input: { projectID: 'prj_vltra', directory: vltraDone, keepBranch: true }
        },
        {
          action: 'retireWorktree',
          input: { projectID: 'prj_vltra', directory: vltraPi, keepBranch: true }
        },
        // Their branches after, in one call: the server deletes them only if GitHub has them.
        {
          action: 'deleteBranches',
          input: {
            repo: vltra,
            branches: [
              { kind: 'github', name: 'feat/done' },
              { kind: 'github', name: 'pi/thing' }
            ]
          }
        }
      ])
    )
    expect(await screen.findByText('Retired 2 worktrees, deleted 2 branches')).toBeTruthy()
  })

  it('adds up the test databases removed and says, once, why any were left', async () => {
    renderProjects({
      list: twoToRetire(),
      values: {
        retired: input =>
          input.directory === vltraPi
            ? { testDatabases: { outcome: 'unchecked', reason: 'Docker unreachable' } }
            : input.directory === vltraOld
              ? { testDatabases: { outcome: 'removed', count: 2, volumes: 1 } }
              : { testDatabases: { outcome: 'removed', count: 2 } }
      }
    })

    const box = await within(page('vltra')).findByRole('region', { name: 'Clean up' })

    fireEvent.click(within(box).getByRole('button', { name: 'Retire 3…' }))
    fireEvent.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Retire 3' })
    )

    expect(
      await screen.findByText(
        'Retired 3 worktrees, deleted 3 branches, removed 4 test databases and 1 volume; test databases not checked (Docker unreachable)'
      )
    ).toBeTruthy()
  })

  it('says per worktree what worktree-manage refused', async () => {
    renderProjects({
      list: twoToRetire(),
      refuse: new Map([[vltraPi, 'Checkout dirty or unavailable; checkout kept']])
    })

    const box = await within(page('vltra')).findByRole('region', { name: 'Clean up' })

    fireEvent.click(within(box).getByRole('button', { name: 'Retire 3…' }))
    fireEvent.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Retire 3' })
    )

    // The refused one's branch is not asked about: its worktree still has it.
    expect(
      await screen.findByText(
        'Retired 2 of 3, deleted 2 branches; could not retire pi/thing (Checkout dirty or unavailable; checkout kept)'
      )
    ).toBeTruthy()
  })

  it('says how many stay and why: a detached checkout', async () => {
    const list = twoToRetire()

    renderProjects({
      list: {
        ...list,
        entries: list.entries.map(entry =>
          entry.kind === 'repo' && entry.name === 'vltra'
            ? {
                ...entry,
                worktrees: entry.worktrees.map(item =>
                  item.directory === vltraPi
                    ? {
                        directory: item.directory,
                        owner: item.owner,
                        pr: item.pr,
                        sessions: item.sessions
                      }
                    : item
                )
              }
            : entry
        )
      }
    })

    const box = await within(page('vltra')).findByRole('region', { name: 'Clean up' })

    expect(box.textContent).toBe('3 merged or closed. 1 stays: 1 detached.Retire 2…')
  })

  it('counts worktrees and old branches, and deletes the ticked branches with them', async () => {
    const { calls } = renderProjects({
      list: withBranches(twoToRetire()),
      values: {
        deleted: input => ({
          branches: input.branches.map(branch =>
            branch.name === 'feat/done'
              ? { name: branch.name, outcome: 'kept', reason: '2 commits only on this machine' }
              : { name: branch.name, outcome: 'deleted' }
          )
        })
      }
    })

    const box = await within(page('vltra')).findByRole('region', { name: 'Clean up' })

    // Only the two on GitHub: the only-local and unknown ones are not Clean up's.
    expect(box.textContent).toBe('3 merged or closed, 2 old branches.Clean up 5…')

    fireEvent.click(within(box).getByRole('button', { name: 'Clean up 5…' }))

    const dialog = await screen.findByRole('alertdialog', {
      name: 'Clean up 3 worktrees, 2 branches'
    })

    const old = within(dialog).getByRole('list', { name: 'Old branches to delete' })

    expect(
      within(old)
        .getAllByRole('checkbox')
        .map(item => [
          item.getAttribute('aria-label'),
          item instanceof HTMLInputElement && item.checked
        ])
    ).toEqual([
      ['chore/old-a', true],
      ['fix/merged-bb', true]
    ])
    expect(old.textContent).toContain('Bump deps')

    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'feat/old' }))
    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'chore/old-a' }))
    fireEvent.click(within(dialog).getByRole('button', { name: 'Clean up 3' }))

    await waitFor(() => expect(calls()).toHaveLength(3))
    expect(calls().at(-1)).toEqual({
      action: 'deleteBranches',
      input: {
        repo: vltra,
        branches: [
          { kind: 'github', name: 'feat/done' },
          { kind: 'github', name: 'pi/thing' },
          { kind: 'github', name: 'fix/merged-bb' }
        ]
      }
    })
    expect(
      await screen.findByText(
        'Retired 2 worktrees, deleted 2 of 3 branches; kept feat/done (2 commits only on this machine)'
      )
    ).toBeTruthy()
  })

  it('deletes old branches alone when no worktree is merged', async () => {
    const list = withBranches()

    const { calls } = renderProjects({
      list: {
        ...list,
        entries: list.entries.map(entry =>
          entry.kind === 'repo' && entry.name === 'vltra'
            ? { ...entry, worktrees: entry.worktrees.filter(item => item.pr.state === 'open') }
            : entry
        )
      }
    })

    const box = await within(page('vltra')).findByRole('region', { name: 'Clean up' })

    expect(box.textContent).toBe('2 old branches.Clean up 2…')

    fireEvent.click(within(box).getByRole('button', { name: 'Clean up 2…' }))

    const dialog = await screen.findByRole('alertdialog', { name: 'Delete 2 old branches' })

    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete 2' }))

    await waitFor(() =>
      expect(calls()).toEqual([
        {
          action: 'deleteBranches',
          input: {
            repo: vltra,
            branches: [
              { kind: 'github', name: 'chore/old-a' },
              { kind: 'github', name: 'fix/merged-bb' }
            ]
          }
        }
      ])
    )
    expect(await screen.findByText('Deleted 2 branches')).toBeTruthy()
  })

  it('has no box without merged or closed worktrees', async () => {
    renderProjects({ project: 'prj_box' })

    await loaded()

    expect(within(page('box')).queryByRole('region', { name: 'Clean up' })).toBeNull()
  })
})

describe('branches only on this machine', () => {
  const localBox = () =>
    within(page('vltra')).findByRole('region', { name: 'Only on this machine' })

  it('lists them with what they hold, all ticked, and deletes the ticked ones in red', async () => {
    const { calls } = renderProjects({ list: withBranches() })

    const box = await localBox()

    expect(box.textContent).toBe('2 branches only on this machine.Delete 2…')

    fireEvent.click(within(box).getByRole('button', { name: 'Delete 2…' }))

    const dialog = await screen.findByRole('alertdialog', { name: 'Delete 2 branches' })
    const rows = within(dialog).getByRole('list', { name: 'Branches to delete' })

    expect(Array.from(rows.querySelectorAll('li'), row => row.textContent)).toEqual([
      'spike/parser3h3 commits · Try a faster parser',
      'wip/notes9d1 commit · Notes'
    ])
    expect(
      within(rows)
        .getAllByRole('checkbox')
        .every(item => item instanceof HTMLInputElement && item.checked)
    ).toBe(true)
    expect(dialog.textContent).toContain(
      'Their commits exist nowhere else; Git drops them for good after about two weeks.'
    )

    const remove = within(dialog).getByRole('button', { name: 'Delete 2' })

    // Red, not green: it loses work.
    expect(remove.className).toContain('bg-destructive')
    expect(remove.className).not.toContain('bg-attention')

    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'wip/notes' }))
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete 1' }))

    // With the tip shown: the server deletes it only while it is still there.
    await waitFor(() =>
      expect(calls()).toEqual([
        {
          action: 'deleteBranches',
          input: {
            repo: vltra,
            branches: [{ kind: 'local', name: 'spike/parser', tip: 'c'.repeat(40) }]
          }
        }
      ])
    )
    expect(await screen.findByText('Deleted 1 branch')).toBeTruthy()
  })

  it('says which the server kept and why', async () => {
    renderProjects({
      list: withBranches(),
      values: {
        deleted: input => ({
          branches: input.branches.map(branch => ({
            name: branch.name,
            outcome: 'kept',
            reason: 'it changed since'
          }))
        })
      }
    })

    fireEvent.click(within(await localBox()).getByRole('button', { name: 'Delete 2…' }))
    fireEvent.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Delete 2' })
    )

    expect(
      await screen.findByText(
        'Deleted 0 of 2; kept spike/parser (it changed since), wip/notes (it changed since)'
      )
    ).toBeTruthy()
  })

  it('has no box without such branches', async () => {
    renderProjects()

    await loaded()

    expect(within(page('vltra')).queryByRole('region', { name: 'Only on this machine' })).toBeNull()
  })
})

describe('done', () => {
  it('shows the done sessions open, which a search narrows, each with Reopen; hide folds them', async () => {
    const { calls } = renderProjects()

    await loaded()

    const done = within(page('vltra')).getByRole('region', { name: 'Done' })
    const fold = within(done).getByRole('button', { name: /^2 done · last 2h/ })

    expect(fold.getAttribute('aria-expanded')).toBe('true')

    const rows = () => within(done).getByRole('list', { name: 'vltra done' })

    // No time limit: the 30-day-old one is there too.
    expect(rowIDs(rows())).toEqual(['ses_handled', 'ses_ancient'])

    fireEvent.change(within(done).getByRole('textbox', { name: 'Find a done session' }), {
      target: { value: 'ancient' }
    })

    expect(rowIDs(rows())).toEqual(['ses_ancient'])

    fireEvent.click(within(rows()).getByRole('button', { name: 'Reopen' }))

    await waitFor(() =>
      expect(calls()).toEqual([{ action: 'reopen', input: { sessionID: 'ses_ancient' } }])
    )

    fireEvent.click(fold)

    expect(fold.getAttribute('aria-expanded')).toBe('false')
    expect(within(done).queryByRole('list', { name: 'vltra done' })).toBeNull()
  })
})

describe('the ⋯ menu', () => {
  it('opens Agents filtered to the project', async () => {
    const { navigations } = renderProjects()

    await loaded()

    fireEvent.click(within(page('vltra')).getByRole('button', { name: 'More for vltra' }))
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Open in Agents' }))

    expect(navigations).toEqual([{ kind: 'show', screen: 'agents', project: 'prj_vltra' }])
  })

  it('deletes an idle project after a confirmation; a busy one says why it cannot', async () => {
    const { calls } = renderProjects()

    await loaded()

    fireEvent.click(within(page('vltra')).getByRole('button', { name: 'More for vltra' }))

    const busy = await screen.findByRole('menuitem', { name: /^Delete project/ })

    expect(busy.getAttribute('aria-disabled')).toBe('true')
    expect(busy.textContent).toContain('5 sessions there are working or blocked')

    cleanup()

    const box = renderProjects({ project: 'prj_box' })

    await loaded()

    fireEvent.click(within(page('box')).getByRole('button', { name: 'More for box' }))
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Delete project…' }))

    const dialog = await screen.findByRole('alertdialog', { name: 'Delete box?' })

    expect(within(dialog).getByText(/1 session, with their messages/)).toBeTruthy()
    expect(calls()).toEqual([])

    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete' }))

    await waitFor(() =>
      expect(box.calls()).toEqual([{ action: 'deleteProject', input: { project: 'prj_box' } }])
    )
  })
})
