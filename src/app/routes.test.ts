import { StatsPeriod } from '#domain/StatsPeriod'
import { moveTo, vltraHref } from '#domain/VltraHref'
import type { VltraScreen } from '#domain/VltraHref'
import { describe, expect, it } from '@effect/vitest'
import { Option, Predicate } from 'effect'
import { AppRoute, dashboardTo, periodOf, projectOf, screenOf } from './routes.ts'
import type { DashboardRoute } from './routes.ts'

const dashboard = (url: string): DashboardRoute => {
  const route = Option.getOrUndefined(AppRoute.parse(url))

  if (!Predicate.isTagged(route, 'Dashboard')) throw new Error(`${url} is not the dashboard`)

  return route
}

const screens: ReadonlyArray<VltraScreen> = ['agents', 'projects', 'stats', 'settings']

describe('AppRoute', () => {
  it('reads the tab from ?view=: projects, stats or settings, else Agents', () => {
    expect(screenOf(dashboard('/'))).toBe('agents')
    expect(screenOf(dashboard('/?view=projects'))).toBe('projects')
    expect(screenOf(dashboard('/?view=stats'))).toBe('stats')
    expect(screenOf(dashboard('/?view=settings'))).toBe('settings')
    // The board's and Focus' old names, for old links: both are Agents now.
    expect(screenOf(dashboard('/?view=agents'))).toBe('agents')
    expect(screenOf(dashboard('/?view=board&session=ses_1'))).toBe('agents')
    expect(dashboard('/?view=board&session=ses_1').search.session).toBe('ses_1')
  })

  it('keeps the project on every tab but Settings', () => {
    expect(projectOf(dashboard('/?project=prj_a'))).toBe('prj_a')
    expect(projectOf(dashboard('/?view=projects&project=prj_a'))).toBe('prj_a')
    expect(projectOf(dashboard('/?view=settings&project=prj_a'))).toBeUndefined()
  })

  it("reads Stats' range: a preset, valid days in order, else 7 days", () => {
    expect(periodOf(dashboard('/?view=stats'))).toEqual(StatsPeriod.Preset({ preset: '7d' }))
    expect(periodOf(dashboard('/?view=stats&range=30d'))).toEqual(
      StatsPeriod.Preset({ preset: '30d' })
    )
    expect(periodOf(dashboard('/?view=stats&from=2026-11-01&to=2026-11-30&range=24h'))).toEqual(
      StatsPeriod.Days({ from: '2026-11-01', to: '2026-11-30' })
    )
    // Out of order, or not a day: the preset, else the default.
    expect(periodOf(dashboard('/?view=stats&from=2026-11-30&to=2026-11-01&range=90d'))).toEqual(
      StatsPeriod.Preset({ preset: '90d' })
    )
    expect(periodOf(dashboard('/?view=stats&range=1y&from=2026-02-30&to=2026-03-01'))).toEqual(
      StatsPeriod.Preset({ preset: '7d' })
    )
  })

  it('opens Projects for the old /projects, keeping the open session', () => {
    expect(AppRoute.parse('/projects?session=ses_1')).toEqual(
      Option.some(AppRoute.Dashboard({ search: { view: 'projects', session: 'ses_1' } }))
    )
    expect(AppRoute.parse('/projects')).toEqual(
      Option.some(AppRoute.Dashboard({ search: { view: 'projects' } }))
    )
  })

  it('sends any other path to the catch-all', () => {
    expect(Option.map(AppRoute.parse('/sessions/ses_1'), route => route._tag)).toEqual(
      Option.some('NotFound')
    )
  })

  it("moves between tabs by the Next app's rules (vltraHref, moveTo)", () => {
    const from = [
      '/',
      '/?session=ses_1',
      '/?project=prj_a',
      '/?project=prj_a&session=ses_1',
      '/?view=projects&project=prj_b&session=ses_1',
      '/?view=stats&project=prj_a&range=30d',
      '/?view=stats&range=7d',
      '/?view=stats&from=2026-11-01&to=2026-11-30&session=ses_2',
      '/?view=settings&session=ses_1'
    ]

    for (const url of from) {
      const route = dashboard(url)

      for (const screen of screens) {
        // `useVltraNav`'s `href`: the place `moveTo` gives, the session, Stats' own range.
        const to = moveTo({ screen: screenOf(route), project: projectOf(route) }, screen)

        expect([url, screen, AppRoute.print(dashboardTo(route, screen))]).toEqual([
          url,
          screen,
          vltraHref(to.screen, {
            project: to.project,
            session: route.search.session,
            period: screenOf(route) === 'stats' ? periodOf(route) : undefined
          })
        ])
      }
    }
  })

  it('lands on a given project (a project page’s Open in Agents)', () => {
    expect(
      AppRoute.print(dashboardTo(dashboard('/?view=projects&project=prj_b'), 'agents', 'prj_b'))
    ).toBe('/?project=prj_b')
  })
})
