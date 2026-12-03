'use client'

import { ChevronLeftIcon, EllipsisIcon, PlusIcon, SearchIcon } from 'lucide-react'
import { useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { DeleteProjectDialog, deleteBlocker } from '@/app/delete-project'
import { useNewSession } from '@/app/launcher-actions'
import { useLauncher } from '@/app/launcher-context'
import { LocalBranchesBox } from '@/app/local-branches'
import { CleanupBox, RetireAll } from '@/app/project-cleanup'
import { RetireWorktree } from '@/app/retire-worktree'
import { ProjectRow } from '@/app/session-row'
import { labelClass } from '@/app/meter-cells'
import { useVltra } from '@/app/vltra-context'
import { relativeTime, sessionTitle } from '@/app/vltra-format'
import { OwnerBadge, PrBadge } from '@/app/worktree-badges'
import { Menu, MenuContent, MenuItem, MenuTrigger } from '@/components/ui/menu'
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetHeader,
  SheetTitle,
  sheetRow
} from '@/components/ui/sheet'
import {
  doneRows,
  homePath,
  matchesTitle,
  nowRows,
  placeOf,
  stageLines,
  worktreeStages
} from '@/lib/data/vltra/projects-view'
import type { ProjectSummary, WorktreeLine, WorktreeStage } from '@/lib/data/vltra/projects-view'
import { cn } from '@/lib/utils'

// A project's page (DESIGN.md "Clients" → Web, Projects): what is going on (Now), its worktrees by
// stage behind four chips, Clean up, and its done sessions. The desktop shows it beside the list,
// the phone as a screen of its own (`phone`), with its own header and action buttons.

/** Done sessions shown at a time (`N more` adds as many). */
export const donePage = 20

const button =
  'focus-visible:ring-ring/50 flex shrink-0 items-center justify-center gap-2 rounded-md border outline-none focus-visible:ring-[3px] disabled:opacity-50'

const filled = 'bg-attention border-attention text-background font-semibold'

const outlined = 'hover:bg-accent active:bg-accent/60 text-foreground font-medium'

/** A section's label row: the uppercase label, a hairline, the count. */
function SectionHeading({
  id,
  name,
  count
}: {
  readonly id: string
  readonly name: string
  readonly count: number | undefined
}) {
  return (
    <h3 id={id} className="mt-[18px] mb-2 flex items-center gap-2.5">
      <span className={cn(labelClass, 'shrink-0')}>{name}</span>
      <span aria-hidden="true" className="bg-hairline h-px flex-1" />
      {count === undefined ? null : (
        <span className="text-muted-foreground text-[11.5px] leading-none tabular-nums">
          {count}
        </span>
      )}
    </h3>
  )
}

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
      : `${project.worktrees.length} ${project.worktrees.length === 1 ? 'worktree' : 'worktrees'}`,
    project.counts.done === 0 ? undefined : `${project.counts.done} done`
  ]
    .filter(part => part !== undefined)
    .join(' · ')

/**
 * `+ New session` (filled green: a new session in the primary checkout, opened in Agents, as the
 * launcher's) and `New worktree…` (the launcher's form, the repository chosen); none for a
 * project that is not a checkout on the host, the second none for a plain folder.
 */
function StartButtons({
  project,
  phone
}: {
  readonly project: ProjectSummary
  readonly phone: boolean
}) {
  const launcher = useLauncher()
  const { starting, start } = useNewSession(() => undefined)
  const { entry } = project

  if (entry === undefined) return null

  const size = phone ? 'h-12 min-w-0 px-3 text-sm' : 'h-[34px] px-3 text-[12.5px]'

  return (
    <>
      <button
        type="button"
        disabled={starting !== undefined}
        onClick={() => start({ kind: 'repo', key: entry.directory, entry })}
        className={cn(button, filled, size)}
      >
        <PlusIcon aria-hidden="true" className="size-3.5" strokeWidth={2} />
        {starting === undefined ? 'New session' : 'Starting…'}
      </button>
      {entry.kind === 'repo' ? (
        <button
          type="button"
          onClick={() => launcher.open({ step: 'new', repo: entry.directory })}
          className={cn(button, outlined, size)}
        >
          New worktree…
        </button>
      ) : null}
    </>
  )
}

/** The `⋯` menu's two actions; Delete through its confirmation. */
function useProjectActions(project: ProjectSummary) {
  const { nav } = useVltra()
  const [deleting, setDeleting] = useState(false)

  return {
    agents: project.filed ? () => nav.show('agents', project.id) : undefined,
    blocker: deleteBlocker(project),
    remove: () => setDeleting(true),
    dialog: <DeleteProjectDialog project={project} open={deleting} onOpenChange={setDeleting} />
  }
}

/** The desktop `⋯`: Open in Agents (filtered), Delete project. */
function ProjectMenu({ project }: { readonly project: ProjectSummary }) {
  const actions = useProjectActions(project)

  return (
    <>
      <Menu>
        <MenuTrigger
          aria-label={`More for ${project.name}`}
          className={cn(button, outlined, 'size-[34px] text-muted-foreground')}
        >
          <EllipsisIcon aria-hidden="true" className="size-4" strokeWidth={1.8} />
        </MenuTrigger>
        <MenuContent>
          <MenuItem disabled={actions.agents === undefined} onClick={actions.agents}>
            Open in Agents
          </MenuItem>
          <MenuItem
            disabled={actions.blocker !== undefined}
            onClick={actions.remove}
            className="flex-col items-start justify-center gap-0.5 py-1.5"
          >
            Delete project…
            {actions.blocker === undefined ? null : (
              <span className="text-muted-foreground text-[11px]">{actions.blocker}</span>
            )}
          </MenuItem>
        </MenuContent>
      </Menu>
      {actions.dialog}
    </>
  )
}

/** The phone's `⋯`: a sheet with Open in Agents, Delete project, Cancel. */
function ProjectSheet({ project }: { readonly project: ProjectSummary }) {
  const actions = useProjectActions(project)
  const [open, setOpen] = useState(false)

  const run = (action: () => void) => () => {
    setOpen(false)
    action()
  }

  return (
    <>
      <button
        type="button"
        aria-label={`More for ${project.name}`}
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
        className="text-muted-foreground focus-visible:ring-ring/50 active:bg-accent/60 flex size-10 shrink-0 items-center justify-center rounded-md border outline-none focus-visible:ring-[3px]"
      >
        <EllipsisIcon aria-hidden="true" className="size-4.5" strokeWidth={1.6} />
      </button>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent>
          <SheetHeader>
            <SheetTitle>{project.name}</SheetTitle>
          </SheetHeader>
          <nav aria-label="Project actions" className="flex flex-col">
            <button
              type="button"
              disabled={actions.agents === undefined}
              onClick={actions.agents === undefined ? undefined : run(actions.agents)}
              className={cn(sheetRow, 'disabled:opacity-50')}
            >
              Open in Agents
            </button>
            <button
              type="button"
              disabled={actions.blocker !== undefined}
              onClick={run(actions.remove)}
              className={cn(sheetRow, 'disabled:opacity-50')}
            >
              Delete project…
              {actions.blocker === undefined ? null : (
                <span className="text-muted-foreground text-xs">{actions.blocker}</span>
              )}
            </button>
          </nav>
          <SheetClose className={cn(sheetRow, 'text-muted-foreground justify-center border-b-0')}>
            Cancel
          </SheetClose>
        </SheetContent>
      </Sheet>
      {actions.dialog}
    </>
  )
}

/** The desktop header: name, path and counts, the start buttons and `⋯`. */
function DesktopHeader({ project }: { readonly project: ProjectSummary }) {
  return (
    <div className="mb-4 flex items-start gap-2.5">
      <div className="min-w-0 flex-1">
        <h2 className="truncate text-xl leading-[1.2] font-semibold">{project.name}</h2>
        <p className="text-muted-foreground mt-1.5 truncate text-xs leading-[1.3]">
          {headerLine(project)}
        </p>
      </div>
      <StartButtons project={project} phone={false} />
      <ProjectMenu project={project} />
    </div>
  )
}

/**
 * The phone's 52px header (back to the list, the name with its worktree count, `⋯`), then the
 * start buttons side by side, 48px.
 */
function PhoneHeader({
  project,
  onBack
}: {
  readonly project: ProjectSummary
  readonly onBack: () => void
}) {
  const count = project.worktrees.length

  return (
    <>
      <div className="flex h-13 shrink-0 items-center gap-1.5 pr-2 pl-2">
        <button
          type="button"
          aria-label="Back to projects"
          onClick={onBack}
          className="focus-visible:ring-ring/50 active:bg-accent/60 flex size-10 shrink-0 items-center justify-center rounded-md outline-none focus-visible:ring-[3px]"
        >
          <ChevronLeftIcon aria-hidden="true" className="size-4.5" strokeWidth={1.6} />
        </button>
        <h2 className="flex min-w-0 flex-1 items-baseline gap-2 leading-none">
          <span className="truncate text-base font-semibold">{project.name}</span>
          {count === 0 ? null : (
            <small className="text-muted-foreground shrink-0 text-xs font-normal">
              {count} {count === 1 ? 'worktree' : 'worktrees'}
            </small>
          )}
        </h2>
        <ProjectSheet project={project} />
      </div>
      {project.entry === undefined ? null : (
        <div className="grid grid-cols-2 gap-2 px-4 pb-1.5">
          <StartButtons project={project} phone />
        </div>
      )}
    </>
  )
}

/** Now: the sessions going on, as compact rows; a click opens the chat (beside, or full screen). */
function NowSection({ project }: { readonly project: ProjectSummary }) {
  const { now } = useVltra()
  const rows = nowRows(project, now)

  return (
    <section aria-labelledby="project-now">
      <SectionHeading id="project-now" name="Now" count={rows.length} />
      {rows.length === 0 ? (
        <p className="text-muted-foreground py-1 text-xs">Nothing going on</p>
      ) : (
        <ul aria-label="Now" className="-mx-2.5">
          {rows.map(item => (
            <ProjectRow key={item.row.id} item={item} now={now} place={placeOf(project, item)} />
          ))}
        </ul>
      )}
    </section>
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
function SessionsText({ line }: { readonly line: WorktreeLine }) {
  const parts = [
    ...(line.needYou === 0
      ? []
      : [
          <span key="you" className="text-attention">
            {line.needYou} {line.needYou === 1 ? 'needs you' : 'need you'}
          </span>
        ]),
    ...(line.working === 0 ? [] : [<span key="working">{line.working} working</span>]),
    ...(line.snoozed === 0 ? [] : [<span key="snoozed">{line.snoozed} snoozed</span>])
  ]

  if (parts.length === 0) return line.done === 0 ? null : <span>{line.done} done</span>

  return parts.map((part, index) => (
    <span key={part.key}>
      {index === 0 ? null : ' · '}
      {part}
    </span>
  ))
}

/** A desktop worktree row: branch (and owner), sessions, PR, age, Retire, in shared columns. */
function WorktreeRow({
  line,
  project
}: {
  readonly line: WorktreeLine
  readonly project: ProjectSummary
}) {
  const { now } = useVltra()
  const { worktree } = line

  return (
    <li
      data-worktree={line.directory}
      className="border-hairline col-span-full grid min-h-[2.375rem] grid-cols-subgrid items-center border-b py-1.5 text-xs leading-[1.2]"
    >
      <span className="flex min-w-0 items-baseline gap-2">
        <span title={line.directory} className="truncate text-[13px] font-medium">
          {line.name}
        </span>
        {worktree === undefined ? null : (
          <OwnerBadge owner={worktree.owner} branch={worktree.branch} />
        )}
      </span>
      <span className="text-muted-foreground whitespace-nowrap">
        <SessionsText line={line} />
      </span>
      <span className="whitespace-nowrap">
        {worktree === undefined ? null : <PrBadge pr={worktree.pr} link plain />}
      </span>
      <span className="text-muted-foreground text-right whitespace-nowrap">
        {line.activeAt === undefined ? null : relativeTime(line.activeAt, now)}
      </span>
      <span className="flex justify-end">
        {line.retirable && worktree !== undefined && project.projectID !== undefined ? (
          <RetireWorktree projectID={project.projectID} worktree={worktree} />
        ) : null}
      </span>
    </li>
  )
}

/** A phone worktree row: branch and age, then (when any) owner, sessions, PR and Retire. */
function PhoneWorktreeRow({
  line,
  project
}: {
  readonly line: WorktreeLine
  readonly project: ProjectSummary
}) {
  const { now } = useVltra()
  const { worktree } = line
  const retire = line.retirable && worktree !== undefined && project.projectID !== undefined
  const pr = worktree !== undefined && worktree.pr.state !== 'unknown'
  const owner = worktree !== undefined && worktree.owner !== 'dotfiles'
  const sessions = line.needYou + line.working + line.snoozed + line.done > 0

  const facts = [
    ...(owner && worktree !== undefined
      ? [<OwnerBadge key="owner" owner={worktree.owner} branch={worktree.branch} />]
      : []),
    ...(sessions ? [<SessionsText key="sessions" line={line} />] : []),
    ...(pr && worktree !== undefined ? [<PrBadge key="pr" pr={worktree.pr} link plain />] : [])
  ]

  return (
    <li
      data-worktree={line.directory}
      className="border-hairline grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 border-b py-2.5 text-xs leading-[1.2]"
    >
      <span title={line.directory} className="truncate text-[13px] font-medium">
        {line.name}
      </span>
      <span className="text-muted-foreground text-right text-[11.5px]">
        {line.activeAt === undefined ? null : relativeTime(line.activeAt, now)}
      </span>
      {pr || owner || sessions || retire ? (
        <>
          <span className="text-muted-foreground min-w-0">
            {facts.map((part, index) => (
              <span key={part.key}>
                {index === 0 ? null : ' · '}
                {part}
              </span>
            ))}
          </span>
          <span className="flex justify-end">
            {retire && project.projectID !== undefined && worktree !== undefined ? (
              <RetireWorktree projectID={project.projectID} worktree={worktree} />
            ) : null}
          </span>
        </>
      ) : null}
    </li>
  )
}

/** Worktrees: four chips with counts (the stage showing remembered per project), its rows. */
function WorktreesSection({
  project,
  stage,
  onStage,
  phone
}: {
  readonly project: ProjectSummary
  readonly stage: WorktreeStage
  readonly onStage: (stage: WorktreeStage) => void
  readonly phone: boolean
}) {
  const lines = stageLines(project, stage)

  return (
    <section aria-labelledby="project-worktrees">
      <SectionHeading id="project-worktrees" name="Worktrees" count={project.worktrees.length} />
      <div
        role="group"
        aria-label="Worktree filter"
        className={cn(
          'mb-1.5 flex gap-1.5',
          phone ? '-mx-4 overflow-x-auto px-4 [scrollbar-width:none]' : 'flex-wrap'
        )}
      >
        {worktreeStages.map(chip => (
          <button
            key={chip}
            type="button"
            aria-pressed={chip === stage}
            onClick={() => onStage(chip)}
            className={cn(
              'text-muted-foreground aria-pressed:border-foreground aria-pressed:text-foreground focus-visible:ring-ring/50 inline-flex shrink-0 items-center gap-1.5 rounded-md border px-2.5 text-xs leading-none outline-none focus-visible:ring-[3px]',
              phone ? 'h-[34px]' : 'h-[30px]'
            )}
          >
            {phone && chip === 'review' ? 'Review' : stageNames[chip]}
            <b className="text-foreground font-semibold tabular-nums">
              {project.counts.stages[chip]}
            </b>
          </button>
        ))}
      </div>
      {lines.length === 0 ? (
        <p className="text-muted-foreground py-2 text-xs">{emptyStage[stage]}</p>
      ) : phone ? (
        <ul aria-label={stageNames[stage]}>
          {lines.map(line => (
            <PhoneWorktreeRow key={line.directory} line={line} project={project} />
          ))}
        </ul>
      ) : (
        <ul
          aria-label={stageNames[stage]}
          className="grid grid-cols-[minmax(0,1fr)_auto_auto_2.75rem_auto] gap-x-3.5"
        >
          {lines.map(line => (
            <WorktreeRow key={line.directory} line={line} project={project} />
          ))}
        </ul>
      )}
      <RetireAll project={project} stage={stage} phone={phone} />
    </section>
  )
}

/**
 * Done: `63 done · last 1h`, open at first (`hide` folds it): a search over the titles and the
 * sessions newest first, `donePage` at a time, each with Reopen.
 */
function DoneSection({
  project,
  phone
}: {
  readonly project: ProjectSummary
  readonly phone: boolean
}) {
  const { now } = useVltra()
  // Open from the start: the done sessions are what this page is often opened for.
  const [open, setOpen] = useState(true)
  const [query, setQuery] = useState('')
  const [limit, setLimit] = useState(donePage)
  const all = useMemo(() => doneRows(project), [project])

  const found = useMemo(
    () => all.filter(item => matchesTitle(query, sessionTitle(item.row))),
    [all, query]
  )

  const newest = all[0]

  if (newest === undefined) return null

  const shown = found.slice(0, limit)

  return (
    <section aria-label="Done" className={cn('border-hairline mt-3.5 border-t', phone && 'mx-4')}>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="text-muted-foreground hover:text-foreground focus-visible:ring-ring/50 flex w-full justify-between py-3 text-left text-xs leading-none outline-none focus-visible:ring-[3px] focus-visible:ring-inset"
      >
        <span>
          {all.length} done · last {relativeTime(newest.row.activeAt, now)}
        </span>
        <span>{open ? 'hide' : 'show ›'}</span>
      </button>
      {open ? (
        <>
          <label className="focus-within:border-foreground mb-1.5 flex h-8 items-center gap-2 rounded-md border px-2.5">
            <SearchIcon aria-hidden="true" className="text-muted-foreground size-3.5" />
            <input
              value={query}
              onChange={event => {
                setQuery(event.target.value)
                setLimit(donePage)
              }}
              placeholder="Find a done session"
              aria-label="Find a done session"
              spellCheck={false}
              autoCapitalize="off"
              autoCorrect="off"
              className="placeholder:text-muted-foreground min-w-0 flex-1 bg-transparent text-xs outline-none"
            />
          </label>
          {found.length === 0 ? (
            <p className="text-muted-foreground py-2 text-xs">No matches.</p>
          ) : (
            <ul aria-label={`${project.name} done`} className="-mx-2.5">
              {shown.map(item => (
                <ProjectRow
                  key={item.row.id}
                  item={item}
                  now={now}
                  place={placeOf(project, item)}
                />
              ))}
            </ul>
          )}
          {found.length > shown.length ? (
            <button
              type="button"
              onClick={() => setLimit(limit + donePage)}
              className="text-muted-foreground hover:text-foreground w-full py-3 text-left text-xs outline-none"
            >
              {found.length - shown.length} more
            </button>
          ) : null}
        </>
      ) : null}
    </section>
  )
}

/** The page's sections, top to bottom. */
function Sections({
  project,
  stage,
  onStage,
  phone
}: {
  readonly project: ProjectSummary
  readonly stage: WorktreeStage
  readonly onStage: (stage: WorktreeStage) => void
  readonly phone: boolean
}) {
  const inset = (children: ReactNode) => (phone ? <div className="px-4">{children}</div> : children)

  return (
    <>
      {inset(
        <>
          <NowSection project={project} />
          {project.worktrees.length === 0 ? null : (
            <WorktreesSection project={project} stage={stage} onStage={onStage} phone={phone} />
          )}
        </>
      )}
      <CleanupBox project={project} phone={phone} />
      <LocalBranchesBox project={project} phone={phone} />
      <DoneSection project={project} phone={phone} />
    </>
  )
}

/**
 * A project's page: the desktop's header and sections beside the list (`onBack` undefined), or
 * the phone's screen with back to the list. `stage` is its worktree chip.
 */
export function ProjectPage({
  project,
  stage,
  onStage,
  onBack
}: {
  readonly project: ProjectSummary
  readonly stage: WorktreeStage
  readonly onStage: (stage: WorktreeStage) => void
  /** The phone's back to the list. */
  readonly onBack?: () => void
}) {
  if (onBack !== undefined) {
    return (
      <article aria-label={project.name} className="flex flex-col pb-6">
        <PhoneHeader project={project} onBack={onBack} />
        <Sections project={project} stage={stage} onStage={onStage} phone />
      </article>
    )
  }

  return (
    <article aria-label={project.name} className="px-6 pt-[18px] pb-6">
      <DesktopHeader project={project} />
      <Sections project={project} stage={stage} onStage={onStage} phone={false} />
    </article>
  )
}
