import {
  CalendarDay,
  defaultStatsPreset,
  fromParam,
  rangeParam,
  StatsPeriod,
  statsPeriodOf,
  StatsPreset,
  toParam
} from '#domain/StatsPeriod'
import { hasFilter, moveTo } from '#domain/VltraHref'
import type { VltraScreen } from '#domain/VltraHref'
import { Predicate, Schema } from 'effect'
import { Route } from 'effect/ui'

/**
 * The tabs that have a `?view=`: Agents is the default, so no param. Any other value (`agents`,
 * `board`, the tabs' old names) decodes as absent, so old links open Agents and the Router drops
 * the param.
 */
const ViewParam = Schema.Literals(['projects', 'stats', 'settings'])

/**
 * The dashboard is one page, `/` (`#domain/VltraHref`): the tab (`view`), the project (Agents' and
 * Stats' filter, the project whose page Projects shows), Stats' range (`range`, or `from` and `to`)
 * and the open session (`session`, kept across tabs). Every search field is optional, so a value
 * that does not decode is dropped rather than failing the page. `/projects`, the old Projects
 * page, opens the tab, keeping the open session. Anything else is the catch-all.
 */
export const AppRoute = Route.union(
  {
    Dashboard: Route.make('/', {
      search: {
        view: Schema.optional(ViewParam),
        project: Schema.optional(Schema.String),
        range: Schema.optional(StatsPreset),
        from: Schema.optional(CalendarDay),
        to: Schema.optional(CalendarDay),
        session: Schema.optional(Schema.String)
      }
    }),
    NotFound: Route.make('/*')
  },
  Route.redirect('/projects', (_params, search): { readonly _tag: string } => {
    const session = search.session

    return AppRoute.Dashboard({
      search: Predicate.isString(session) ? { view: 'projects', session } : { view: 'projects' }
    })
  })
)

export type AppRoute = typeof AppRoute.Type

export type DashboardRoute = Extract<AppRoute, { readonly _tag: 'Dashboard' }>

type DashboardSearch = {
  -readonly [K in keyof DashboardRoute['search']]: DashboardRoute['search'][K]
}

/** The tab a dashboard route shows. */
export const screenOf = (route: DashboardRoute): VltraScreen => route.search.view ?? 'agents'

/** The project of the tab showing (a filter, or Projects' page); Settings has none. */
export const projectOf = (route: DashboardRoute): string | undefined =>
  hasFilter(screenOf(route)) ? route.search.project : undefined

/** Stats' range (`statsPeriodOf`): the default 7 days unless the route names a valid one. */
export const periodOf = (route: DashboardRoute): StatsPeriod => {
  const { range, from, to } = route.search

  const params = new Map([
    [rangeParam, range],
    [fromParam, from],
    [toParam, to]
  ])

  return statsPeriodOf({ get: name => params.get(name) ?? null })
}

/** The URL of a place: `vltraHref`'s rules (Stats' range only on Stats, left out at its default). */
const dashboardAt = (
  screen: VltraScreen,
  project: string | undefined,
  period: StatsPeriod,
  session: string | undefined
): DashboardRoute => {
  const search: DashboardSearch = {}

  if (screen !== 'agents') search.view = screen

  if (project !== undefined && hasFilter(screen)) search.project = project

  if (screen === 'stats') {
    StatsPeriod.$match(period, {
      Preset: ({ preset }) => {
        if (preset !== defaultStatsPreset) search.range = preset
      },
      Days: ({ from, to }) => {
        search.from = from
        search.to = to
      }
    })
  }

  if (session !== undefined) search.session = session

  return AppRoute.Dashboard({ search })
}

/**
 * The route of `screen` from `route` (`moveTo` and `vltraHref`'s rules): its project when given,
 * else Agents and Stats keep their filter between themselves; Stats keeps its range (left out
 * when the default); the open session stays.
 */
export const dashboardTo = (
  route: DashboardRoute,
  screen: VltraScreen,
  project?: string
): DashboardRoute => {
  const to = moveTo({ screen: screenOf(route), project: projectOf(route) }, screen, project)

  return dashboardAt(to.screen, to.project, periodOf(route), route.search.session)
}

/** `route` with `project` as its filter (or Projects' page), or none: in place, `setProject`. */
export const withProject = (route: DashboardRoute, project: string | undefined) =>
  dashboardAt(screenOf(route), project, periodOf(route), route.search.session)

/** `route` with `session` open, or none. */
export const withSession = (route: DashboardRoute, session: string | undefined) =>
  dashboardAt(screenOf(route), projectOf(route), periodOf(route), session)

/** `route` with Stats' range `period` (in place: `nav.setPeriod`). */
export const withPeriod = (route: DashboardRoute, period: StatsPeriod) =>
  dashboardAt(screenOf(route), projectOf(route), period, route.search.session)
