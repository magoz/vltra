import { statsPeriodParams } from '@/lib/data/vltra/stats-period'
import type { StatsPeriod } from '@/lib/data/vltra/stats-period'

// The dashboard is one page, `/`: the tab in `?view=` (Agents, the default, so no param;
// `projects`; `stats`; `settings`), the open session (`?session=<id>`, kept across tabs), the
// project (`?project=<id>`: the filter of Agents and Stats, the project whose page Projects shows)
// and Stats' range
// (`?range=` or `?from=&to=`, `stats-period.ts`; Stats only). One route on purpose: Cache
// Components keeps up to three visited routes mounted in hidden `<Activity>` boundaries, so a
// second route kept a hidden copy of the other page (with its own OpenCode chat) alive and
// restored its stale state on return.
// Pure, so links, keys and history writes agree.

/**
 * The tabs: Agents (every session in one list, the open one inline), Projects, Stats (charts of
 * OpenCode's activity) and Settings (notifications).
 */
export type VltraScreen = 'agents' | 'projects' | 'stats' | 'settings'

export const sessionParam = 'session'

export const projectParam = 'project'

export const viewParam = 'view'

/**
 * The tab a `?view=` value names: `projects`, `stats`, `settings`, else Agents (the default).
 * `agents` and `board`, the board's old names before it merged with Focus, open Agents too, so old
 * links keep working.
 */
export const screenOf = (value: string | null | undefined): VltraScreen =>
  value === 'projects' || value === 'stats' || value === 'settings' ? value : 'agents'

/**
 * Agents and Stats filter to the project, Projects shows its page; Settings has none. One
 * project for the three, so a project's page leads to its sessions and charts and back.
 */
export const hasFilter = (screen: VltraScreen): boolean => screen !== 'settings'

/** A tab and its project (filter, or Projects' page). */
export type VltraPlace = { readonly screen: VltraScreen; readonly project: string | undefined }

/** The tabs whose project is a filter, kept between them. */
const filters = (screen: VltraScreen) => screen === 'agents' || screen === 'stats'

/**
 * Where moving to `screen` lands: on `project` when given (a project page's Open in Agents), else
 * Agents and Stats keep their filter between themselves. Projects' page is its own: it neither
 * takes the filter nor leaves one (a page picked there filtering Agents felt like a trap), and
 * Settings has none.
 */
export const moveTo = (from: VltraPlace, screen: VltraScreen, project?: string): VltraPlace => ({
  screen,
  project: !hasFilter(screen)
    ? undefined
    : (project ?? (filters(from.screen) && filters(screen) ? from.project : undefined))
})

export type VltraLocation = {
  readonly project?: string | undefined
  readonly session?: string | undefined
  /** Stats' range; left out on the other tabs and when it is the default. */
  readonly period?: StatsPeriod | undefined
}

/** `screen`'s URL with its project (`hasFilter`), Stats' range and the open session. */
export const vltraHref = (screen: VltraScreen, location: VltraLocation): string => {
  const params = new URLSearchParams()

  if (screen !== 'agents') params.set(viewParam, screen)

  if (hasFilter(screen) && location.project !== undefined) {
    params.set(projectParam, location.project)
  }

  if (screen === 'stats' && location.period !== undefined) {
    for (const [name, value] of statsPeriodParams(location.period)) params.set(name, value)
  }

  if (location.session !== undefined) params.set(sessionParam, location.session)

  const query = params.toString()

  return query === '' ? '/' : `/?${query}`
}
