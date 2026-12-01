import { fireEvent } from '@testing-library/react'
import { fixedKeys } from '@/app/use-keys'

/** The leader (`⌘G` by default), as the shell's `useLeaderKeys` takes it; `fireEvent`'s result. */
export const pressLeader = (
  target: Element = document.body,
  init: KeyboardEventInit = { metaKey: true }
) => fireEvent.keyDown(target, { key: 'g', code: 'KeyG', ...init })

/**
 * A Vltra key as the user presses it: the leader, then `key`; the fixed keys (Enter, Escape, the
 * arrows) on their own. `fireEvent`'s result for `key`.
 */
export const pressKey = (key: string, target: Element = document.body) => {
  if (!fixedKeys.some(fixed => fixed === key)) pressLeader(target)

  return fireEvent.keyDown(target, { key })
}
