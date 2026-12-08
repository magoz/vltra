import { ProjectFilter } from '../components/ProjectFilter.ts'
import { StatsPageLazy } from '../Pages.ts'
import { periodOf, projectOf } from '../routes.ts'
import { SessionSplit, SnoozePicker } from '../shell/OpenSessionPanel.ts'
import { ShellDef } from '../shell/ShellDef.ts'
import { ShellMessage } from '../shell/ShellModel.ts'
import type { ShellModel } from '../shell/ShellModel.ts'
import { filterOptions } from '../shell/ShellState.ts'
import type { ShellState } from '../shell/ShellState.ts'
import type { StatsSample } from './StatsSample.ts'
import { StatsPageSkeleton } from './StatsSkeleton.ts'

// The Stats tab in the shell (`?view=stats`): the page (lazy, its own chunk; its skeleton while it
// loads), the project filter it shows (the shell's, `/` opens it), the open session docked beside
// it. The page draws Vltra's list as sampled (`statsSample`), not as every live event leaves it.

/** The live vltra and clock now, for Stats to draw (none until both are known). */
export const statsSampleOf = (state: ShellState): StatsSample | null =>
  state.view === undefined || state.now === undefined ? null : { view: state.view, now: state.now }

export const StatsTab = ShellDef.fragment((h, model: ShellModel, state: ShellState) => {
  const sample = model.statsSample ?? statsSampleOf(state)
  const now = state.now
  const project = projectOf(model.route)
  const timeZone = h.props.timeZone

  return [
    h.div
      .key('stats')
      .class('flex min-h-0 flex-1 flex-col lg:flex-row')
      .children(
        sample === null
          ? StatsPageSkeleton(h)
          : StatsPageLazy(h, {
              key: 'stats-page',
              props: {
                period: periodOf(model.route),
                filter: project ?? null,
                timeZone,
                sample
              },
              slots: {
                filter: ProjectFilter(h, {
                  key: 'stats-filter',
                  props: {
                    value: project ?? null,
                    options: filterOptions(sample.view, project),
                    open: model.filterOpen,
                    labelled: true
                  },
                  onEmit: {
                    Picked: ({ project: picked }) =>
                      ShellMessage.PickedProjectFilter({ project: picked }),
                    RequestedOpen: () => ShellMessage.RequestedOpenProjectFilter(),
                    RequestedClose: () => ShellMessage.RequestedCloseProjectFilter()
                  }
                })
              },
              onEmit: {
                PickedPeriod: ({ period }) => ShellMessage.PickedStatsPeriod({ period }),
                Answered: () => ShellMessage.AnsweredStatsRead()
              },
              fallback: () => StatsPageSkeleton(h)
            }),
        now !== undefined && SessionSplit(h, model, state, now)
      ),
    now !== undefined && SnoozePicker(h, model, state, now)
  ]
})
