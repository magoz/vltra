import { projectMeta } from '#domain/ProjectsView'
import type { ProjectList, ProjectSummary } from '#domain/ProjectsView'
import { relativeTime } from '#domain/VltraFormat'
import type { Html } from 'effect/ui/html'
import { isPlainClick } from '../agents/AgentRows.ts'
import { ScrollIntoView } from '../components/ScrollIntoView.ts'
import { cn } from '../kit/ClassNames.ts'
import { AppRoute, withProject } from '../routes.ts'
import type { DashboardRoute } from '../routes.ts'
import { ShellMessage } from '../shell/ShellModel.ts'

// The Projects list (the Next app's `project-list.tsx`): a row per project, name and age over a
// muted line of what is there, the quiet ones folded into one row at the end. The desktop's column
// (the selected row marked like Agents' open session) and the phone's screen (60px rows, a tap
// opens the project's page) share it.

type H = Html.H<ShellMessage>

/** `2 need you` (green) `· 2 working · 2 PRs`, or what there is. */
const Meta = (h: H, project: ProjectSummary) =>
  projectMeta(project).map((part, index) =>
    h.span
      .key(part.text)
      .children(
        index === 0 ? null : ' · ',
        h.span.class(cn(part.green && 'text-attention')).children(part.text)
      )
  )

/**
 * A project's row: a link to its page (`?project=`), so a modified click opens a tab; a plain
 * click selects it in place (desktop) or opens its page (phone).
 */
const ProjectRow = (
  h: H,
  options: {
    readonly route: DashboardRoute
    readonly project: ProjectSummary
    readonly selected: boolean
    readonly phone: boolean
    readonly now: number
  }
) => {
  const { project, selected, phone } = options

  const link = h.a
    .attrs({
      href: AppRoute.print(withProject(options.route, project.id)),
      'aria-current': selected ? 'true' : undefined,
      'data-project': project.id,
      'data-selected': String(selected)
    })
    .on(
      'click',
      payload =>
        isPlainClick(payload) ? ShellMessage.ClickedProject({ project: project.id }) : undefined,
      { preventDefault: true }
    )
    .class(
      cn(
        'border-hairline hover:bg-accent/40 data-[selected=true]:bg-card data-[selected=true]:border-l-attention focus-visible:ring-ring/50 grid grid-cols-[minmax(0,1fr)_auto] items-center border-b border-l-2 border-l-transparent outline-none focus-visible:ring-[3px] focus-visible:ring-inset',
        phone
          ? 'active:bg-accent/60 min-h-15 gap-x-3 gap-y-[5px] py-[11px] pr-4 pl-3.5'
          : 'gap-x-2.5 gap-y-1 py-[9px] pr-3.5 pl-3'
      )
    )
    .children(
      h.span
        .class(
          cn('truncate font-semibold', phone ? 'text-[15px]' : 'text-[13.5px]', 'leading-[1.2]')
        )
        .children(project.name),
      h.span
        .class(
          cn(
            'text-muted-foreground text-right',
            phone ? 'text-xs' : 'text-[11.5px]',
            'leading-[1.2]'
          )
        )
        .children(project.latest === undefined ? null : relativeTime(project.latest, options.now)),
      h.span
        .class(
          cn(
            'text-muted-foreground col-span-2 truncate',
            phone ? 'text-xs' : 'text-[11.5px]',
            'leading-[1.2]'
          )
        )
        .children(Meta(h, project))
    )

  return h.li.key(project.id).children(selected ? link.onMount(ScrollIntoView({})) : link)
}

/**
 * The list's rows: the active projects, the quiet fold (`N quiet for 30 days · show ›`, opening in
 * place), or, with `matches`, the search's matches flat.
 */
export const ProjectListRows = (
  h: H,
  options: {
    readonly route: DashboardRoute
    readonly list: ProjectList
    readonly matches: ReadonlyArray<ProjectSummary> | undefined
    readonly selected: string | undefined
    readonly quietOpen: boolean
    readonly phone: boolean
    readonly now: number
  }
) => {
  const { list, matches, phone } = options

  const row = (project: ProjectSummary) =>
    ProjectRow(h, {
      route: options.route,
      project,
      selected: project.id === options.selected,
      phone,
      now: options.now
    })

  if (matches !== undefined) {
    return matches.length === 0
      ? h.p
          .class('text-muted-foreground px-4 py-6 text-center text-xs')
          .children('No matching projects.')
      : h.ul.attr('aria-label', 'Matching projects').children(matches.map(row))
  }

  return [
    h.ul.key('projects').attr('aria-label', 'Projects').children(list.active.map(row)),
    list.quiet.length > 0 &&
      h.button
        .key('quiet')
        .attrs({ type: 'button', 'aria-expanded': options.quietOpen ? 'true' : 'false' })
        .class(
          cn(
            'text-muted-foreground hover:text-foreground focus-visible:ring-ring/50 flex w-full justify-between text-left text-xs leading-none outline-none focus-visible:ring-[3px] focus-visible:ring-inset',
            phone ? 'p-4' : 'px-3.5 py-3'
          )
        )
        .on('click', ShellMessage.ClickedQuietProjects())
        .children(
          h.span.children(`${list.quiet.length} quiet for 30 days`),
          h.span.children(options.quietOpen ? 'hide' : 'show ›')
        ),
    list.quiet.length > 0 &&
      options.quietOpen &&
      h.ul
        .key('quiet-projects')
        .attr('aria-label', 'Quiet projects')
        .class('border-hairline border-t')
        .children(list.quiet.map(row))
  ]
}
