'use client'

import { Predicate } from 'effect'
import { createContext, useContext, useSyncExternalStore } from 'react'
import type { ReactNode } from 'react'

// Phone or desktop, as one tree: the phone's Agents home, chat bar and sheets are different
// components, not the desktop's restyled, so rendering both behind `lg:hidden` / `max-lg:hidden`
// would mount every row, button and listener twice.

/** Below Tailwind's `lg` (64rem): the phone layout. */
export const phoneQuery = '(max-width: 1023.98px)'

/** The server's guess (the request's user agent), until the browser can measure. */
const ServerGuess = createContext(false)

/**
 * Seeds `usePhoneLayout` with the server's guess (`isPhoneRequest`, `phone-request.ts`), so a phone's first paint and
 * hydration already have the phone layout; the media query takes over after.
 */
export function PhoneLayoutProvider({
  phone,
  children
}: {
  readonly phone: boolean
  readonly children: ReactNode
}) {
  return <ServerGuess value={phone}>{children}</ServerGuess>
}

/** jsdom and old browsers have no `matchMedia` (or stubs without listeners): desktop. */
const mediaList = () =>
  Predicate.isFunction(globalThis.matchMedia) ? globalThis.matchMedia(phoneQuery) : undefined

const subscribe = (notify: () => void) => {
  const list = mediaList()

  if (list === undefined || !Predicate.isFunction(list.addEventListener)) return () => undefined

  list.addEventListener('change', notify)

  return () => list.removeEventListener('change', notify)
}

const measure = () => mediaList()?.matches === true

/**
 * Whether the page lays out for the phone (`phoneQuery`), following the window as it resizes.
 * While hydrating (and on the server) it is the server's guess (`PhoneLayoutProvider`; desktop
 * without one), so the markup matches; a wrong guess corrects itself right after.
 */
export function usePhoneLayout(): boolean {
  const guess = useContext(ServerGuess)

  return useSyncExternalStore(subscribe, measure, () => guess)
}
