import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { pressKey } from '@/app/testing/keys'
import { fakeActions, TestDashboard, testLocation } from '@/app/testing/dashboard-fixtures'
import { vltraLive, now } from '@/app/testing/vltra-scenario'
import { defaultSettings } from '@/lib/data/vltra/types'
import type { VltraSettings } from '@/lib/data/vltra/types'

const renderSettings = (settings: VltraSettings = defaultSettings) => {
  const actions = fakeActions()

  render(
    <TestDashboard
      live={vltraLive()}
      now={now}
      actions={actions.actions}
      screen="settings"
      settings={settings}
    />
  )

  return () => actions.calls.filter(call => call.action === 'saveSettings')
}

const section = () => screen.getByRole('region', { name: 'Keyboard shortcuts' })

/** A key's button, after the leader ("New session" and "Shortcuts" are chords too, in the ⌘ list). */
const keyButton = (label: string) =>
  within(within(section()).getByRole('list', { name: 'Keys' })).getByRole('button', {
    name: new RegExp(`^${label}: .*\\. Change$`)
  })

const note = () => within(section()).getByRole('status').textContent

/** A key on its own, as the recorder takes it. */
const press = (key: string, init: KeyboardEventInit = {}) =>
  fireEvent.keyDown(document.body, { key, ...init })

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.resolve(new Response('{}', { status: 404 })))
  )
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  window.localStorage.clear()
})

describe('keyboard shortcuts (Settings)', () => {
  it('lists every action with its key, then the ⌘ chords', () => {
    renderSettings()

    expect(
      within(section()).getByRole('heading', { name: 'Keys (while typing, after ⌘G)' })
    ).toBeTruthy()
    expect(keyButton('Move down').textContent).toBe('j')
    expect(keyButton('Shortcuts').textContent).toBe('?')
    expect(keyButton('Stats tab').textContent).toBe('t')

    const chords = within(section()).getByRole('list', { name: 'With ⌘' })

    expect(
      within(chords)
        .getAllByRole('button')
        .map(button => button.textContent)
    ).toEqual(['⌘G', '⌘K', '⌘/'])
  })

  it('swaps a tab key with the action on its key, and refuses 1–9', async () => {
    const saves = renderSettings()

    fireEvent.click(keyButton('Stats tab'))
    press('s')

    expect(keyButton('Stats tab').textContent).toBe('s')
    expect(keyButton('Snooze').textContent).toBe('t')
    await waitFor(() =>
      expect(saves()).toEqual([
        { action: 'saveSettings', input: { keymap: { goStats: 's', snooze: 't' } } }
      ])
    )

    fireEvent.click(keyButton('Snooze'))
    press('3')

    expect(note()).toBe('1–9 open the Nth session')
  })

  it('records a new key, swaps the action that had it, and the keys follow at once', async () => {
    const saves = renderSettings()

    fireEvent.click(keyButton('Move down'))

    expect(keyButton('Move down').textContent).toBe('Press a key…')

    // Taken by the recorder: `n` does not open the launcher meanwhile.
    press('n')

    expect(screen.queryByRole('dialog')).toBeNull()
    expect(keyButton('Move down').textContent).toBe('n')
    expect(keyButton('New session').textContent).toBe('j')
    expect(note()).toBe('New session moved to j')
    await waitFor(() =>
      expect(saves()).toEqual([
        { action: 'saveSettings', input: { keymap: { down: 'n', new: 'j' } } }
      ])
    )

    // On Agents, `n` moves now and `j` opens the launcher.
    pressKey('a')
    expect(testLocation()).toBe('/')
    pressKey('n')
    expect(
      document.querySelector('main li[data-cursor="true"]')?.getAttribute('data-session')
    ).toBe('ses_wait_new')
    pressKey('j')
    expect(await screen.findByRole('dialog')).toBeTruthy()
  })

  it('records chords by the physical key, refusing the browser’s', async () => {
    const saves = renderSettings()

    // "New session" is both a plain key and a chord: the chord's row is in the ⌘ list.
    const chords = within(section()).getByRole('list', { name: 'With ⌘' })
    const launcher = within(chords).getByRole('button', { name: /^New session: ⌘K\. Change$/ })

    fireEvent.click(launcher)
    press('o')
    expect(note()).toBe('Hold ⌘ (or Ctrl) with the key')

    press('w', { code: 'KeyW', metaKey: true })
    expect(note()).toBe('⌘W belongs to the browser')

    press('o', { code: 'KeyO', metaKey: true })
    expect(launcher.textContent).toBe('⌘O')
    await waitFor(() =>
      expect(saves()).toEqual([{ action: 'saveSettings', input: { keymap: { launcher: 'KeyO' } } }])
    )

    // ⌘O opens the launcher now; ⌘K no longer does.
    press('k', { code: 'KeyK', metaKey: true })
    expect(screen.queryByRole('dialog')).toBeNull()
    press('o', { code: 'KeyO', metaKey: true })
    expect(await screen.findByRole('dialog')).toBeTruthy()
  })

  it('Escape cancels without saving', () => {
    const saves = renderSettings()

    fireEvent.click(keyButton('Snooze'))
    press('Escape')

    expect(keyButton('Snooze').textContent).toBe('s')
    expect(saves()).toEqual([])
  })

  it('resets one action, or all of them', async () => {
    const saves = renderSettings({ keymap: { snooze: 'z', down: 'n' } })

    expect(keyButton('Snooze').textContent).toBe('z')

    fireEvent.click(within(section()).getByRole('button', { name: 'Reset Snooze' }))

    expect(keyButton('Snooze').textContent).toBe('s')
    expect(within(section()).queryByRole('button', { name: 'Reset Snooze' })).toBeNull()

    fireEvent.click(within(section()).getByRole('button', { name: 'Reset all' }))

    expect(keyButton('Move down').textContent).toBe('j')
    expect(within(section()).queryByRole('button', { name: 'Reset all' })).toBeNull()
    await waitFor(() => expect(saves().map(call => call.input.keymap)).toEqual([{ down: 'n' }, {}]))
  })

  it("the shortcuts list shows the user's keys", async () => {
    renderSettings({ keymap: { help: 'm', down: 'n', new: 'j', goAgents: 'o', leader: 'Quote' } })

    const field = document.createElement('textarea')

    document.body.append(field)
    onTestFinished(() => field.remove())

    // While typing, ⌘G is no longer the leader; ⌘' is.
    pressKey('o', field)
    expect(testLocation()).toBe('/?view=settings')

    fireEvent.keyDown(field, { key: "'", code: 'Quote', metaKey: true })
    fireEvent.keyDown(field, { key: 'o' })
    expect(testLocation()).toBe('/')
    press('m')

    const dialog = await screen.findByRole('dialog', { name: 'Keys · Agents' })

    expect(within(dialog).getByText("⌘'")).toBeTruthy()
    expect(within(dialog).getByText('n k')).toBeTruthy()
    expect(within(dialog).getByText('j')).toBeTruthy()
    expect(within(dialog).getByText('m')).toBeTruthy()
    expect(within(dialog).getByText('o p t ,')).toBeTruthy()
  })
})
