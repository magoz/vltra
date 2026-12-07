import { agentsSections } from './Board.ts'
import type { AgentsList, AgentsSection, BoardRow } from './Board.ts'

// What the Agents sidebar's keys step through (`j` / `k`, `1`–`9`, Enter): its rows, then each
// docked section's header and the open section's rows. Pure, so both clients step alike.

export const sectionNames: Readonly<Record<AgentsSection, string>> = {
  working: 'Working',
  snoozed: 'Snoozed',
  handled: 'Done'
}

/** What an open section says with nothing in it. */
export const sectionEmptyText: Readonly<Record<AgentsSection, string>> = {
  working: 'Nothing running.',
  snoozed: 'Nothing snoozed.',
  handled: 'Nothing done in the last 24h.'
}

/** The keyboard cursor's key for a section's header (rows use their session id). */
export const sectionKey = (section: AgentsSection): string => `section:${section}`

/** The sections the dock shows: Snoozed only while something is snoozed. */
export const shownSections = (list: AgentsList): ReadonlyArray<AgentsSection> =>
  agentsSections.filter(section => section !== 'snoozed' || list.sections.snoozed.length > 0)

/** What `j` / `k` step through: the needs-me rows, then each docked header and the open one's rows. */
export type Entry =
  | { readonly kind: 'row'; readonly key: string; readonly item: BoardRow }
  | { readonly kind: 'section'; readonly key: string; readonly section: AgentsSection }

const rowEntry = (item: BoardRow): Entry => ({ kind: 'row', key: item.row.id, item })

export const entriesOf = (
  list: AgentsList,
  open: AgentsSection | undefined
): ReadonlyArray<Entry> => [
  ...list.needsYou.map(rowEntry),
  ...shownSections(list).flatMap((section): ReadonlyArray<Entry> => [
    { kind: 'section', key: sectionKey(section), section },
    ...(section === open ? list.sections[section].map(rowEntry) : [])
  ])
]

/**
 * `j` / `k` on a docked header (a row opens instead): the entry's key, where it was in case it
 * leaves, and the open session it was moved under. Opening another session spends it.
 */
export type Cursor = {
  readonly key: string
  readonly index: number
  readonly under: string | undefined
}

/** The cursor's entry: its own, or the one now in its place when it left; none without a cursor. */
export const resolveCursor = (
  entries: ReadonlyArray<Entry>,
  cursor: Cursor | undefined
): number => {
  if (cursor === undefined || entries.length === 0) return -1

  const found = entries.findIndex(entry => entry.key === cursor.key)

  return found >= 0 ? found : Math.min(cursor.index, entries.length - 1)
}

/** `j` / `k`: from the cursor (a header), else from the open session's row, else the first. */
export const steppedIndex = (
  entries: ReadonlyArray<Entry>,
  cursorIndex: number,
  open: string | undefined,
  delta: 1 | -1
): number => {
  const from = cursorIndex >= 0 ? cursorIndex : entries.findIndex(entry => entry.key === open)

  return from < 0 ? 0 : Math.max(0, Math.min(from + delta, entries.length - 1))
}
