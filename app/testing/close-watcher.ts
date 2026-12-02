import { act } from '@testing-library/react'
import { vi } from 'vitest'

// Android's system back for component tests: jsdom has no `CloseWatcher`, so a fake one keeps
// the watchers Vltra creates, newest last, and `back` closes the newest as Chrome would.

/**
 * Stubs `CloseWatcher` (`vi.unstubAllGlobals` undoes it). `back` is the system back: the newest
 * watcher closes (`close` fires once, then it is gone); false when none is open, where Chrome
 * would go back in history.
 */
export const stubCloseWatcher = () => {
  const open: Array<FakeCloseWatcher> = []

  const remove = (watcher: FakeCloseWatcher) => {
    const index = open.indexOf(watcher)

    if (index >= 0) open.splice(index, 1)
  }

  class FakeCloseWatcher extends EventTarget {
    constructor() {
      super()
      open.push(this)
    }

    destroy() {
      remove(this)
    }

    close() {
      remove(this)
      this.dispatchEvent(new Event('close'))
    }
  }

  vi.stubGlobal('CloseWatcher', FakeCloseWatcher)

  return {
    back: () => {
      const newest = open.at(-1)

      if (newest === undefined) return false

      act(() => newest.close())

      return true
    },
    /** How many watchers are open now. */
    count: () => open.length
  }
}
