'use client'

import { Predicate } from 'effect'

/** An installed web app's own window: no tabs, no address bar (a tab in fullscreen is not one). */
const appModes: ReadonlyArray<string> = ['standalone', 'window-controls-overlay']

/**
 * Whether Vltra runs as the installed app (`manifest.ts`, `display: standalone`), read when
 * asked: Chrome's "Open in app" moves an open page into an app window. False on the server
 * (and in jsdom, which has no `matchMedia`).
 */
export const isInstalledApp = (): boolean =>
  Predicate.isFunction(globalThis.matchMedia) &&
  appModes.some(mode => globalThis.matchMedia(`(display-mode: ${mode})`).matches)

/** A Mac, where `⌘` edits and `⌃` is free; elsewhere `Ctrl` edits. */
export const isMac = (): boolean => /Macintosh|Mac OS X/.test(navigator.userAgent)
