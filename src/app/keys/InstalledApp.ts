import { Predicate } from 'effect'

/**
 * The media queries of an installed web app's own window (no tabs, no address bar; a tab in
 * fullscreen is not one), `manifest.webmanifest`'s `display: standalone`: Chrome's "Open in app"
 * moves an open page into one, so the shell listens rather than reading once.
 */
export const appWindowQueries = [
  '(display-mode: standalone)',
  '(display-mode: window-controls-overlay)'
] as const

/** Whether the page runs as the installed app, read now (the chat frame's keys ask per key). */
export const isInstalledApp = (): boolean =>
  Predicate.isFunction(globalThis.matchMedia) &&
  appWindowQueries.some(query => globalThis.matchMedia(query).matches)

/** A Mac, where `⌘` edits and `⌃` is free; elsewhere `Ctrl` edits. */
export const isMac = (userAgent: string): boolean => /Macintosh|Mac OS X/.test(userAgent)
