'use client'

import { createContext, useContext } from 'react'
import type { ReactNode } from 'react'
import { vltraHref } from '@/app/vltra-href'
import type { VltraScreen } from '@/app/vltra-href'
import type { LiveVltra } from '@/lib/data/vltra/board'
import type { StatsPeriod } from '@/lib/data/vltra/stats-period'

/** The open session (`?session=`, see `use-selected-session.ts`). */
export type SessionSelection = {
  readonly selected: string | undefined
  readonly select: (sessionID: string) => void
  readonly close: () => void
}

/** Where the dashboard is (tab, project filter) and how to move (`use-vltra-nav.ts`). */
export type VltraNav = {
  /** The tab (`?view=`). */
  readonly screen: VltraScreen
  /**
   * `?project=`: the filter of Agents and Stats (a `projectKey`), the page Projects shows; never
   * set on Settings.
   */
  readonly project: string | undefined
  /** Stats' range (`?range=` / `?from=&to=`); the default on the other tabs. */
  readonly period: StatsPeriod
  /** `screen`'s URL (`moveTo` for the filter), keeping the open session. */
  readonly href: (screen: VltraScreen, project?: string) => string
  /** Shows `href`'s URL in place, pushing a history entry (nothing when already there). */
  readonly show: (screen: VltraScreen, project?: string) => void
  /** Changes the filter, or Projects' page, in place (replaces the history entry). */
  readonly setProject: (project: string | undefined) => void
  /**
   * Opens a project's page on Projects as a step of its own (the phone's list → page): pushes an
   * entry, so the system back returns to the list.
   */
  readonly openProject: (project: string) => void
  /**
   * Back to the Projects list: goes back when `openProject` pushed the entry on this tab, else
   * (a deep link, a filter brought from another tab) replaces it without the project.
   */
  readonly closeProject: () => void
  /** Changes Stats' range in place (replaces the history entry). */
  readonly setPeriod: (period: StatsPeriod) => void
  /** Opens a session on the Agents tab, unfiltered (the launcher's landing): pushes an entry. */
  readonly openSession: (sessionID: string) => void
}

/** What every tab reads: the live vltra (optimistic overrides applied), the clock, the URL. */
export type Vltra = {
  readonly view: LiveVltra
  readonly now: number
  readonly selection: SessionSelection
  readonly nav: VltraNav
}

const VltraContext = createContext<Vltra | undefined>(undefined)

export function VltraProvider({
  vltra,
  children
}: {
  readonly vltra: Vltra
  readonly children: ReactNode
}) {
  return <VltraContext value={vltra}>{children}</VltraContext>
}

export function useVltra(): Vltra {
  const vltra = useContext(VltraContext)

  if (vltra === undefined) throw new Error('useVltra needs a VltraProvider')

  return vltra
}

/** A session's URL on the current tab (its chat opens beside the tab). */
export const sessionHref = (nav: VltraNav, sessionID: string) =>
  vltraHref(nav.screen, { project: nav.project, session: sessionID, period: nav.period })
