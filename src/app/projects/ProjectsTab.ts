import { Effect } from 'effect'
import { Component, Mount } from 'effect/ui'
import { FocusOnMount } from '../kit/Focus.ts'
import { Icon } from '../kit/Icon.ts'
import { Logo } from '../components/Logo.ts'
import { SessionSplit, SnoozePicker } from '../shell/OpenSessionPanel.ts'
import { ShellDef } from '../shell/ShellDef.ts'
import { ShellMessage } from '../shell/ShellModel.ts'
import type { ShellModel } from '../shell/ShellModel.ts'
import type { ShellState } from '../shell/ShellState.ts'
import { ProjectDialogs } from './ProjectDialogs.ts'
import { ProjectListRows } from './ProjectList.ts'
import { ProjectPage } from './ProjectPage.ts'
import { ProjectSearch } from './ProjectsUpdate.ts'
import type { ProjectsState } from './ProjectsState.ts'

// The Projects tab (`?view=projects`; the Next app's `projects-tab.tsx`): a list of projects and
// the selected one's page, `?project=` naming it. Desktop: the list in a column, the page beside it
// (the first project without one), an open session's chat docked on the right. Phone: the list is
// a screen, a project opens as the next one (a history entry, so the system back returns), the tab
// bar stays.

/** A project's page starts at its top on the phone, wherever the list was scrolled. */
const ScrollToTop = Mount.make('ScrollToTop', {}, (_node: Element) =>
  Effect.sync(() => {
    document.scrollingElement?.scrollTo(0, 0)

    return Component.noop
  })
)

const Empty = ShellDef.fragment(h =>
  h.p
    .class('text-muted-foreground px-4 py-10 text-center')
    .children('No projects yet. Start a session in ocb or with New; it shows up here live.')
)

const searchInputClass =
  'placeholder:text-muted-foreground min-w-0 flex-1 bg-transparent text-[13px] outline-none'

/**
 * The desktop: the list (300px: `Find a project`, then the rows) and the selected project's page;
 * `j` / `k` (and `↓` / `↑`, in the search too) select the next or previous project as listed, `/`
 * finds, `Enter` opens Agents filtered to it (`ShellKeys.ts`).
 */
const ProjectsDesktop = ShellDef.fragment(
  (h, model: ShellModel, state: ShellState, projects: ProjectsState, now: number) => {
    const { shown } = projects

    if (shown === undefined) return Empty(h)

    return h.div.class('flex min-h-0 flex-1').children(
      h.aside
        .attr('aria-label', 'Project list')
        .class('flex min-h-0 w-[300px] shrink-0 flex-col border-r')
        .children(
          h.label
            .class(
              'focus-within:border-foreground mx-3 mt-3 mb-2 flex h-[38px] shrink-0 items-center gap-2 rounded-md border px-3'
            )
            .children(
              Icon(h, 'search', 'text-muted-foreground size-3.5', 1.8),
              h.input
                .ref(ProjectSearch)
                .attrs({
                  placeholder: 'Find a project',
                  'aria-label': 'Find a project',
                  spellcheck: 'false',
                  autocapitalize: 'off',
                  autocorrect: 'off'
                })
                .value(model.projectQuery)
                .class(searchInputClass)
                .on('input', ({ value }) => ShellMessage.TypedProjectQuery({ text: value }))
                .on(
                  'keydown',
                  ({ key }) => {
                    switch (key) {
                      case 'ArrowDown':
                        return ShellMessage.PressedProjectSearchKey({ key: 'down' })
                      case 'ArrowUp':
                        return ShellMessage.PressedProjectSearchKey({ key: 'up' })
                      case 'Enter':
                        return ShellMessage.PressedProjectSearchKey({ key: 'enter' })
                      case 'Escape':
                        return ShellMessage.PressedProjectSearchKey({ key: 'escape' })
                      default:
                        return undefined
                    }
                  },
                  { preventDefault: true }
                )
            ),
          h.div.class('border-hairline min-h-0 flex-1 overflow-y-auto border-t').children(
            ProjectListRows(h, {
              route: model.route,
              list: projects.list,
              matches: projects.matches,
              selected: shown.id,
              quietOpen: projects.quietOpen,
              phone: false,
              now
            })
          )
        ),
      h.div
        .class('min-h-0 min-w-0 flex-1 overflow-y-auto')
        .children(ProjectPage(h, model, state, shown, now)),
      SessionSplit(h, model, state, now)
    )
  }
)

/** The phone's `Find`: a button, or the search with its × (Enter only puts the keyboard away). */
const PhoneFind = ShellDef.fragment((h, model: ShellModel) =>
  model.projectFinding
    ? h.label
        .key('finding')
        .class(
          'focus-within:border-foreground flex h-10 min-w-0 flex-1 items-center gap-2 rounded-md border pr-1 pl-3'
        )
        .children(
          Icon(h, 'search', 'text-muted-foreground size-[15px] shrink-0', 1.6),
          h.input
            .ref(ProjectSearch)
            .attrs({
              placeholder: 'Find a project',
              'aria-label': 'Find a project',
              enterkeyhint: 'done',
              spellcheck: 'false',
              autocapitalize: 'off',
              autocorrect: 'off'
            })
            .value(model.projectQuery)
            .class(searchInputClass)
            .onMount(FocusOnMount({}))
            .on('input', ({ value }) => ShellMessage.TypedProjectQuery({ text: value }))
            .on(
              'keydown',
              ({ key }) =>
                key === 'Enter'
                  ? ShellMessage.PressedProjectSearchKey({ key: 'enter' })
                  : undefined,
              { preventDefault: true }
            ),
          h.button
            .attrs({ type: 'button', 'aria-label': 'Stop finding' })
            .class(
              'text-muted-foreground active:bg-accent/60 flex size-8 shrink-0 items-center justify-center rounded-md outline-none'
            )
            .on('click', ShellMessage.ClickedStopFindingProjects())
            .children(Icon(h, 'x', 'size-4', 1.6))
        )
    : h.button
        .key('find')
        .attr('type', 'button')
        .class(
          'focus-visible:ring-ring/50 active:bg-accent/60 flex h-10 items-center gap-2 rounded-md border px-3 text-[13px] outline-none focus-visible:ring-[3px]'
        )
        .on('click', ShellMessage.ClickedFindProjects())
        .children(Icon(h, 'search', 'text-muted-foreground size-[15px]', 1.6), 'Find')
)

/**
 * The phone: the list screen (the wordmark, `Find`, the rows) or, with `?project=`, that project's
 * page; back returns to the list (`RequestedCloseProject`).
 */
const ProjectsPhone = ShellDef.fragment(
  (h, model: ShellModel, state: ShellState, projects: ProjectsState, now: number) => {
    const { shown } = projects

    if (shown !== undefined) {
      return h.div
        .key(`page-${shown.id}`)
        .class('contents')
        .onMount(ScrollToTop({}))
        .children(ProjectPage(h, model, state, shown, now), SessionSplit(h, model, state, now))
    }

    const all = projects.list.active.length + projects.list.quiet.length

    return h.div
      .key('list')
      .class('flex flex-col pb-6')
      .children(
        h.div
          .class('flex h-12 items-center justify-between gap-3 px-4')
          .children(Logo(h, 'h-3.5'), PhoneFind(h, model)),
        all === 0
          ? Empty(h)
          : h.div.class('border-hairline border-t').children(
              ProjectListRows(h, {
                route: model.route,
                list: projects.list,
                matches: projects.matches,
                selected: undefined,
                quietOpen: projects.quietOpen,
                phone: true,
                now
              })
            )
      )
  }
)

/** Projects: the list and a project's page, laid out for the desktop or the phone. */
export const ProjectsTab = ShellDef.fragment((h, model: ShellModel, state: ShellState) => {
  const { projects, now } = state

  if (projects === undefined || now === undefined) {
    return h.div.attr('aria-busy', 'true').class('flex min-h-0 flex-1')
  }

  return [
    model.phone
      ? ProjectsPhone(h, model, state, projects, now)
      : ProjectsDesktop(h, model, state, projects, now),
    projects.shown !== undefined && ProjectDialogs(h, model, state, projects.shown, now),
    SnoozePicker(h, model, state, now)
  ]
})
