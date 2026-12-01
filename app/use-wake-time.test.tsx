import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { formatWakeTime } from '@/app/snooze-time'
import { fakeActions } from '@/app/testing/dashboard-fixtures'
import { SettingsProvider } from '@/app/use-settings'
import { useWakeTime } from '@/app/use-wake-time'
import { VltraActionsProvider } from '@/app/vltra-actions'
import { defaultSettings } from '@/lib/data/vltra/types'
import type { VltraSettings } from '@/lib/data/vltra/types'

function Probe() {
  const [time, save] = useWakeTime()

  return (
    <>
      <output>{formatWakeTime(time)}</output>
      <button type="button" onClick={() => save({ hours: 7, minutes: 30 })}>
        early
      </button>
    </>
  )
}

const renderProbes = (initial: VltraSettings = defaultSettings, failWith?: string) => {
  const actions = fakeActions(failWith)

  render(
    <VltraActionsProvider actions={actions.actions}>
      <SettingsProvider initial={initial}>
        <Probe />
        <Probe />
      </SettingsProvider>
    </VltraActionsProvider>
  )

  return actions.calls
}

const shown = () => screen.getAllByRole('status').map(item => item.textContent)

afterEach(() => {
  cleanup()
  window.localStorage.clear()
})

describe('wake time (Settings)', () => {
  it('is 09:00 until one is saved; a saved one goes to the server and shows everywhere', async () => {
    const calls = renderProbes()

    expect(shown()).toEqual(['09:00', '09:00'])

    fireEvent.click(screen.getAllByRole('button', { name: 'early' })[0] ?? document.body)

    expect(shown()).toEqual(['07:30', '07:30'])
    await waitFor(() =>
      expect(calls).toEqual([{ action: 'saveSettings', input: { keymap: {}, wakeTime: '07:30' } }])
    )
  })

  it("is the server's on every device", () => {
    renderProbes({ keymap: {}, wakeTime: '06:15' })

    expect(shown()).toEqual(['06:15', '06:15'])
  })

  it('goes back and says so when the save fails', async () => {
    renderProbes(defaultSettings, 'disk full')

    fireEvent.click(screen.getAllByRole('button', { name: 'early' })[0] ?? document.body)

    await waitFor(() => expect(shown()).toEqual(['09:00', '09:00']))
  })

  it('moves a wake time this browser kept to the server, once', async () => {
    window.localStorage.setItem('vltra.snooze.wakeTime', '08:45')

    const calls = renderProbes()

    expect(shown()).toEqual(['08:45', '08:45'])
    await waitFor(() =>
      expect(calls).toEqual([{ action: 'saveSettings', input: { keymap: {}, wakeTime: '08:45' } }])
    )
    expect(window.localStorage.getItem('vltra.snooze.wakeTime')).toBeNull()
  })

  it("drops this browser's old wake time when the server already has one", () => {
    window.localStorage.setItem('vltra.snooze.wakeTime', '08:45')

    const calls = renderProbes({ keymap: {}, wakeTime: '06:15' })

    expect(shown()).toEqual(['06:15', '06:15'])
    expect(calls).toEqual([])
    expect(window.localStorage.getItem('vltra.snooze.wakeTime')).toBeNull()
  })
})
