import type { VltraConnection } from './Vltra.ts'

/** The browser's own link to Vltra's event stream (OpenCode's status is in `live.connection`). */
export type StreamStatus = 'live' | 'reconnecting'

export type LinkStatus = {
  readonly label: string
  readonly detail: string
  readonly healthy: boolean
  /**
   * Vltra's attempts to reach OpenCode keep failing (not a reconnect under way): red, where a
   * reconnect is muted.
   */
  readonly failed: boolean
}

/** Reconnects shorter than this (a page load, a woken phone) say nothing. */
export const reconnectGrace = 3000

/** One status for two links: browser → Vltra (event stream) and Vltra → OpenCode (watcher). */
export const linkStatus = (stream: StreamStatus, connection: VltraConnection): LinkStatus => {
  if (stream === 'reconnecting') {
    return {
      label: 'reconnecting…',
      detail: 'Reconnecting to Vltra',
      healthy: false,
      failed: false
    }
  }

  if (connection.status !== 'connected') {
    const failed = connection.status === 'disconnected' && connection.failures > 0
    const reason = connection.error === undefined ? '' : ` (${connection.error})`

    return {
      label: failed ? 'OpenCode unreachable' : 'reconnecting to OpenCode…',
      detail: failed
        ? `Vltra cannot reach OpenCode${reason}; rows may be stale`
        : `Vltra is reconnecting to OpenCode${reason}; rows may be stale`,
      healthy: false,
      failed
    }
  }

  return {
    label: 'live',
    detail:
      connection.version === undefined
        ? 'Connected to OpenCode'
        : `Connected to OpenCode ${connection.version}`,
    healthy: true,
    failed: false
  }
}
