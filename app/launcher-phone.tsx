'use client'

import { ChevronDownIcon, ChevronLeftIcon, ChevronUpIcon, PlusIcon, SearchIcon } from 'lucide-react'
import { useMemo, useState } from 'react'
import type { ReactNode, Ref } from 'react'
import { useNewSession, useWorktreeForm } from '@/app/launcher-actions'
import { launcherRepos } from '@/app/launcher-context'
import type { LauncherRequest } from '@/app/launcher-context'
import { labelClass } from '@/app/usage-meters'
import { useVltra } from '@/app/vltra-context'
import { relativeTime } from '@/app/vltra-format'
import { DialogTitle } from '@/components/ui/dialog'
import { useCloseOnBack } from '@/components/ui/use-close-on-back'
import {
  foldedWorktrees,
  matchedCharacters,
  paletteItems,
  placeTarget,
  worktreeName
} from '@/lib/data/vltra/palette'
import type { PaletteItem } from '@/lib/data/vltra/palette'
import type {
  LauncherEntry,
  LauncherList,
  LauncherRepo,
  LauncherWorktree,
  SessionTally
} from '@/lib/data/vltra/types'
import { cn } from '@/lib/utils'

// The launcher on the phone (DESIGN.md "Launcher and worktrees"), a screen of its own instead of
// the desktop palette: one row per repository or folder with its worktrees folded under it, a
// dock above the thumb with the selected row's two actions, a flat list while searching, and the
// new-worktree form. Android's back returns from the form to the list, then closes.

/** Worktrees an unfolded repository shows before `N more · show`. */
export const foldedCount = 10

/** A row that can be selected: the card ground and the green left edge, like Agents' open row. */
const selectable =
  'border-hairline data-[selected=true]:bg-card data-[selected=true]:border-l-attention border-b border-l-2 border-l-transparent'

const dockButton =
  'focus-visible:ring-ring/50 flex h-12 min-w-0 items-center justify-center gap-2 rounded-md border px-3 text-sm outline-none focus-visible:ring-[3px] disabled:opacity-50'

/** The default action: filled green. */
const filledButton = cn(dockButton, 'bg-attention border-attention text-background font-semibold')

/** The bordered 40px box right of a repository row: its branch, `folder`, or the fold button. */
const sideBox =
  'text-muted-foreground flex h-10 shrink-0 items-center gap-1 rounded-md border px-2.5 text-xs'

/** One part of a muted line, green when it is about you. */
type Part = { readonly text: string; readonly green: boolean }

const part = (text: string | undefined, green = false): ReadonlyArray<Part> =>
  text === undefined ? [] : [{ text, green }]

const needYouText = (sessions: SessionTally) => {
  const count = sessions.blocked + sessions.finished

  return count === 0 ? undefined : `${count} ${count === 1 ? 'needs you' : 'need you'}`
}

const workingText = (sessions: SessionTally) =>
  sessions.working === 0 ? undefined : `${sessions.working} working`

/** A worktree's state line: who needs you, what works, a PR to retire, who owns it. */
const worktreeParts = (worktree: LauncherWorktree): ReadonlyArray<Part> => [
  ...part(needYouText(worktree.sessions), true),
  ...part(workingText(worktree.sessions)),
  ...part(
    worktree.pr.state === 'merged' || worktree.pr.state === 'closed'
      ? `${worktree.pr.state} · retire`
      : undefined,
    true
  ),
  ...part(
    worktree.owner === 'dotfiles' ? undefined : worktree.branch === undefined ? 'detached' : 'pi'
  )
]

/** Parts with `·` between them. */
function Parts({ parts }: { readonly parts: ReadonlyArray<Part> }) {
  return parts.map((item, index) => (
    <span key={item.text}>
      {index === 0 ? null : ' · '}
      <span className={item.green ? 'text-attention' : undefined}>{item.text}</span>
    </span>
  ))
}

/** `text` cut into runs, those at `marked` flagged. */
const markedRuns = (text: string, marked: ReadonlyArray<number>) => {
  const runs: Array<{ text: string; marked: boolean }> = []

  for (const [index, character] of Array.from(text).entries()) {
    const on = marked.includes(index)
    const last = runs.at(-1)

    if (last !== undefined && last.marked === on) last.text += character
    else runs.push({ text: character, marked: on })
  }

  return runs
}

/** `text` with the characters at `marked` in green, underlined. */
function Marked({
  text,
  marked
}: {
  readonly text: string
  readonly marked: ReadonlyArray<number>
}) {
  return markedRuns(text, marked).map((run, index) =>
    run.marked ? (
      <mark key={index} className="text-attention bg-transparent underline underline-offset-3">
        {run.text}
      </mark>
    ) : (
      <span key={index}>{run.text}</span>
    )
  )
}

/** The 52px header: back (a chevron) and the title. */
function ScreenHeader({
  backLabel,
  onBack,
  children
}: {
  readonly backLabel: string
  readonly onBack: () => void
  readonly children: ReactNode
}) {
  return (
    <div className="flex h-13 shrink-0 items-center gap-1.5 pr-4 pl-2">
      <button
        type="button"
        aria-label={backLabel}
        onClick={onBack}
        className="focus-visible:ring-ring/50 active:bg-accent/60 flex size-10 shrink-0 items-center justify-center rounded-md outline-none focus-visible:ring-[3px]"
      >
        <ChevronLeftIcon aria-hidden="true" className="size-4.5" strokeWidth={1.6} />
      </button>
      <DialogTitle className="min-w-0 flex-1 truncate text-base leading-none font-semibold">
        {children}
      </DialogTitle>
    </div>
  )
}

/** The dock under the list or the form: popover ground, a hairline on top, above the gesture bar. */
function Dock({ children }: { readonly children: ReactNode }) {
  return (
    <div className="bg-popover shrink-0 border-t px-4 pt-2.5 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
      {children}
    </div>
  )
}

/** A repository or folder row: name, what is going on there, and its count or branch right. */
function EntryRow({
  entry,
  selected,
  unfolded,
  onSelect,
  onToggle
}: {
  readonly entry: LauncherEntry
  readonly selected: boolean
  readonly unfolded: boolean
  readonly onSelect: () => void
  readonly onToggle: () => void
}) {
  const { now } = useVltra()
  const count = entry.worktrees.length

  const meta = [
    ...part(needYouText(entry.sessions), true),
    ...part(workingText(entry.sessions)),
    ...part(entry.lastActivity === undefined ? undefined : relativeTime(entry.lastActivity, now))
  ]

  return (
    // The whole row selects (its padding and the box right too); the radio is its keyboard and
    // screen reader face, its click bubbling here.
    <li
      data-selected={selected}
      data-kind="repo"
      onClick={onSelect}
      className={cn(
        selectable,
        'grid min-h-15 grid-cols-[1fr_auto] items-center gap-3 py-2.5 pr-4 pl-3.5'
      )}
    >
      <button
        type="button"
        role="radio"
        aria-checked={selected}
        className="flex min-w-0 flex-col gap-1 text-left outline-none"
      >
        <span className="truncate text-[15px] leading-[1.2] font-semibold">{entry.name}</span>
        {meta.length === 0 ? null : (
          <span className="text-muted-foreground truncate text-xs leading-[1.2]">
            <Parts parts={meta} />
          </span>
        )}
      </button>
      {entry.kind === 'folder' ? (
        <span className={sideBox}>folder</span>
      ) : count === 0 ? (
        <span className={sideBox}>{entry.branch ?? 'detached'}</span>
      ) : (
        <button
          type="button"
          aria-expanded={unfolded}
          aria-label={`${count} worktrees in ${entry.name}`}
          onClick={event => {
            // Unfolding is not choosing the repository.
            event.stopPropagation()
            onToggle()
          }}
          className={cn(
            sideBox,
            'focus-visible:ring-ring/50 active:bg-accent/60 outline-none focus-visible:ring-[3px]'
          )}
        >
          <span className="tabular-nums">{count}</span>
          {unfolded ? (
            <ChevronUpIcon aria-hidden="true" className="size-3.5" strokeWidth={1.7} />
          ) : (
            <ChevronDownIcon aria-hidden="true" className="size-3.5" strokeWidth={1.7} />
          )}
        </button>
      )}
    </li>
  )
}

/** An unfolded worktree: `└ branch`, its age, then its state line. */
function WorktreeRow({
  worktree,
  selected,
  onSelect
}: {
  readonly worktree: LauncherWorktree
  readonly selected: boolean
  readonly onSelect: () => void
}) {
  const { now } = useVltra()
  const parts = worktreeParts(worktree)

  return (
    <li data-selected={selected} data-kind="worktree" className={selectable}>
      <button
        type="button"
        role="radio"
        aria-checked={selected}
        onClick={onSelect}
        className="grid min-h-12 w-full grid-cols-[14px_1fr_auto] items-center gap-x-2 gap-y-0.5 py-2 pr-4 pl-7 text-left outline-none"
      >
        <span aria-hidden="true" className="text-muted-foreground text-[13px] leading-none">
          └
        </span>
        <span className="truncate text-[13.5px] leading-[1.25] font-medium">
          {worktreeName(worktree)}
        </span>
        <span className="text-muted-foreground text-right text-[11.5px] leading-none">
          {worktree.activeAt === undefined ? null : relativeTime(worktree.activeAt, now)}
        </span>
        {parts.length === 0 ? null : (
          <span className="text-muted-foreground col-start-2 col-end-4 truncate text-[11.5px] leading-[1.2]">
            <Parts parts={parts} />
          </span>
        )}
      </button>
    </li>
  )
}

/** A search match: muted above, the name with the match marked, the age right. */
function ResultRow({
  item,
  query,
  selected,
  onSelect
}: {
  readonly item: PaletteItem
  readonly query: string
  readonly selected: boolean
  readonly onSelect: () => void
}) {
  const { now } = useVltra()
  const name = item.kind === 'repo' ? item.entry.name : worktreeName(item.worktree)
  const at = item.kind === 'repo' ? item.entry.lastActivity : item.worktree.activeAt

  // Above a worktree, its repository; above a repository, its branch (or `folder`). The match is
  // marked in the name, else (a worktree found by its repository's name) above it.
  const above =
    item.kind === 'worktree'
      ? item.entry.name
      : item.entry.kind === 'folder'
        ? 'folder'
        : (item.entry.branch ?? 'detached')

  const inName = matchedCharacters(query, name)

  const inAbove =
    inName === undefined && item.kind === 'worktree' ? matchedCharacters(query, above) : undefined

  return (
    <li data-selected={selected} data-kind={item.kind} className={selectable}>
      <button
        type="button"
        role="radio"
        aria-checked={selected}
        onClick={onSelect}
        className="grid min-h-14 w-full grid-cols-[1fr_auto] gap-x-2.5 gap-y-[3px] py-2.5 pr-4 pl-3.5 text-left outline-none"
      >
        <span className="text-muted-foreground truncate text-[11.5px] leading-[1.2]">
          <Marked text={above} marked={inAbove ?? []} />
        </span>
        <span className="text-muted-foreground col-start-2 row-span-2 self-center text-[11.5px] leading-none">
          {at === undefined ? null : relativeTime(at, now)}
        </span>
        <span className="col-start-1 truncate text-sm leading-[1.25] font-medium">
          <Marked text={name} marked={inName ?? []} />
        </span>
      </button>
    </li>
  )
}

/** Fold state: which repositories show their worktrees, and which show all of them. */
type Folds = {
  readonly unfolded: ReadonlySet<string>
  readonly showAll: ReadonlySet<string>
}

/** An unfolded repository's worktrees on show: busy ones first, ten unless all were asked for. */
const shownWorktrees = (entry: LauncherEntry, folds: Folds) => {
  if (!folds.unfolded.has(entry.directory)) return { shown: [], more: 0 }

  const worktrees = foldedWorktrees(entry.worktrees)
  const shown = folds.showAll.has(entry.directory) ? worktrees : worktrees.slice(0, foldedCount)

  return { shown, more: worktrees.length - shown.length }
}

/** The rows the list shows with nothing typed, in order: what can be selected. */
const shownItems = (
  entries: ReadonlyArray<LauncherEntry>,
  folds: Folds
): ReadonlyArray<PaletteItem> =>
  entries.flatMap((entry): ReadonlyArray<PaletteItem> => [
    { kind: 'repo', key: entry.directory, entry },
    ...shownWorktrees(entry, folds).shown.map((worktree): PaletteItem => ({
      kind: 'worktree',
      key: worktree.directory,
      entry,
      worktree
    }))
  ])

/** The list's rows with nothing typed: every entry, unfolded repositories' worktrees under them. */
function EntryRows({
  entries,
  folds,
  current,
  onSelect,
  onToggle,
  onShowAll
}: {
  readonly entries: ReadonlyArray<LauncherEntry>
  readonly folds: Folds
  readonly current: string | undefined
  readonly onSelect: (key: string) => void
  readonly onToggle: (entry: LauncherEntry) => void
  readonly onShowAll: (directory: string) => void
}) {
  return entries.map(entry => {
    const { shown, more } = shownWorktrees(entry, folds)

    return [
      <EntryRow
        key={entry.directory}
        entry={entry}
        selected={current === entry.directory}
        unfolded={folds.unfolded.has(entry.directory)}
        onSelect={() => onSelect(entry.directory)}
        onToggle={() => onToggle(entry)}
      />,
      ...shown.map(worktree => (
        <WorktreeRow
          key={worktree.directory}
          worktree={worktree}
          selected={current === worktree.directory}
          onSelect={() => onSelect(worktree.directory)}
        />
      )),
      more === 0 ? null : (
        <li key={`${entry.directory} more`} className="border-hairline border-b">
          <button
            type="button"
            onClick={() => onShowAll(entry.directory)}
            className="text-muted-foreground w-full py-3 pr-4 pl-11 text-left text-xs outline-none"
          >
            {more} more · show
          </button>
        </li>
      )
    ]
  })
}

const toggled = (set: ReadonlySet<string>, value: string): ReadonlySet<string> => {
  const next = new Set(set)

  if (!next.delete(value)) next.add(value)

  return next
}

/**
 * The list: search, then the repositories (or, with a query, the flat matches), the selected row
 * driving the dock. Back closes the launcher. Kept (hidden) under the form, so returning finds
 * it as it was left.
 */
function ListScreen({
  open,
  shown,
  list,
  onNew,
  onClose
}: {
  readonly open: boolean
  /** Not under the form (then the form takes Android's back). */
  readonly shown: boolean
  readonly list: LauncherList | undefined
  readonly onNew: (repo: string) => void
  readonly onClose: () => void
}) {
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState<string>()
  const [folds, setFolds] = useState<Folds>({ unfolded: new Set(), showAll: new Set() })
  const { starting, start } = useNewSession(onClose)
  const entries = useMemo(() => list?.entries ?? [], [list])
  const searching = query.trim() !== ''

  const items = useMemo(
    () => (searching ? paletteItems(entries, query) : shownItems(entries, folds)),
    [entries, query, searching, folds]
  )

  // The tapped row while it is listed, else the first.
  const current = items.find(item => item.key === selected) ?? items[0]
  const repo = current?.entry.kind === 'repo' ? current.entry : undefined

  useCloseOnBack(open && shown, onClose)

  const toggle = (entry: LauncherEntry) => {
    setFolds({ ...folds, unfolded: toggled(folds.unfolded, entry.directory) })

    // Folding the selected worktree away selects its repository instead.
    if (current?.kind === 'worktree' && current.entry.directory === entry.directory) {
      setSelected(entry.directory)
    }
  }

  return (
    <div hidden={!shown} className="flex min-h-0 flex-1 flex-col">
      <ScreenHeader backLabel="Close" onBack={onClose}>
        New session
      </ScreenHeader>
      <label className="border-border focus-within:border-foreground mx-4 mb-2 flex h-11 shrink-0 items-center gap-2.5 rounded-md border px-3">
        <SearchIcon aria-hidden="true" className="text-muted-foreground size-4" strokeWidth={1.7} />
        <input
          value={query}
          onChange={event => {
            setQuery(event.target.value)
            setSelected(undefined)
          }}
          onKeyDown={event => {
            // No shortcuts on the phone: Enter only puts the keyboard away.
            if (event.key === 'Enter') event.currentTarget.blur()
          }}
          placeholder="Find a repo or worktree"
          aria-label="Find a repo or worktree"
          enterKeyHint="done"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          className="placeholder:text-muted-foreground min-w-0 flex-1 bg-transparent text-sm outline-none"
        />
      </label>
      <div className="border-hairline min-h-0 flex-1 overflow-y-auto overscroll-contain border-t">
        {list === undefined ? (
          <p className="text-muted-foreground px-4 py-6 text-center text-xs">
            Loading repositories…
          </p>
        ) : entries.length === 0 ? (
          <p className="text-muted-foreground px-4 py-6 text-center text-xs">
            Nothing under the launcher roots.
          </p>
        ) : items.length === 0 ? (
          <p className="text-muted-foreground px-4 py-6 text-center text-xs">No matches.</p>
        ) : (
          <ul role="radiogroup" aria-label={searching ? 'Matches' : 'Repositories'}>
            {searching ? (
              items.map(item => (
                <ResultRow
                  key={item.key}
                  item={item}
                  query={query}
                  selected={item.key === current?.key}
                  onSelect={() => setSelected(item.key)}
                />
              ))
            ) : (
              <EntryRows
                entries={entries}
                folds={folds}
                current={current?.key}
                onSelect={setSelected}
                onToggle={toggle}
                onShowAll={directory =>
                  setFolds({ ...folds, showAll: new Set(folds.showAll).add(directory) })
                }
              />
            )}
          </ul>
        )}
      </div>
      {current === undefined ? null : (
        <Dock>
          <p className="mb-2.5 flex items-baseline justify-between gap-4">
            <span className={labelClass}>In</span>
            <span className="min-w-0 truncate text-xs font-medium tracking-[0.04em]">
              {placeTarget(current)}
            </span>
          </p>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={starting !== undefined}
              onClick={() => start(current)}
              className={filledButton}
            >
              <PlusIcon aria-hidden="true" className="size-4" strokeWidth={1.8} />
              {starting === current.key ? 'Starting…' : 'New session'}
            </button>
            {/* Disabled, not hidden, for a plain folder: the dock keeps its shape as the selection moves. */}
            <button
              type="button"
              disabled={repo === undefined || starting !== undefined}
              title={repo === undefined ? 'A plain folder has no worktrees' : undefined}
              onClick={() => {
                if (repo !== undefined) onNew(repo.directory)
              }}
              className={cn(dockButton, 'border-border text-foreground font-medium')}
            >
              New worktree…
            </button>
          </div>
        </Dock>
      )}
    </div>
  )
}

/**
 * The new-worktree form: the task (large, focused), the branch (suggested until edited), what
 * happens next, and Create in the dock. Enter in the task is a new line. Back returns to the
 * list, the task kept (`task` lives above the steps).
 */
function WorktreeScreen({
  open,
  entry,
  task,
  taskRef,
  onTask,
  onBack,
  onLaunched,
  onClose
}: {
  readonly open: boolean
  readonly entry: LauncherRepo
  readonly task: string
  readonly taskRef: Ref<HTMLTextAreaElement>
  readonly onTask: (task: string) => void
  readonly onBack: () => void
  readonly onLaunched: (launchID: string, branch: string) => void
  readonly onClose: () => void
}) {
  const form = useWorktreeForm({ entry, task, onLaunched, onClose })
  const invalid = form.branch !== '' && !form.valid

  useCloseOnBack(open, onBack)

  return (
    <form
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={event => {
        event.preventDefault()
        form.create()
      }}
    >
      <ScreenHeader backLabel="Back to the list" onBack={onBack}>
        New worktree{' '}
        <small className="text-muted-foreground text-xs font-normal">in {entry.name}</small>
      </ScreenHeader>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pt-1.5 pb-4">
        <label className="block">
          <span className={cn(labelClass, 'mt-3.5 mb-2 block')}>Task</span>
          <textarea
            ref={taskRef}
            autoFocus
            value={task}
            onChange={event => onTask(event.target.value)}
            placeholder="What should the agent do?"
            aria-label="Task"
            className="border-border focus:border-foreground placeholder:text-muted-foreground block min-h-[210px] w-full resize-none rounded-md border bg-transparent p-3 text-sm leading-[1.5] outline-none"
          />
        </label>
        <label className="block">
          <span className={cn(labelClass, 'mt-3.5 mb-2 block')}>Branch</span>
          <span
            className={cn(
              'border-border focus-within:border-foreground flex h-11 items-center gap-3 rounded-md border px-3',
              invalid && 'border-destructive focus-within:border-destructive'
            )}
          >
            <input
              value={form.branch}
              onChange={event => form.setBranch(event.target.value)}
              placeholder="feat/short-name"
              aria-label="Branch"
              aria-invalid={invalid}
              enterKeyHint="go"
              spellCheck={false}
              autoCapitalize="off"
              autoCorrect="off"
              className="placeholder:text-muted-foreground min-w-0 flex-1 bg-transparent text-[13.5px] outline-none"
            />
            <span
              aria-live="polite"
              className="shrink-0 text-[10.5px] font-medium tracking-[0.08em] uppercase"
            >
              {form.suggesting ? (
                <span className="text-muted-foreground">suggesting…</span>
              ) : form.suggested === undefined ? null : (
                <span className="text-attention">suggested</span>
              )}
            </span>
          </span>
        </label>
        {invalid ? (
          <p className="text-destructive mt-2 text-xs">
            type/short-name: letters, digits, . _ - (no -- or spaces)
          </p>
        ) : null}
        <p className="text-muted-foreground mt-3 text-xs leading-[1.5]">
          Branches from origin&apos;s default branch, provisions the worktree, then starts a session
          there with the task. It opens when ready.
        </p>
        {form.error === undefined ? null : (
          <p role="alert" className="text-destructive mt-3 text-xs break-words">
            {form.error}
          </p>
        )}
      </div>
      <Dock>
        <button
          type="submit"
          disabled={form.pending || !form.ready}
          className={cn(filledButton, 'w-full')}
        >
          {form.pending ? 'Creating…' : 'Create worktree'}
        </button>
      </Dock>
    </form>
  )
}

/**
 * The phone's launcher inside the full-screen dialog: the list, and over it the new-worktree form
 * for `step`'s repository (once the repositories load). What was searched, selected, unfolded and
 * typed lasts while the dialog is open (it unmounts when closed).
 */
export function LauncherPhone({
  open,
  step,
  list,
  taskRef,
  onStep,
  onLaunched,
  onClose
}: {
  readonly open: boolean
  readonly step: LauncherRequest
  readonly list: LauncherList | undefined
  /** The task field, which the dialog focuses when it opens on the form. */
  readonly taskRef: Ref<HTMLTextAreaElement>
  readonly onStep: (step: LauncherRequest) => void
  readonly onLaunched: (launchID: string, branch: string) => void
  readonly onClose: () => void
}) {
  const [task, setTask] = useState('')

  const entry =
    step.step === 'new' ? launcherRepos(list).find(item => item.directory === step.repo) : undefined

  return (
    <>
      <ListScreen
        open={open}
        shown={entry === undefined}
        list={list}
        onNew={repo => onStep({ step: 'new', repo })}
        onClose={onClose}
      />
      {entry === undefined ? null : (
        <WorktreeScreen
          open={open}
          entry={entry}
          task={task}
          taskRef={taskRef}
          onTask={setTask}
          onBack={() => onStep({ step: 'pick' })}
          onLaunched={onLaunched}
          onClose={onClose}
        />
      )}
    </>
  )
}
