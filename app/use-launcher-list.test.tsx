import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useLauncherList } from '@/app/use-launcher-list'
import type { LauncherList } from '@/lib/data/vltra/types'

const list = (name: string): LauncherList => ({
  generatedAt: 0,
  entries: [
    {
      kind: 'folder',
      name,
      directory: `/r/${name}`,
      lastActivity: 0,
      sessions: { blocked: 0, working: 0, finished: 0, handled: 0 },
      worktrees: []
    }
  ]
})

const names = (value: LauncherList | undefined) => value?.entries.map(entry => entry.name)

afterEach(() => {
  vi.unstubAllGlobals()
  window.localStorage.clear()
})

describe('useLauncherList', () => {
  it('shows the list this browser last loaded at once, then the new one, and keeps it', async () => {
    window.localStorage.setItem('vltra.launcher', JSON.stringify(list('old')))

    let answer: (response: Response) => void = () => {}

    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise<Response>(resolve => (answer = resolve)))
    )

    const { result } = renderHook(() => useLauncherList())

    expect(names(result.current.list)).toEqual(['old'])

    await act(async () => answer(Response.json(list('new'))))

    await waitFor(() => expect(names(result.current.list)).toEqual(['new']))
    expect(names(JSON.parse(window.localStorage.getItem('vltra.launcher') ?? '{}'))).toEqual([
      'new'
    ])
  })

  it('ignores a stored list it cannot read', () => {
    window.localStorage.setItem('vltra.launcher', '{"entries": 3}')
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise<Response>(() => {}))
    )

    const { result } = renderHook(() => useLauncherList())

    expect(result.current.list).toBeUndefined()
  })
})
