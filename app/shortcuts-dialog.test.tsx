import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { pressLeader } from '@/app/testing/keys'
import { fakeActions, TestDashboard } from '@/app/testing/dashboard-fixtures'
import { vltraLive, now } from '@/app/testing/vltra-scenario'
import type { VltraScreen } from '@/app/vltra-href'

const renderDashboard = (current: VltraScreen) =>
  render(
    <TestDashboard live={vltraLive()} now={now} actions={fakeActions().actions} screen={current} />
  )

const keys = (dialog: HTMLElement, list: 'After the leader' | 'On their own') =>
  Array.from(within(dialog).getByLabelText(list).querySelectorAll('div'), row =>
    Array.from(row.children, cell => cell.textContent).join(' ')
  )

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.resolve(new Response('{}', { status: 404 })))
  )
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('shortcuts', () => {
  it("the leader then ? opens the tab's keys; Escape closes them", async () => {
    renderDashboard('agents')

    pressLeader()
    fireEvent.keyDown(document.body, { key: '?', shiftKey: true })

    const dialog = await screen.findByRole('dialog', { name: 'Keys · Agents' })

    expect(within(dialog).getByRole('heading', { name: 'After ⌘G, typing or not' })).toBeTruthy()
    expect(keys(dialog, 'After the leader')).toEqual([
      'j k move',
      'h done',
      's snooze',
      '/ filter',
      'i type in the chat',
      'n new session',
      '1–9 Nth session (Agents)',
      'a p t , tabs',
      '? shortcuts'
    ])
    expect(keys(dialog, 'On their own')).toEqual([
      '↵ open, or fold a section',
      '↓ ↑ move',
      'esc close the session',
      '⌘K new session',
      '⌘/ shortcuts',
      "⌘P OpenCode's palette (in the chat)"
    ])

    fireEvent.keyDown(dialog, { key: 'Escape' })

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('⌘/ opens them too, even from a field (the chat, while typing)', async () => {
    renderDashboard('agents')

    const field = document.createElement('textarea')

    document.body.append(field)
    fireEvent.keyDown(field, { key: '/', code: 'Slash', metaKey: true })
    field.remove()

    expect(await screen.findByRole('dialog', { name: 'Keys · Agents' })).toBeTruthy()
  })

  it("the header's ? opens them too", async () => {
    renderDashboard('projects')

    fireEvent.click(screen.getByRole('button', { name: 'Keyboard shortcuts' }))

    const dialog = await screen.findByRole('dialog', { name: 'Keys · Projects' })

    expect(keys(dialog, 'On their own')[0]).toBe('← → ↑ ↓ card')
  })
})
