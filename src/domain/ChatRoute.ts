import { Data } from 'effect'
import type { VltraRow } from './Vltra.ts'

// Where the session panel's OpenCode chat is, read from its URL (OpenCode's own router moves it).
// Pure, so both clients and their tests read the same rules.

/** OpenCode's session route (v2.0.22 `app/src/shell/routes/session.ts`): `/server/<key>/session/<id>`. */
const sessionPath = /^\/server\/([^/]+)\/session\/([^/]+)$/

const parse = (href: string): URL | undefined => (URL.canParse(href) ? new URL(href) : undefined)

/** The session a chat URL shows, if it is OpenCode's session route. */
const sessionAt = (href: string): string | undefined => {
  const url = parse(href)

  return url === undefined ? undefined : sessionPath.exec(url.pathname)?.[2]
}

/** OpenCode's home, where the chat goes once its last tab closes (`navigate("/")`). */
const isHome = (href: string): boolean => parse(href)?.pathname === '/'

/** What Vltra does when the chat moves on its own (`chatMove`). */
export type ChatMove = Data.TaggedEnum<{
  Follow: { readonly sessionID: string }
  Close: Record<never, never>
  Stay: Record<never, never>
}>

export const ChatMove = Data.taggedEnum<ChatMove>()

/**
 * The chat's URL went from `from` to `to`, and Vltra last sent it `shown`. OpenCode moved it on
 * its own (its tabs and links, the next tab after an archive): Vltra follows to a session it lists
 * (`listed`), so its open session stays the one on screen; it stays for one it does not (a
 * subagent, an archived one) and for any other page; and closes when OpenCode left a session for
 * its home, having no tab left. Vltra's own moves (`to` shows `shown`) need nothing.
 */
export const chatMove = (
  from: string,
  to: string,
  shown: string,
  listed: (sessionID: string) => boolean
): ChatMove => {
  const sessionID = sessionAt(to)

  if (sessionID !== undefined) {
    return sessionID !== shown && listed(sessionID)
      ? ChatMove.Follow({ sessionID })
      : ChatMove.Stay()
  }

  return isHome(to) && sessionAt(from) !== undefined ? ChatMove.Close() : ChatMove.Stay()
}

/**
 * Whether the chat showing `current` can move to `target` inside OpenCode's own router: both its
 * session route, on the same origin and server.
 */
export const isChatRoute = (current: string, target: string): boolean => {
  const from = parse(current)
  const to = parse(target)

  if (from === undefined || to === undefined || from.origin !== to.origin) return false

  const fromServer = sessionPath.exec(from.pathname)?.[1]

  return fromServer !== undefined && fromServer === sessionPath.exec(to.pathname)?.[1]
}

/** Done (handled) sessions other than the open one, sorted: the tabs the chat should not keep. */
export const doneTabs = (rows: ReadonlyMap<string, VltraRow>, open: string): Array<string> =>
  Array.from(rows.values())
    .flatMap(row => (row.state === 'handled' && row.id !== open ? [row.id] : []))
    .sort()
