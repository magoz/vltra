import type { BoardRow } from '#domain/Board'
import { busySessions } from '#domain/Checkouts'
import { busyReason, deleteBlocker } from '#domain/ProjectActions'
import {
  cleanupHeadline,
  doneRows,
  homePath,
  keptText,
  matchesTitle,
  nowRows,
  placeOf,
  stageLines,
  worktreeStages
} from '#domain/ProjectsView'
import type { ProjectSummary, WorktreeLine, WorktreeStage } from '#domain/ProjectsView'
import { isReopenable, isSnoozed, isWaiting } from '#domain/SessionState'
import { wakeText } from '#domain/SnoozeTime'
import type { VltraRow } from '#domain/Vltra'
import {
  activityText,
  endText,
  pendingText,
  plural,
  relativeTime,
  sessionTitle,
  stuckText,
  waitText
} from '#domain/VltraFormat'
import type { Html } from 'effect/ui/html'
import { Menu } from 'effect/ui/kit'
import { Age, ReopenButton, RowLink } from '../agents/AgentRows.ts'
import type { RowContext } from '../agents/AgentRows.ts'
import { labelClass } from '../components/MeterCells.ts'
import { PrBadge } from '../components/PrBadge.ts'
import { StateMarker } from '../components/StateMarker.ts'
import { buttonClass } from '../kit/Button.ts'
import { cn } from '../kit/ClassNames.ts'
import { Icon } from '../kit/Icon.ts'
import { LauncherRequest } from '../launches/Launcher.ts'
import { ShellDef } from '../shell/ShellDef.ts'
import { ShellMessage } from '../shell/ShellModel.ts'
import type { ShellModel } from '../shell/ShellModel.ts'
import type { ShellState } from '../shell/ShellState.ts'
import { doneOf, stageOf } from './ProjectsState.ts'

// A project's page (the Next app's `project-page.tsx`, `session-row.tsx`'s `ProjectRow`,
// `project-cleanup.tsx`'s and `local-branches.tsx`' boxes): what is going on (Now), its worktrees
// by stage behind four chips, Clean up, the branches only on this machine, and its done sessions.
// The desktop shows it beside the list, the phone as a screen of its own. Its confirmations are
// `ProjectDialogs.ts`.

type H = Html.H<ShellMessage>

const pageButton =
  'focus-visible:ring-ring/50 flex shrink-0 items-center justify-center gap-2 rounded-md border outline-none focus-visible:ring-[3px] disabled:opacity-50'

const filled = 'bg-attention border-attention text-background font-semibold'

const outlined = 'hover:bg-accent active:bg-accent/60 text-foreground font-medium'

/** The boxes' buttons (Clean up, Retire all, Delete): outlined, compact. */
export const outlineButton =
  'focus-visible:ring-ring/50 hover:bg-accent active:bg-accent/60 flex items-center justify-center rounded-md border font-medium outline-none focus-visible:ring-[3px] disabled:opacity-50'

/** A section's label row: the uppercase label, a hairline, the count. */
const SectionHeading = (h: H, id: string, name: string, count: number | undefined) =>
  h.h3
    .attr('id', id)
    .class('mt-[18px] mb-2 flex items-center gap-2.5')
    .children(
      h.span.class(cn(labelClass, 'shrink-0')).children(name),
      h.span.attr('aria-hidden', 'true').class('bg-hairline h-px flex-1'),
      count !== undefined &&
        h.span
          .class('text-muted-foreground text-[11.5px] leading-none tabular-nums')
          .children(String(count))
    )

/** `~/dev/repos/o-o · 88 worktrees · 63 done`, the parts that apply. */
const headerLine = (project: ProjectSummary) =>
  [
    project.other
      ? 'sessions outside a repository'
      : project.directory === undefined
        ? undefined
        : homePath(project.directory),
    project.entry?.kind === 'folder' ? 'folder' : undefined,
    project.worktrees.length === 0
      ? undefined
      : plural(project.worktrees.length, 'worktree', 'worktrees'),
    project.counts.done === 0 ? undefined : `${project.counts.done} done`
  ]
    .filter(part => part !== undefined)
    .join(' · ')

/**
 * `+ New session` (filled green: a new session in the primary checkout, opened in Agents, as the
 * launcher's) and `New worktree…` (the launcher's form, the repository chosen); none for a project
 * that is not a checkout on the host, the second none for a plain folder.
 */
const StartButtons = (h: H, project: ProjectSummary, starting: boolean, phone: boolean) => {
  const { entry } = project

  if (entry === undefined) return null

  const size = phone ? 'h-12 min-w-0 px-3 text-sm' : 'h-[34px] px-3 text-[12.5px]'

  return [
    h.button
      .key('new-session')
      .attr('type', 'button')
      .disabled(starting)
      .class(cn(pageButton, filled, size))
      .on(
        'click',
        ShellMessage.ClickedProjectNewSession({ directory: entry.directory, place: entry.name })
      )
      .children(Icon(h, 'plus', 'size-3.5'), starting ? 'Starting…' : 'New session'),
    entry.kind === 'repo' &&
      h.button
        .key('new-worktree')
        .attr('type', 'button')
        .class(cn(pageButton, outlined, size))
        .on(
          'click',
          ShellMessage.RequestedLauncher({
            request: LauncherRequest.NewWorktree({ repo: entry.directory })
          })
        )
        .children('New worktree…')
  ]
}

const menuItemClass =
  'data-highlighted:bg-accent flex min-h-8 w-full cursor-default items-center gap-2 px-3 text-left outline-none select-none data-disabled:opacity-50'

/** The desktop `⋯`: Open in Agents (filtered), Delete project (disabled with why). */
const ProjectMenu = (h: H, model: ShellModel, project: ProjectSummary) => {
  const blocker = deleteBlocker(project)

  return Menu(h, {
    key: `menu-${project.id}`,
    props: {
      open: model.projectDialog?.kind === 'menu',
      items: [
        { value: 'agents', label: 'Open in Agents', disabled: !project.filed },
        { value: 'delete', label: 'Delete project…', disabled: blocker !== undefined }
      ],
      align: 'end',
      side: 'bottom',
      sideOffset: 4
    },
    onEmit: {
      RequestedOpen: () => ShellMessage.ClickedProjectMenu(),
      RequestedClose: () => ShellMessage.RequestedCloseProjectMenu(),
      Picked: ({ value }) =>
        value === 'agents' || value === 'delete'
          ? ShellMessage.PickedProjectMenu({ value })
          : undefined,
      Highlighted: () => undefined,
      RequestedQuery: () => undefined,
      Settled: () => undefined
    },
    view: menu =>
      h.span.class('contents').children(
        menu
          .trigger({
            element: h.button
              .attr('aria-label', `More for ${project.name}`)
              .class(cn(pageButton, outlined, 'text-muted-foreground size-[34px]'))
          })
          .children(Icon(h, 'ellipsis', 'size-4', 1.8)),
        menu
          .positioner(h.div)
          .class('isolate z-50 m-0 overflow-visible border-0 bg-transparent p-0 outline-none')
          .children(
            menu
              .popup(h.div)
              .class(
                'bg-popover text-popover-foreground min-w-48 origin-(--transform-origin) rounded-md border py-1 font-mono text-xs outline-none transition-opacity duration-100 data-starting-style:opacity-0 data-ending-style:opacity-0'
              )
              .children(
                menu
                  .item({ element: h.div, value: 'agents' })
                  .key('agents')
                  .class(menuItemClass)
                  .children('Open in Agents'),
                menu
                  .item({ element: h.div, value: 'delete' })
                  .key('delete')
                  .class(cn(menuItemClass, 'flex-col items-start justify-center gap-0.5 py-1.5'))
                  .children(
                    'Delete project…',
                    blocker !== undefined &&
                      h.span.class('text-muted-foreground text-[11px]').children(blocker)
                  )
              )
          )
      )
  })
}

/** The desktop header: name, path and counts, the start buttons and `⋯`. */
const DesktopHeader = (h: H, model: ShellModel, project: ProjectSummary) =>
  h.div
    .class('mb-4 flex items-start gap-2.5')
    .children(
      h.div
        .class('min-w-0 flex-1')
        .children(
          h.h2.class('truncate text-xl leading-[1.2] font-semibold').children(project.name),
          h.p
            .class('text-muted-foreground mt-1.5 truncate text-xs leading-[1.3]')
            .children(headerLine(project))
        ),
      StartButtons(h, project, model.projectStarting, false),
      ProjectMenu(h, model, project)
    )

/**
 * The phone's 52px header (back to the list, the name with its worktree count, `⋯`), then the
 * start buttons side by side, 48px.
 */
const PhoneHeader = (h: H, model: ShellModel, project: ProjectSummary) => {
  const count = project.worktrees.length

  return [
    h.div
      .key('header')
      .class('flex h-13 shrink-0 items-center gap-1.5 pr-2 pl-2')
      .children(
        h.button
          .attrs({ type: 'button', 'aria-label': 'Back to projects' })
          .class(
            'focus-visible:ring-ring/50 active:bg-accent/60 flex size-10 shrink-0 items-center justify-center rounded-md outline-none focus-visible:ring-[3px]'
          )
          .on('click', ShellMessage.RequestedCloseProject())
          .children(Icon(h, 'chevronLeft', 'size-4.5', 1.6)),
        h.h2
          .class('flex min-w-0 flex-1 items-baseline gap-2 leading-none')
          .children(
            h.span.class('truncate text-base font-semibold').children(project.name),
            count > 0 &&
              h.small
                .class('text-muted-foreground shrink-0 text-xs font-normal')
                .children(plural(count, 'worktree', 'worktrees'))
          ),
        h.button
          .attrs({
            type: 'button',
            'aria-label': `More for ${project.name}`,
            'aria-haspopup': 'dialog'
          })
          .class(
            'text-muted-foreground focus-visible:ring-ring/50 active:bg-accent/60 flex size-10 shrink-0 items-center justify-center rounded-md border outline-none focus-visible:ring-[3px]'
          )
          .on('click', ShellMessage.ClickedProjectMenu())
          .children(Icon(h, 'ellipsis', 'size-4.5', 1.6))
      ),
    project.entry !== undefined &&
      h.div
        .key('start')
        .class('grid grid-cols-2 gap-2 px-4 pb-1.5')
        .children(StartButtons(h, project, model.projectStarting, true))
  ]
}

/** The one-line state label of a Projects row. */
const StateLabel = (h: H, row: VltraRow, now: number) => {
  switch (row.state) {
    case 'blocked':
      return h.span.class('text-attention').children(`blocked · ${pendingText(row)}`)
    case 'working': {
      const stuck = stuckText(row, now)

      return stuck === undefined
        ? h.span.children(
            row.activity === undefined
              ? (waitText(row, now)?.text ?? 'working')
              : activityText(row.activity)
          )
        : h.span.class('text-destructive').children(stuck)
    }

    case 'finished':
      return isSnoozed(row, now) && row.snoozedUntil !== undefined
        ? h.span.children(`snoozed · ${wakeText(row.snoozedUntil, now)}`)
        : h.span.class(cn(row.outcome === 'failed' && 'text-destructive')).children(endText(row))
    case 'handled':
      return row.gone
        ? h.span.class('text-muted-foreground').children('folder deleted')
        : h.span.children('done')
  }
}

/**
 * A Projects row (the Next app's `ProjectRow`): marker, title (one line) and age, then where it
 * runs (its worktree, the directory in Other) and its state label. Handled rows offer Reopen. The
 * open session is marked (tint and a green left edge, as in Agents).
 */
const SessionRow = (h: H, context: RowContext, item: BoardRow, place: string | undefined) => {
  const { row } = item

  return h.li
    .key(row.id)
    .attrs({
      'data-session': row.id,
      'data-state': row.state,
      'data-selected': String(row.id === context.selected)
    })
    .class(
      'border-hairline hover:bg-accent/60 data-[selected=true]:border-l-attention data-[selected=true]:bg-accent/60 relative grid grid-cols-[0.875rem_minmax(0,1fr)_auto] items-center gap-x-2.5 gap-y-[3px] border-b border-l-2 border-l-transparent py-2 pr-2.5 pl-2'
    )
    .children(
      StateMarker(h, {
        state: row.state,
        failed: row.outcome === 'failed',
        waiting: isWaiting(row),
        className: 'justify-self-start'
      }),
      RowLink(
        h,
        context,
        row,
        cn(
          'truncate text-[13.5px] leading-[1.3] font-medium',
          row.state === 'handled' && 'text-muted-foreground'
        )
      ),
      h.span
        .class('text-muted-foreground text-right text-[11.5px] leading-none whitespace-nowrap')
        .children(Age(h, row, context.now)),
      h.span
        .class('text-muted-foreground col-start-2 truncate text-[11.5px] leading-[1.2]')
        .children(place === undefined ? null : `${place} · `, StateLabel(h, row, context.now)),
      isReopenable(row) &&
        h.span.class('col-start-3 row-start-2 justify-self-end').children(ReopenButton(h, row.id))
    )
}

/** Now: the sessions going on, as compact rows; a click opens the chat (beside, or full screen). */
const NowSection = (h: H, context: RowContext, project: ProjectSummary) => {
  const rows = nowRows(project, context.now)

  return h.section
    .key('now')
    .attr('aria-labelledby', 'project-now')
    .children(
      SectionHeading(h, 'project-now', 'Now', rows.length),
      rows.length === 0
        ? h.p.class('text-muted-foreground py-1 text-xs').children('Nothing going on')
        : h.ul
            .attr('aria-label', 'Now')
            .class('-mx-2.5')
            .children(rows.map(item => SessionRow(h, context, item, placeOf(project, item))))
    )
}

const stageNames: Readonly<Record<WorktreeStage, string>> = {
  progress: 'In progress',
  review: 'In review',
  idle: 'Idle',
  merged: 'Merged'
}

const emptyStage: Readonly<Record<WorktreeStage, string>> = {
  progress: 'Nothing in progress.',
  review: 'No open PRs.',
  idle: 'No idle worktrees.',
  merged: 'Nothing merged or closed.'
}

/** A line's sessions: `1 needs you` (green), `1 working`, `1 snoozed`; else `3 done`. */
const SessionsText = (h: H, line: WorktreeLine) => {
  const parts = [
    line.needYou > 0 &&
      h.span
        .class('text-attention')
        .children(`${line.needYou} ${line.needYou === 1 ? 'needs you' : 'need you'}`),
    line.working > 0 && h.span.children(`${line.working} working`),
    line.snoozed > 0 && h.span.children(`${line.snoozed} snoozed`)
  ].filter(part => part !== false)

  if (parts.length === 0) return line.done === 0 ? null : h.span.children(`${line.done} done`)

  return parts.map((part, index) =>
    h.span.key(String(index)).children(index === 0 ? null : ' · ', part)
  )
}

/**
 * Pi/Herdr worktrees (no dotfiles marker, on a branch) get a muted `pi`, detached checkouts a
 * muted `detached`; Vltra/OpenCode (dotfiles) ones nothing.
 */
const OwnerBadge = (h: H, line: WorktreeLine) => {
  const { worktree } = line

  if (worktree === undefined || worktree.owner === 'dotfiles') return null

  return worktree.branch === undefined
    ? h.span
        .attr('title', 'Detached checkout, not managed by Vltra')
        .class('text-muted-foreground')
        .children('detached')
    : h.span
        .attr('title', 'Pi/Herdr worktree (no dotfiles marker)')
        .class('text-muted-foreground')
        .children('pi')
}

/**
 * Retire for a worktree on a branch: disabled with why while sessions there work or wait on me
 * (`busy`), else it asks first (`ProjectDialogs.ts`).
 */
const RetireButton = (h: H, line: WorktreeLine, rows: ReadonlyArray<VltraRow>) => {
  const busy = busySessions(rows, line.directory).length
  const retire = buttonClass({ variant: 'outline', size: 'sm' })

  if (busy > 0) {
    const reasonID = `retire-busy-${line.directory}`

    return h.span.class('flex items-center gap-1.5').children(
      h.span
        .attrs({ id: reasonID, title: busyReason(busy) })
        .class('text-muted-foreground')
        .children(
          h.span.attr('aria-hidden', 'true').children('busy'),
          h.span.class('sr-only').children(busyReason(busy))
        ),
      h.button
        .attrs({ type: 'button', 'aria-describedby': reasonID })
        .disabled(true)
        .class(retire)
        .children('Retire')
    )
  }

  return h.button
    .attrs({ type: 'button', 'aria-haspopup': 'dialog' })
    .class(retire)
    .on('click', ShellMessage.ClickedRetireWorktree({ directory: line.directory }))
    .children('Retire')
}

const canRetire = (line: WorktreeLine, project: ProjectSummary) =>
  line.retirable && line.worktree !== undefined && project.projectID !== undefined

/** A desktop worktree row: branch (and owner), sessions, PR, age, Retire, in shared columns. */
const WorktreeRow = (
  h: H,
  line: WorktreeLine,
  project: ProjectSummary,
  rows: ReadonlyArray<VltraRow>,
  now: number
) =>
  h.li
    .key(line.directory)
    .attr('data-worktree', line.directory)
    .class(
      'border-hairline col-span-full grid min-h-[2.375rem] grid-cols-subgrid items-center border-b py-1.5 text-xs leading-[1.2]'
    )
    .children(
      h.span
        .class('flex min-w-0 items-baseline gap-2')
        .children(
          h.span
            .attr('title', line.directory)
            .class('truncate text-[13px] font-medium')
            .children(line.name),
          OwnerBadge(h, line)
        ),
      h.span.class('text-muted-foreground whitespace-nowrap').children(SessionsText(h, line)),
      h.span
        .class('whitespace-nowrap')
        .children(
          line.worktree !== undefined &&
            PrBadge(h, { pr: line.worktree.pr, link: true, plain: true })
        ),
      h.span
        .class('text-muted-foreground text-right whitespace-nowrap')
        .children(line.activeAt === undefined ? null : relativeTime(line.activeAt, now)),
      h.span
        .class('flex justify-end')
        .children(canRetire(line, project) && RetireButton(h, line, rows))
    )

/** A phone worktree row: branch and age, then (when any) owner, sessions, PR and Retire. */
const PhoneWorktreeRow = (
  h: H,
  line: WorktreeLine,
  project: ProjectSummary,
  rows: ReadonlyArray<VltraRow>,
  now: number
) => {
  const { worktree } = line
  const retire = canRetire(line, project)
  const pr = worktree !== undefined && worktree.pr.state !== 'unknown'
  const owner = worktree !== undefined && worktree.owner !== 'dotfiles'
  const sessions = line.needYou + line.working + line.snoozed + line.done > 0

  const facts = [
    owner && OwnerBadge(h, line),
    sessions && h.span.children(SessionsText(h, line)),
    pr && worktree !== undefined && PrBadge(h, { pr: worktree.pr, link: true, plain: true })
  ].filter(part => part !== false && part !== null)

  return h.li
    .key(line.directory)
    .attr('data-worktree', line.directory)
    .class(
      'border-hairline grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 border-b py-2.5 text-xs leading-[1.2]'
    )
    .children(
      h.span
        .attr('title', line.directory)
        .class('truncate text-[13px] font-medium')
        .children(line.name),
      h.span
        .class('text-muted-foreground text-right text-[11.5px]')
        .children(line.activeAt === undefined ? null : relativeTime(line.activeAt, now)),
      (pr || owner || sessions || retire) && [
        h.span
          .key('facts')
          .class('text-muted-foreground min-w-0')
          .children(
            facts.map((part, index) =>
              h.span.key(String(index)).children(index === 0 ? null : ' · ', part)
            )
          ),
        h.span
          .key('retire')
          .class('flex justify-end')
          .children(retire && RetireButton(h, line, rows))
      ]
    )
}

/**
 * `Retire all N…` under a stage's rows (idle, in review: what Clean up leaves alone) when it holds
 * two or more worktrees Vltra can retire.
 */
const RetireAllButton = (h: H, project: ProjectSummary, stage: WorktreeStage, phone: boolean) => {
  const worktrees = stageLines(project, stage).filter(line => line.retirable)

  if ((stage !== 'idle' && stage !== 'review') || worktrees.length < 2) return null

  const button = h.button
    .attrs({ type: 'button', 'aria-haspopup': 'dialog' })
    .class(
      cn(
        outlineButton,
        phone ? 'mt-2 h-11 w-full text-[13px]' : 'mt-2 ml-auto h-[30px] px-3 text-xs'
      )
    )
    .on('click', ShellMessage.ClickedRetireAll({ stage }))
    .children(`Retire all ${worktrees.length}…`)

  return phone ? button : h.div.class('flex').children(button)
}

/** Worktrees: four chips with counts (the stage showing remembered per project), its rows. */
const WorktreesSection = (
  h: H,
  project: ProjectSummary,
  stage: WorktreeStage,
  rows: ReadonlyArray<VltraRow>,
  phone: boolean,
  now: number
) => {
  const lines = stageLines(project, stage)

  return h.section
    .key('worktrees')
    .attr('aria-labelledby', 'project-worktrees')
    .children(
      SectionHeading(h, 'project-worktrees', 'Worktrees', project.worktrees.length),
      h.div
        .attrs({ role: 'group', 'aria-label': 'Worktree filter' })
        .class(
          cn(
            'mb-1.5 flex gap-1.5',
            phone ? '-mx-4 overflow-x-auto px-4 [scrollbar-width:none]' : 'flex-wrap'
          )
        )
        .children(
          worktreeStages.map(chip =>
            h.button
              .key(chip)
              .attrs({ type: 'button', 'aria-pressed': chip === stage ? 'true' : 'false' })
              .class(
                cn(
                  'text-muted-foreground aria-pressed:border-foreground aria-pressed:text-foreground focus-visible:ring-ring/50 inline-flex shrink-0 items-center gap-1.5 rounded-md border px-2.5 text-xs leading-none outline-none focus-visible:ring-[3px]',
                  phone ? 'h-[34px]' : 'h-[30px]'
                )
              )
              .on('click', ShellMessage.ClickedProjectStage({ project: project.id, stage: chip }))
              .children(
                phone && chip === 'review' ? 'Review' : stageNames[chip],
                h.b
                  .class('text-foreground font-semibold tabular-nums')
                  .children(String(project.counts.stages[chip]))
              )
          )
        ),
      lines.length === 0
        ? h.p.class('text-muted-foreground py-2 text-xs').children(emptyStage[stage])
        : phone
          ? h.ul
              .attr('aria-label', stageNames[stage])
              .children(lines.map(line => PhoneWorktreeRow(h, line, project, rows, now)))
          : h.ul
              .attr('aria-label', stageNames[stage])
              .class('grid grid-cols-[minmax(0,1fr)_auto_auto_2.75rem_auto] gap-x-3.5')
              .children(lines.map(line => WorktreeRow(h, line, project, rows, now))),
      RetireAllButton(h, project, stage, phone)
    )
}

/**
 * The Clean up box, only while the project has merged or closed worktrees or old branches: how
 * many (`cleanupHeadline`), and how many worktrees stay and why (`keptText`), when any; then
 * `Retire N…` / `Clean up N…` (desktop, a dialog) or a full-width `Clean up…` (phone, a sheet),
 * only when there is anything to do.
 */
const CleanupBox = (h: H, project: ProjectSummary, phone: boolean) => {
  const { stages, toRetire, oldBranches: branches } = project.counts
  const total = toRetire + branches

  if (stages.merged === 0 && branches === 0) return null

  const summary = [
    h.b
      .key('headline')
      .class('text-foreground font-semibold')
      .children(cleanupHeadline(project.counts)),
    keptText(project.counts)
  ]

  if (phone) {
    return h.section
      .key('cleanup')
      .attr('aria-label', 'Clean up')
      .class('text-muted-foreground mx-4 mt-3.5 rounded-md border p-3 text-[12.5px] leading-[1.45]')
      .children(
        h.p.children(summary),
        total > 0 &&
          h.button
            .attrs({ type: 'button', 'aria-haspopup': 'dialog' })
            .class(cn(outlineButton, 'text-foreground mt-2.5 h-11 w-full text-[13px]'))
            .on('click', ShellMessage.ClickedCleanUp())
            .children('Clean up…')
      )
  }

  return h.section
    .key('cleanup')
    .attr('aria-label', 'Clean up')
    .class(
      'mt-4 flex items-center gap-3.5 rounded-md border px-3.5 py-3 text-[12.5px] leading-[1.45]'
    )
    .children(
      h.p.class('text-muted-foreground flex-1').children(summary),
      total > 0 &&
        h.button
          .attrs({ type: 'button', 'aria-haspopup': 'dialog' })
          .class(cn(outlineButton, 'h-[34px] shrink-0 px-3 text-[12.5px]'))
          .on('click', ShellMessage.ClickedCleanUp())
          .children(`${branches === 0 ? 'Retire' : 'Clean up'} ${total}…`)
    )
}

/**
 * The only-local box, only while the project has such branches: `14 branches only on this
 * machine.`, then `Delete 14…` (desktop, a dialog) or a full-width `Delete…` (phone, a sheet).
 */
const LocalBranchesBox = (h: H, project: ProjectSummary, phone: boolean) => {
  const count = project.counts.localBranches

  if (count === 0 || project.directory === undefined) return null

  const summary = h.b
    .class('text-foreground font-semibold')
    .children(`${plural(count, 'branch', 'branches')} only on this machine.`)

  if (phone) {
    return h.section
      .key('local')
      .attr('aria-label', 'Only on this machine')
      .class('text-muted-foreground mx-4 mt-3.5 rounded-md border p-3 text-[12.5px] leading-[1.45]')
      .children(
        h.p.children(summary),
        h.button
          .attrs({ type: 'button', 'aria-haspopup': 'dialog' })
          .class(cn(outlineButton, 'text-foreground mt-2.5 h-11 w-full text-[13px]'))
          .on('click', ShellMessage.ClickedDeleteLocalBranches())
          .children('Delete…')
      )
  }

  return h.section
    .key('local')
    .attr('aria-label', 'Only on this machine')
    .class(
      'mt-3 flex items-center gap-3.5 rounded-md border px-3.5 py-3 text-[12.5px] leading-[1.45]'
    )
    .children(
      h.p.class('text-muted-foreground flex-1').children(summary),
      h.button
        .attrs({ type: 'button', 'aria-haspopup': 'dialog' })
        .class(cn(outlineButton, 'h-[34px] shrink-0 px-3 text-[12.5px]'))
        .on('click', ShellMessage.ClickedDeleteLocalBranches())
        .children(`Delete ${count}…`)
    )
}

/**
 * Done: `63 done · last 1h`, open at first (`hide` folds it): a search over the titles and the
 * sessions newest first, `donePage` at a time, each with Reopen.
 */
const DoneSection = (
  h: H,
  context: RowContext,
  model: ShellModel,
  project: ProjectSummary,
  phone: boolean
) => {
  const all = doneRows(project)
  const newest = all[0]

  if (newest === undefined) return null

  const done = doneOf(model.projectDone, project.id)
  const found = all.filter(item => matchesTitle(done.query, sessionTitle(item.row)))
  const shown = found.slice(0, done.limit)

  return h.section
    .key('done')
    .attr('aria-label', 'Done')
    .class(cn('border-hairline mt-3.5 border-t', phone && 'mx-4'))
    .children(
      h.button
        .attrs({ type: 'button', 'aria-expanded': done.open ? 'true' : 'false' })
        .class(
          'text-muted-foreground hover:text-foreground focus-visible:ring-ring/50 flex w-full justify-between py-3 text-left text-xs leading-none outline-none focus-visible:ring-[3px] focus-visible:ring-inset'
        )
        .on('click', ShellMessage.ClickedProjectDone())
        .children(
          h.span.children(
            `${all.length} done · last ${relativeTime(newest.row.activeAt, context.now)}`
          ),
          h.span.children(done.open ? 'hide' : 'show ›')
        ),
      done.open && [
        h.label
          .key('find')
          .class(
            'focus-within:border-foreground mb-1.5 flex h-8 items-center gap-2 rounded-md border px-2.5'
          )
          .children(
            Icon(h, 'search', 'text-muted-foreground size-3.5'),
            h.input
              .attrs({
                placeholder: 'Find a done session',
                'aria-label': 'Find a done session',
                spellcheck: 'false',
                autocapitalize: 'off',
                autocorrect: 'off'
              })
              .value(done.query)
              .class(
                'placeholder:text-muted-foreground min-w-0 flex-1 bg-transparent text-xs outline-none'
              )
              .on('input', ({ value }) => ShellMessage.TypedProjectDoneQuery({ text: value }))
          ),
        found.length === 0
          ? h.p.key('none').class('text-muted-foreground py-2 text-xs').children('No matches.')
          : h.ul
              .key('rows')
              .attr('aria-label', `${project.name} done`)
              .class('-mx-2.5')
              .children(shown.map(item => SessionRow(h, context, item, placeOf(project, item)))),
        found.length > shown.length &&
          h.button
            .key('more')
            .attr('type', 'button')
            .class(
              'text-muted-foreground hover:text-foreground w-full py-3 text-left text-xs outline-none'
            )
            .on('click', ShellMessage.ClickedMoreProjectDone())
            .children(`${found.length - shown.length} more`)
      ]
    )
}

/**
 * A project's page: the desktop's header and sections beside the list, or the phone's screen with
 * back to the list.
 */
export const ProjectPage = ShellDef.fragment(
  (h, model: ShellModel, state: ShellState, project: ProjectSummary, now: number) => {
    const phone = model.phone
    const rows = state.view === undefined ? [] : Array.from(state.view.rows.values())

    const context: RowContext = {
      route: model.route,
      now,
      selected: state.selected,
      launcherList: state.launcherList,
      doneKey: '',
      snoozeKey: ''
    }

    const sections = [
      NowSection(h, context, project),
      project.worktrees.length > 0 &&
        WorktreesSection(h, project, stageOf(model.projectStages, project), rows, phone, now)
    ]

    return h.article
      .key(project.id)
      .attr('aria-label', project.name)
      .class(phone ? 'flex flex-col pb-6' : 'px-6 pt-[18px] pb-6')
      .children(
        phone ? PhoneHeader(h, model, project) : DesktopHeader(h, model, project),
        phone ? h.div.key('inset').class('px-4').children(sections) : sections,
        CleanupBox(h, project, phone),
        LocalBranchesBox(h, project, phone),
        DoneSection(h, context, model, project, phone)
      )
  }
)
