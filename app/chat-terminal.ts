'use client'

import { Data } from 'effect'
import { useEffect } from 'react'
import type { RefObject } from 'react'

/**
 * The shown terminal pane's error line in OpenCode's web UI (v2.2.6 `panel` chunk): a
 * `text-text-danger-base` child of the pane's `terminal-wrapper-<ptyID>`, which is `hidden` while
 * another terminal tab is shown. It reads "Terminal disconnected" (or "connection failed").
 */
const deadPane = '#terminal-panel [id^="terminal-wrapper-"]:not(.hidden) > .text-text-danger-base'

/** How often Vltra looks for a dead pane. */
export const checkInterval = 2000

/** The wait after the first revive, doubling per attempt up to `maxDelay`. */
const firstDelay = 2000

const maxDelay = 30000

/** Whether Vltra is reviving the chat's terminal, and when it may try again. */
export type Revive = Data.TaggedEnum<{
  Healthy: Record<never, never>
  Reviving: { readonly attempts: number; readonly nextAt: number }
}>

export const Revive = Data.taggedEnum<Revive>()

const delayAfter = (attempts: number): number =>
  Math.min(firstDelay * 2 ** (attempts - 1), maxDelay)

/** One check's outcome: the next state, and whether to revive now. */
export type ReviveStep = { readonly state: Revive; readonly revive: boolean }

const reviveNow = (attempts: number, now: number): ReviveStep => ({
  state: Revive.Reviving({ attempts, nextAt: now + delayAfter(attempts) }),
  revive: true
})

/**
 * One check. A dead pane is revived at once, then again after a doubling wait (2 s … 30 s) while
 * it stays dead; a live one resets the wait.
 */
export const reviveStep = (state: Revive, dead: boolean, now: number): ReviveStep => {
  if (!dead) return { state: Revive.Healthy(), revive: false }

  return Revive.$match(state, {
    Healthy: () => reviveNow(1, now),
    Reviving: ({ attempts, nextAt }) =>
      now < nextAt ? { state, revive: false } : reviveNow(attempts + 1, now)
  })
}

/** Whether the (same-origin) chat frame shows a dead terminal pane; false when unreadable. */
export const hasDeadTerminal = (frame: HTMLIFrameElement): boolean => {
  const frameDocument = frame.contentDocument

  return frameDocument !== null && frameDocument.querySelector(deadPane) !== null
}

/**
 * Sends `online` into the chat frame. OpenCode answers it by reconnecting its event stream
 * ("Network connection restored"), and a reconnect remounts a dead terminal pane: a new snapshot,
 * ticket and WebSocket, like hiding and showing the terminal panel. Made in the frame's realm, as
 * `chat-tabs.ts` does. False when the frame has no document of its own.
 */
export const sendOnline = (frame: HTMLIFrameElement): boolean => {
  const frameWindow = frame.contentWindow
  const frameDocument = frame.contentDocument

  if (frameWindow === null || frameDocument === null) return false

  const event = frameDocument.createEvent('Event')

  event.initEvent('online', false, false)
  frameWindow.dispatchEvent(event)

  return true
}

/**
 * Brings the chat's terminal back after its WebSocket drops. OpenCode's web terminal has no
 * reconnect of its own (anomalyco/opencode#60346: "No automatic reconnect"): a pane whose socket
 * closes stays "Terminal disconnected" unless the event stream happens to reconnect afterwards,
 * which remounts it once. So a drop of the terminal alone (an output burst, a second client), or
 * a remount that fails while the network is still settling, leaves it dead until the panel is
 * hidden and shown again. While the page is visible, Vltra checks the frame every
 * `checkInterval` and revives a dead pane (`sendOnline`) with `reviveStep`'s backoff.
 */
export function useReviveTerminal(frame: RefObject<HTMLIFrameElement | null>, loaded: boolean) {
  useEffect(() => {
    if (!loaded) return

    let state: Revive = Revive.Healthy()

    const check = () => {
      const element = frame.current

      if (element === null || document.visibilityState !== 'visible') return

      const step = reviveStep(state, hasDeadTerminal(element), Date.now())

      state = step.state

      if (step.revive) sendOnline(element)
    }

    const timer = window.setInterval(check, checkInterval)

    return () => window.clearInterval(timer)
  }, [frame, loaded])
}
