'use client'

import { useEffect, useRef } from 'react'
import type { MouseEvent } from 'react'
import { isPlainClick } from '@/app/session-row'
import { useVltra } from '@/app/vltra-context'
import { relativeTime } from '@/app/vltra-format'
import { projectMeta } from '@/lib/data/vltra/projects-view'
import type { ProjectList, ProjectSummary } from '@/lib/data/vltra/projects-view'
import { cn } from '@/lib/utils'

// The Projects list (DESIGN.md "Clients" → Web): a row per project, name and age over a muted line
// of what is there, the quiet ones folded into one row at the end. The desktop's column (52px rows,
// the selected one marked like Agents' open session) and the phone's screen (60px rows, a tap opens
// the project's page) share it.

/** `2 need you` (green) `· 2 working · 2 PRs`, or what there is. */
function Meta({ project }: { readonly project: ProjectSummary }) {
  return projectMeta(project).map((part, index) => (
    <span key={part.text}>
      {index === 0 ? null : ' · '}
      <span className={part.green ? 'text-attention' : undefined}>{part.text}</span>
    </span>
  ))
}

/**
 * A project's row: a link to its page (`?project=`), so a modified click opens a tab; a plain click
 * selects it in place (`onPick`).
 */
function ProjectListRow({
  project,
  selected,
  phone,
  onPick
}: {
  readonly project: ProjectSummary
  readonly selected: boolean
  readonly phone: boolean
  readonly onPick: (id: string) => void
}) {
  const { now, nav } = useVltra()
  const ref = useRef<HTMLAnchorElement>(null)

  useEffect(() => {
    if (selected) ref.current?.scrollIntoView?.({ block: 'nearest' })
  }, [selected])

  return (
    <li>
      <a
        ref={ref}
        href={nav.href('projects', project.id)}
        aria-current={selected ? 'true' : undefined}
        data-project={project.id}
        data-selected={selected}
        onClick={(event: MouseEvent) => {
          if (!isPlainClick(event)) return

          event.preventDefault()
          onPick(project.id)
        }}
        className={cn(
          'border-hairline hover:bg-accent/40 data-[selected=true]:bg-card data-[selected=true]:border-l-attention focus-visible:ring-ring/50 grid grid-cols-[minmax(0,1fr)_auto] items-center border-b border-l-2 border-l-transparent outline-none focus-visible:ring-[3px] focus-visible:ring-inset',
          phone
            ? 'active:bg-accent/60 min-h-15 gap-x-3 gap-y-[5px] py-[11px] pr-4 pl-3.5'
            : 'gap-x-2.5 gap-y-1 py-[9px] pr-3.5 pl-3'
        )}
      >
        <span
          className={cn(
            'truncate font-semibold',
            phone ? 'text-[15px]' : 'text-[13.5px]',
            'leading-[1.2]'
          )}
        >
          {project.name}
        </span>
        <span
          className={cn(
            'text-muted-foreground text-right',
            phone ? 'text-xs' : 'text-[11.5px]',
            'leading-[1.2]'
          )}
        >
          {project.latest === undefined ? null : relativeTime(project.latest, now)}
        </span>
        <span
          className={cn(
            'text-muted-foreground col-span-2 truncate',
            phone ? 'text-xs' : 'text-[11.5px]',
            'leading-[1.2]'
          )}
        >
          <Meta project={project} />
        </span>
      </a>
    </li>
  )
}

/**
 * The list's rows: the active projects, the quiet fold (`N quiet for 30 days · show ›`, opening in
 * place), or, with `matches`, the search's matches flat.
 */
export function ProjectListRows({
  list,
  matches,
  selected,
  quietOpen,
  phone,
  onPick,
  onQuiet
}: {
  readonly list: ProjectList
  /** A search's matches, instead of the list. */
  readonly matches: ReadonlyArray<ProjectSummary> | undefined
  readonly selected: string | undefined
  readonly quietOpen: boolean
  readonly phone: boolean
  readonly onPick: (id: string) => void
  readonly onQuiet: () => void
}) {
  const row = (project: ProjectSummary) => (
    <ProjectListRow
      key={project.id}
      project={project}
      selected={project.id === selected}
      phone={phone}
      onPick={onPick}
    />
  )

  if (matches !== undefined) {
    return matches.length === 0 ? (
      <p className="text-muted-foreground px-4 py-6 text-center text-xs">No matching projects.</p>
    ) : (
      <ul aria-label="Matching projects">{matches.map(row)}</ul>
    )
  }

  return (
    <>
      <ul aria-label="Projects">{list.active.map(row)}</ul>
      {list.quiet.length === 0 ? null : (
        <>
          <button
            type="button"
            aria-expanded={quietOpen}
            onClick={onQuiet}
            className={cn(
              'text-muted-foreground hover:text-foreground focus-visible:ring-ring/50 flex w-full justify-between text-left text-xs leading-none outline-none focus-visible:ring-[3px] focus-visible:ring-inset',
              phone ? 'p-4' : 'px-3.5 py-3'
            )}
          >
            <span>{list.quiet.length} quiet for 30 days</span>
            <span>{quietOpen ? 'hide' : 'show ›'}</span>
          </button>
          {quietOpen ? (
            <ul aria-label="Quiet projects" className="border-hairline border-t">
              {list.quiet.map(row)}
            </ul>
          ) : null}
        </>
      )}
    </>
  )
}
