'use client'

import { SearchIcon, XIcon } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import { useLauncher } from '@/app/launcher-context'
import { ProjectListRows } from '@/app/project-list'
import { ProjectPage } from '@/app/project-page'
import { SessionSplit } from '@/app/session-panel'
import { useKeys } from '@/app/use-keys'
import { usePhoneLayout } from '@/app/use-phone-layout'
import { useVltra } from '@/app/vltra-context'
import { Logo } from '@/components/brand/logo'
import {
  buildProjectList,
  defaultStage,
  findProjects,
  listedProjects
} from '@/lib/data/vltra/projects-view'
import type { ProjectList, ProjectSummary, WorktreeStage } from '@/lib/data/vltra/projects-view'

// The Projects tab (DESIGN.md "Clients" → Web): a list of projects and the selected one's page,
// `?project=` naming it. Desktop: the list in a column, the page beside it (the first project
// without one), an open session's chat docked on the right. Phone: the list is a screen, a project
// opens as the next one (a history entry, so the system back returns), the tab bar stays.

/** The worktree chip each project's page showed last (this page's life only), else its default. */
function useStages() {
  const [chosen, setChosen] = useState<ReadonlyMap<string, WorktreeStage>>(() => new Map())

  return {
    stageOf: (project: ProjectSummary) => chosen.get(project.id) ?? defaultStage(project.counts),
    choose: (project: ProjectSummary, stage: WorktreeStage) =>
      setChosen(new Map(chosen).set(project.id, stage))
  }
}

const allOf = (list: ProjectList) => [...list.active, ...list.quiet]

function Empty() {
  return (
    <p className="text-muted-foreground px-4 py-10 text-center">
      No projects yet. Start a session in ocb or with New; it shows up here live.
    </p>
  )
}

/**
 * The desktop: the list (300px: `Find a project`, then the rows) and the selected project's page;
 * `j` / `k` (and `↓` / `↑`) select the next or previous project as listed, `/` finds, `Enter`
 * opens Agents filtered to it.
 */
function ProjectsDesktop({ list }: { readonly list: ProjectList }) {
  const { nav } = useVltra()
  const [query, setQuery] = useState('')
  const [quietShown, setQuietShown] = useState(false)
  const search = useRef<HTMLInputElement>(null)
  const stages = useStages()
  const all = allOf(list)
  const searching = query.trim() !== ''

  const matches = useMemo(
    () => (searching ? findProjects(list, query) : undefined),
    [list, query, searching]
  )

  // A quiet project chosen (a link, a key) opens the fold, so the list shows where it is.
  const quietOpen = quietShown || list.quiet.some(project => project.id === nav.project)
  const rows = matches ?? listedProjects(list, quietOpen)
  const selected = all.find(project => project.id === nav.project) ?? rows[0] ?? all[0]

  const step = (delta: 1 | -1) => {
    const index = rows.findIndex(project => project.id === selected?.id)
    const next = rows[index < 0 ? 0 : Math.max(0, Math.min(index + delta, rows.length - 1))]

    if (next !== undefined && next.id !== nav.project) nav.setProject(next.id)
  }

  useKeys({
    down: () => step(1),
    up: () => step(-1),
    ArrowDown: () => step(1),
    ArrowUp: () => step(-1),
    filter: () => search.current?.focus(),
    Enter: selected?.filed === true ? () => nav.show('agents', selected.id) : undefined
  })

  const onSearchKey = (event: KeyboardEvent<HTMLInputElement>) => {
    switch (event.key) {
      case 'ArrowDown':
      case 'ArrowUp':
        event.preventDefault()
        step(event.key === 'ArrowDown' ? 1 : -1)

        return
      case 'Enter':
        event.preventDefault()
        event.currentTarget.blur()

        return
      case 'Escape':
        event.preventDefault()
        setQuery('')
        event.currentTarget.blur()
    }
  }

  if (selected === undefined) return <Empty />

  return (
    <div className="flex min-h-0 flex-1">
      <aside
        aria-label="Project list"
        className="flex min-h-0 w-[300px] shrink-0 flex-col border-r"
      >
        <label className="focus-within:border-foreground mx-3 mt-3 mb-2 flex h-[38px] shrink-0 items-center gap-2 rounded-md border px-3">
          <SearchIcon
            aria-hidden="true"
            className="text-muted-foreground size-3.5"
            strokeWidth={1.8}
          />
          <input
            ref={search}
            value={query}
            onChange={event => setQuery(event.target.value)}
            onKeyDown={onSearchKey}
            placeholder="Find a project"
            aria-label="Find a project"
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            className="placeholder:text-muted-foreground min-w-0 flex-1 bg-transparent text-[13px] outline-none"
          />
        </label>
        <div className="border-hairline min-h-0 flex-1 overflow-y-auto border-t">
          <ProjectListRows
            list={list}
            matches={matches}
            selected={selected.id}
            quietOpen={quietOpen}
            phone={false}
            onPick={nav.setProject}
            onQuiet={() => setQuietShown(!quietOpen)}
          />
        </div>
      </aside>
      <div className="min-h-0 min-w-0 flex-1 overflow-y-auto">
        <ProjectPage
          key={selected.id}
          project={selected}
          stage={stages.stageOf(selected)}
          onStage={stage => stages.choose(selected, stage)}
        />
      </div>
      <SessionSplit />
    </div>
  )
}

/**
 * The phone: the list screen (the wordmark, `Find`, the rows) or, with `?project=`, that project's
 * page; back returns to the list (`closeProject`).
 */
function ProjectsPhone({ list }: { readonly list: ProjectList }) {
  const { nav } = useVltra()
  const [finding, setFinding] = useState(false)
  const [query, setQuery] = useState('')
  const [quietShown, setQuietShown] = useState(false)
  const stages = useStages()
  const searching = finding && query.trim() !== ''

  const matches = useMemo(
    () => (searching ? findProjects(list, query) : undefined),
    [list, query, searching]
  )

  const open = allOf(list).find(project => project.id === nav.project)
  const openID = open?.id

  // A project's page starts at its top, wherever the list was scrolled.
  useEffect(() => {
    if (openID !== undefined) document.scrollingElement?.scrollTo?.(0, 0)
  }, [openID])

  if (open !== undefined) {
    return (
      <>
        <ProjectPage
          key={open.id}
          project={open}
          stage={stages.stageOf(open)}
          onStage={stage => stages.choose(open, stage)}
          onBack={nav.closeProject}
        />
        <SessionSplit />
      </>
    )
  }

  return (
    <div className="flex flex-col pb-6">
      <div className="flex h-12 items-center justify-between gap-3 px-4">
        <Logo className="h-3.5" />
        {finding ? (
          <label className="focus-within:border-foreground flex h-10 min-w-0 flex-1 items-center gap-2 rounded-md border pr-1 pl-3">
            <SearchIcon
              aria-hidden="true"
              className="text-muted-foreground size-[15px] shrink-0"
              strokeWidth={1.6}
            />
            <input
              autoFocus
              value={query}
              onChange={event => setQuery(event.target.value)}
              onKeyDown={event => {
                // No shortcuts on the phone: Enter only puts the keyboard away.
                if (event.key === 'Enter') event.currentTarget.blur()
              }}
              placeholder="Find a project"
              aria-label="Find a project"
              enterKeyHint="done"
              spellCheck={false}
              autoCapitalize="off"
              autoCorrect="off"
              className="placeholder:text-muted-foreground min-w-0 flex-1 bg-transparent text-[13px] outline-none"
            />
            <button
              type="button"
              aria-label="Stop finding"
              onClick={() => {
                setFinding(false)
                setQuery('')
              }}
              className="text-muted-foreground active:bg-accent/60 flex size-8 shrink-0 items-center justify-center rounded-md outline-none"
            >
              <XIcon aria-hidden="true" className="size-4" strokeWidth={1.6} />
            </button>
          </label>
        ) : (
          <button
            type="button"
            onClick={() => setFinding(true)}
            className="focus-visible:ring-ring/50 active:bg-accent/60 flex h-10 items-center gap-2 rounded-md border px-3 text-[13px] outline-none focus-visible:ring-[3px]"
          >
            <SearchIcon
              aria-hidden="true"
              className="text-muted-foreground size-[15px]"
              strokeWidth={1.6}
            />
            Find
          </button>
        )}
      </div>
      {allOf(list).length === 0 ? (
        <Empty />
      ) : (
        <div className="border-hairline border-t">
          <ProjectListRows
            list={list}
            matches={matches}
            selected={undefined}
            quietOpen={quietShown}
            phone
            onPick={nav.openProject}
            onQuiet={() => setQuietShown(!quietShown)}
          />
        </div>
      )}
    </div>
  )
}

/** Projects: the list and a project's page, laid out for the desktop or the phone. */
export function ProjectsTab() {
  const { view, now } = useVltra()
  const launcher = useLauncher()
  const phone = usePhoneLayout()

  const list = useMemo(() => buildProjectList(view, launcher.list, now), [view, launcher.list, now])

  return phone ? <ProjectsPhone list={list} /> : <ProjectsDesktop list={list} />
}
