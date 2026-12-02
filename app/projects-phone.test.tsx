import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { stubCloseWatcher } from '@/app/testing/close-watcher'
import { fakeActions, TestDashboard, testLocation } from '@/app/testing/dashboard-fixtures'
import type { NavCall } from '@/app/testing/dashboard-fixtures'
import { phoneFetch, stubPhone } from '@/app/testing/phone'
import {
  launcherList,
  now,
  vltraDone,
  vltraLive,
  vltraPi,
  withBranches
} from '@/app/testing/vltra-scenario'
import type { LauncherList } from '@/lib/data/vltra/types'

// Projects on the phone: the list is a screen, a project's page the next one, back between them.

const renderPhone = (options: { readonly project?: string; readonly list?: LauncherList } = {}) => {
  const actions = fakeActions()
  const navigations: Array<NavCall> = []

  phoneFetch({ list: options.list ?? launcherList() })
  render(
    <TestDashboard
      live={vltraLive()}
      now={now}
      actions={actions.actions}
      screen="projects"
      project={options.project}
      navigations={navigations}
    />
  )

  return { calls: () => actions.calls.filter(call => call.action !== 'markViewed'), navigations }
}

const rowsText = () =>
  Array.from(document.querySelectorAll('main a[data-project]'), row => row.textContent)

const page = (name: string) => screen.getByRole('article', { name })

beforeEach(() => {
  stubPhone()
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('Projects on the phone', () => {
  it('lists the projects under the wordmark, quiet ones folded', async () => {
    renderPhone()

    await waitFor(() =>
      expect(rowsText()).toEqual([
        'vltranow4 need you · 3 working · 1 PR · 2 to retire',
        'box5h1 done',
        'Other10m1 done'
      ])
    )
    expect(within(screen.getByRole('main')).getByRole('img', { name: 'Vltra' })).toBeTruthy()
    expect(screen.getByRole('button', { name: /1 quiet for 30 days/ })).toBeTruthy()
    // Nothing selected: no project's page yet.
    expect(screen.queryByRole('article')).toBeNull()
  })

  it('finds a project from the header', async () => {
    renderPhone()

    await waitFor(() => expect(rowsText()).toHaveLength(3))

    fireEvent.click(screen.getByRole('button', { name: 'Find' }))
    fireEvent.change(screen.getByRole('textbox', { name: 'Find a project' }), {
      target: { value: 'anv' }
    })

    expect(rowsText()).toEqual(['anvilno sessions yet'])

    fireEvent.click(screen.getByRole('button', { name: 'Stop finding' }))
    expect(rowsText()).toHaveLength(3)
  })

  it('opens a project as its own screen (a history entry), back returns to the list', async () => {
    const { navigations } = renderPhone()

    await waitFor(() => expect(rowsText()).toHaveLength(3))

    fireEvent.click(screen.getByRole('link', { name: /^vltra/ }))

    expect(navigations).toEqual([{ kind: 'push project', project: 'prj_vltra' }])
    expect(testLocation()).toBe('/?view=projects&project=prj_vltra')

    const vltra = page('vltra')

    expect(within(vltra).getByRole('heading', { name: /^vltra/ }).textContent).toBe(
      'vltra3 worktrees'
    )
    expect(within(vltra).getByRole('button', { name: 'New session' })).toBeTruthy()
    expect(within(vltra).getByRole('button', { name: 'New worktree…' })).toBeTruthy()
    expect(within(vltra).getByRole('list', { name: 'Now' })).toBeTruthy()
    expect(within(vltra).getByRole('button', { name: 'Review0' })).toBeTruthy()

    fireEvent.click(within(vltra).getByRole('button', { name: 'Back to projects' }))

    expect(navigations.at(-1)).toEqual({ kind: 'close project' })
    expect(testLocation()).toBe('/?view=projects')
    expect(screen.queryByRole('article')).toBeNull()
    expect(rowsText()).toHaveLength(3)
  })

  it('has a ⋯ sheet: Open in Agents, Delete project, Cancel', async () => {
    const { navigations } = renderPhone({ project: 'prj_box' })

    fireEvent.click(await within(page('box')).findByRole('button', { name: 'More for box' }))

    const sheet = await screen.findByRole('dialog', { name: 'box' })

    expect(
      within(sheet)
        .getAllByRole('button')
        .map(button => button.textContent)
    ).toEqual(['Open in Agents', 'Delete project…', 'Cancel'])

    fireEvent.click(within(sheet).getByRole('button', { name: 'Open in Agents' }))

    expect(navigations).toEqual([{ kind: 'show', screen: 'agents', project: 'prj_box' }])
  })

  it('cleans up from a sheet of ticked worktrees, which the system back closes', async () => {
    const back = stubCloseWatcher()
    const { calls } = renderPhone({ project: 'prj_vltra' })

    const box = await within(page('vltra')).findByRole('region', { name: 'Clean up' })

    expect(box.textContent).toBe('2 merged or closed.Clean up…')

    fireEvent.click(within(box).getByRole('button', { name: 'Clean up…' }))

    const sheet = await screen.findByRole('dialog', { name: 'Retire 2 worktrees' })

    for (const name of ['feat/done', 'pi/thing']) {
      expect(within(sheet).getByRole('checkbox', { name })).toHaveProperty('checked', true)
    }

    expect(back.back()).toBe(true)
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())

    fireEvent.click(within(box).getByRole('button', { name: 'Clean up…' }))
    fireEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Retire 2' })
    )

    await waitFor(() =>
      expect(calls().slice(0, 2)).toEqual([
        {
          action: 'retireWorktree',
          input: { projectID: 'prj_vltra', directory: vltraDone, keepBranch: true }
        },
        {
          action: 'retireWorktree',
          input: { projectID: 'prj_vltra', directory: vltraPi, keepBranch: true }
        }
      ])
    )
  })

  it('deletes branches only on this machine from a sheet, in red, after unticking one', async () => {
    const back = stubCloseWatcher()
    const { calls } = renderPhone({ project: 'prj_vltra', list: withBranches() })

    const box = await within(page('vltra')).findByRole('region', { name: 'Only on this machine' })

    expect(box.textContent).toBe('2 branches only on this machine.Delete…')

    fireEvent.click(within(box).getByRole('button', { name: 'Delete…' }))

    const sheet = await screen.findByRole('dialog', { name: 'Delete 2 branches' })

    expect(sheet.textContent).toContain('Their commits exist nowhere else')
    expect(within(sheet).getByRole('button', { name: 'Delete 2' }).className).toContain(
      'bg-destructive'
    )

    expect(back.back()).toBe(true)
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())

    fireEvent.click(within(box).getByRole('button', { name: 'Delete…' }))

    const again = await screen.findByRole('dialog', { name: 'Delete 2 branches' })

    fireEvent.click(within(again).getByRole('checkbox', { name: 'spike/parser' }))
    fireEvent.click(within(again).getByRole('button', { name: 'Delete 1' }))

    await waitFor(() =>
      expect(calls()).toEqual([
        {
          action: 'deleteBranches',
          input: {
            repo: '/home/me/dev/repos/vltra',
            branches: [{ kind: 'local', name: 'wip/notes', tip: 'd'.repeat(40) }]
          }
        }
      ])
    )
  })
})
