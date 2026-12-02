import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeActions, TestDashboard, testLocation } from '@/app/testing/dashboard-fixtures'
import { phoneFetch, stubPhone } from '@/app/testing/phone'
import { now, vltraLive } from '@/app/testing/vltra-scenario'

const renderSession = (session: string) => {
  const actions = fakeActions()
  const live = vltraLive()

  phoneFetch()
  render(<TestDashboard live={live} now={now} actions={actions.actions} session={session} />)

  const calls = () => actions.calls.filter(call => call.action !== 'markViewed')

  return { calls, live }
}

const pane = () => screen.getByRole('region', { name: 'Session' })

const menu = () => screen.getByRole('navigation', { name: 'Session actions' })

const openMenu = () => fireEvent.click(within(pane()).getByRole('button', { name: 'More' }))

beforeEach(() => {
  window.localStorage.clear()
  stubPhone()
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('chat bar', () => {
  it('shows back, the title over its state and place, Done and the menu; no desktop toolbar', () => {
    renderSession('ses_done_new')

    expect(within(pane()).getByRole('heading', { name: 'Done new' })).toBeTruthy()
    expect(within(pane()).getByText('finished 30m · vltra')).toBeTruthy()
    expect(within(pane()).getByRole('button', { name: 'Done' })).toBeTruthy()
    expect(within(pane()).getByRole('button', { name: 'More' })).toBeTruthy()
    // The desktop's separate Snooze, new tab and close are not on the phone's bar.
    expect(within(pane()).queryByRole('button', { name: 'Snooze' })).toBeNull()
    expect(within(pane()).queryByRole('link', { name: 'Open in new tab' })).toBeNull()
    expect(within(pane()).queryByRole('button', { name: 'Close panel' })).toBeNull()

    fireEvent.click(within(pane()).getByRole('button', { name: 'Back to Vltra' }))

    expect(testLocation()).toBe('/')
  })

  it('says where a worktree session runs, with its PR number', async () => {
    renderSession('ses_retry')

    await waitFor(() =>
      expect(within(pane()).getByText(/^working .* · vltra · feat-x · #7$/)).toBeTruthy()
    )
    expect(within(pane()).queryByRole('button', { name: 'Done' })).toBeNull()
  })

  it('marks a finished run done, and the next that needs you opens', async () => {
    const { calls } = renderSession('ses_done_new')

    fireEvent.click(within(pane()).getByRole('button', { name: 'Done' }))

    await waitFor(() =>
      expect(calls()).toEqual([{ action: 'markHandled', input: { sessionID: 'ses_done_new' } }])
    )
    expect(testLocation()).toBe('/?session=ses_done_old')
  })

  it('offers Snooze…, a new tab and the link for a finished run', () => {
    const { live } = renderSession('ses_done_new')

    openMenu()

    expect(Array.from(menu().querySelectorAll('a, button'), item => item.textContent)).toEqual([
      'Snooze…',
      'Open in a new tab',
      'Copy link'
    ])
    expect(within(menu()).getByRole('link').getAttribute('href')).toBe(
      live.rows.get('ses_done_new')?.links.web
    )

    fireEvent.click(within(menu()).getByRole('button', { name: 'Snooze…' }))

    expect(within(screen.getByRole('dialog')).getByText('Snooze until')).toBeTruthy()
  })

  it('offers Reopen for a done session', async () => {
    const { calls } = renderSession('ses_handled')

    expect(within(pane()).getByText(/^done .* · vltra$/)).toBeTruthy()

    openMenu()

    expect(within(menu()).queryByRole('button', { name: 'Snooze…' })).toBeNull()

    fireEvent.click(within(menu()).getByRole('button', { name: 'Reopen' }))

    await waitFor(() =>
      expect(calls()).toEqual([{ action: 'reopen', input: { sessionID: 'ses_handled' } }])
    )
  })

  it('copies the session’s link in Vltra', async () => {
    const writeText = vi.fn((text: string) => Promise.resolve(text).then(() => undefined))

    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } })
    renderSession('ses_done_new')
    openMenu()
    fireEvent.click(within(menu()).getByRole('button', { name: 'Copy link' }))

    await waitFor(() =>
      expect(writeText).toHaveBeenCalledWith(new URL('/?session=ses_done_new', location.href).href)
    )
    await waitFor(() => expect(screen.getByText('Link copied')).toBeTruthy())
  })
})
