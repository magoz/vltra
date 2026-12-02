'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import { useNewSession, useWorktreeForm } from '@/app/launcher-actions'
import { launcherRepos } from '@/app/launcher-context'
import type { LauncherRequest } from '@/app/launcher-context'
import { LauncherPhone } from '@/app/launcher-phone'
import { usePhoneLayout } from '@/app/use-phone-layout'
import { useVltra } from '@/app/vltra-context'
import { relativeTime } from '@/app/vltra-format'
import { OwnerBadge, PrBadge } from '@/app/worktree-badges'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { paletteItems, placeName, worktreeName } from '@/lib/data/vltra/palette'
import type { PaletteItem } from '@/lib/data/vltra/palette'
import type { LauncherList, LauncherRepo, SessionTally } from '@/lib/data/vltra/types'
import { cn } from '@/lib/utils'

const isField = (target: EventTarget) =>
  target instanceof HTMLElement &&
  (target.isContentEditable || target.closest('input, textarea, select') !== null)

/** `2 need you · 1 working`, zeros left out (need you in green). */
function Tally({ sessions }: { readonly sessions: SessionTally }) {
  const needMe = sessions.blocked + sessions.finished

  return (
    <>
      {needMe === 0 ? null : (
        <span className="text-attention">
          {needMe} {needMe === 1 ? 'needs you' : 'need you'}
        </span>
      )}
      {sessions.working === 0 ? null : <span>{sessions.working} working</span>}
    </>
  )
}

function Row({
  item,
  now,
  grouped
}: {
  readonly item: PaletteItem
  readonly now: number
  /** Worktrees right under their repository (no filter): no repository prefix. */
  readonly grouped: boolean
}) {
  const at = item.kind === 'repo' ? item.entry.lastActivity : item.worktree.activeAt

  return (
    <>
      {item.kind === 'repo' ? (
        <span className="min-w-0 font-semibold break-all">{item.entry.name}</span>
      ) : (
        <span className="min-w-0 pl-4 break-all">
          <span aria-hidden="true" className="text-muted-foreground">
            └{' '}
          </span>
          {grouped ? null : <span className="text-muted-foreground">{item.entry.name} · </span>}
          {worktreeName(item.worktree)}
        </span>
      )}
      <span className="text-muted-foreground ml-auto flex shrink-0 items-baseline gap-x-2.5 text-xs">
        {item.kind === 'worktree' ? (
          <>
            <OwnerBadge owner={item.worktree.owner} branch={item.worktree.branch} />
            <PrBadge pr={item.worktree.pr} />
          </>
        ) : item.entry.kind === 'folder' ? (
          <span>folder</span>
        ) : null}
        <Tally sessions={item.kind === 'repo' ? item.entry.sessions : item.worktree.sessions} />
        {at === undefined ? null : <span>{relativeTime(at, now)}</span>}
      </span>
    </>
  )
}

/**
 * The palette's bottom bar: the highlighted row's actions, keys shown on desktop (`↵` a new
 * session there, `⇧↵` a new worktree in its repository, not for a plain folder), then the list
 * keys. Buttons for pointers (the phone taps a row, then an action); the keyboard uses the keys,
 * so they stay out of the tab order. In one place under the list, so moving the highlight never
 * shifts the rows.
 */
function ActionBar({
  item,
  starting,
  onSession,
  onWorktree
}: {
  readonly item: PaletteItem
  readonly starting: boolean
  readonly onSession: () => void
  readonly onWorktree: (repo: LauncherRepo) => void
}) {
  const repo = item.entry.kind === 'repo' ? item.entry : undefined

  const action =
    'hover:text-foreground flex min-w-0 items-baseline gap-2 text-left disabled:opacity-50 max-lg:py-2'

  return (
    <div className="text-muted-foreground flex shrink-0 flex-wrap items-baseline gap-x-5 gap-y-1 border-t px-3 py-1.5 text-xs max-lg:flex-col max-lg:items-stretch">
      <button
        type="button"
        tabIndex={-1}
        aria-keyshortcuts="Enter"
        disabled={starting}
        onClick={onSession}
        className={cn(action, 'text-attention')}
      >
        <kbd aria-hidden="true" className="text-foreground font-mono max-lg:hidden">
          ↵
        </kbd>
        <span className="truncate">
          {starting ? 'Starting…' : `New session in ${placeName(item)}`}
        </span>
      </button>
      {repo === undefined ? null : (
        <button
          type="button"
          tabIndex={-1}
          aria-keyshortcuts="Shift+Enter"
          disabled={starting}
          onClick={() => onWorktree(repo)}
          className={action}
        >
          <kbd aria-hidden="true" className="text-foreground font-mono max-lg:hidden">
            ⇧↵
          </kbd>
          <span className="truncate">New worktree in {repo.name}…</span>
        </button>
      )}
      <span className="ml-auto shrink-0 max-lg:hidden">
        <kbd className="text-foreground">↑ ↓</kbd> move · <kbd className="text-foreground">esc</kbd>{' '}
        close
      </span>
    </div>
  )
}

/**
 * The palette's first step: pick a repository, worktree or plain folder. The bar under the list
 * shows what the highlighted row starts (`ActionBar`): `Enter` a new session there, `Shift+Enter`
 * a new worktree in its repository. A click or tap moves the highlight; hovering does not.
 */
function PickStep({
  list,
  onNew,
  onClose
}: {
  readonly list: LauncherList | undefined
  readonly onNew: (repo: string) => void
  readonly onClose: () => void
}) {
  const { now } = useVltra()
  const [query, setQuery] = useState('')
  const [cursor, setCursor] = useState(0)
  const { starting, start: startSession } = useNewSession(onClose)
  const entries = useMemo(() => list?.entries ?? [], [list])
  const items = useMemo(() => paletteItems(entries, query), [entries, query])
  const highlighted = useRef<HTMLLIElement>(null)
  const index = Math.max(0, Math.min(cursor, items.length - 1))
  const current = items[index]

  useEffect(() => {
    highlighted.current?.scrollIntoView?.({ block: 'nearest' })
  }, [index])

  const move = (delta: number) => setCursor(Math.max(0, Math.min(index + delta, items.length - 1)))

  const onKeyDown = (event: KeyboardEvent) => {
    const typing = isField(event.target)

    if (event.key === 'ArrowDown' || (!typing && event.key === 'j')) move(1)
    else if (event.key === 'ArrowUp' || (!typing && event.key === 'k')) move(-1)
    else if (event.key === 'Enter' && current !== undefined) {
      if (!event.shiftKey) startSession(current)
      else if (current.entry.kind === 'repo') onNew(current.entry.directory)
    } else return

    event.preventDefault()
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col" onKeyDown={onKeyDown}>
      <DialogTitle className="sr-only">Start a session or a worktree</DialogTitle>
      <div className="flex items-center gap-2 border-b px-3 py-2">
        <Input
          autoFocus
          value={query}
          onChange={event => {
            setQuery(event.target.value)
            setCursor(0)
          }}
          placeholder="Find a repo or worktree…"
          aria-label="Filter repositories and worktrees"
          aria-controls="launcher-list"
          aria-activedescendant={current === undefined ? undefined : `launcher-row-${index}`}
          className="border-0 px-0 shadow-none focus-visible:ring-0"
        />
        <DialogClose render={<Button variant="ghost" size="sm" className="lg:hidden" />}>
          Close
        </DialogClose>
      </div>
      {list === undefined ? (
        <p className="text-muted-foreground px-3 py-6 text-center text-xs">Loading repositories…</p>
      ) : entries.length === 0 ? (
        <p className="text-muted-foreground px-3 py-6 text-center text-xs">
          Nothing under the launcher roots.
        </p>
      ) : items.length === 0 ? (
        <p className="text-muted-foreground px-3 py-6 text-center text-xs">No matches.</p>
      ) : (
        <ul
          id="launcher-list"
          role="listbox"
          aria-label="Repositories and worktrees"
          tabIndex={0}
          className="min-h-0 flex-1 overflow-y-auto py-1 outline-none"
        >
          {items.map((item, position) => (
            <li
              key={item.key}
              id={`launcher-row-${position}`}
              ref={position === index ? highlighted : undefined}
              role="option"
              aria-selected={position === index}
              data-kind={item.kind}
              onClick={() => setCursor(position)}
              className="aria-selected:bg-accent flex cursor-pointer flex-wrap items-baseline gap-x-3 gap-y-0.5 px-3 py-1.5"
            >
              <Row item={item} now={now} grouped={query.trim() === ''} />
            </li>
          ))}
        </ul>
      )}
      {current === undefined ? null : (
        <ActionBar
          item={current}
          starting={starting === current.key}
          onSession={() => startSession(current)}
          onWorktree={repo => onNew(repo.directory)}
        />
      )}
    </div>
  )
}

/** The second step: describe the task, take (or edit) the suggested branch, create. */
function NewStep({
  entry,
  onBack,
  onLaunched,
  onClose
}: {
  readonly entry: LauncherRepo
  readonly onBack: () => void
  readonly onLaunched: (launchID: string, branch: string) => void
  readonly onClose: () => void
}) {
  const [task, setTask] = useState('')
  const form = useWorktreeForm({ entry, task, onLaunched, onClose })
  const { branch, valid, ready, pending, error, create } = form

  // Enter creates; Shift+Enter is a new line in the task. Not while an IME is composing.
  const submitOnEnter = (event: KeyboardEvent) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault()
      create()
    }
  }

  const hint = form.suggesting
    ? 'suggesting…'
    : form.suggested !== undefined
      ? form.suggested.source === 'model'
        ? 'suggested'
        : 'suggested (from the task)'
      : undefined

  return (
    <form
      className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3"
      onSubmit={event => {
        event.preventDefault()
        create()
      }}
    >
      <div className="flex items-baseline justify-between gap-3">
        <DialogTitle>New worktree in {entry.name}</DialogTitle>
        <Button type="button" variant="ghost" size="sm" onClick={onBack}>
          ← Repos
        </Button>
      </div>
      <label className="flex flex-col gap-1">
        <span className="text-muted-foreground text-xs">Task</span>
        <Textarea
          autoFocus
          value={task}
          onChange={event => setTask(event.target.value)}
          onKeyDown={submitOnEnter}
          placeholder="What should the agent do?"
          rows={5}
          aria-label="Task"
        />
      </label>
      <label className="flex flex-col gap-1">
        <span className="text-muted-foreground flex items-baseline justify-between text-xs">
          <span>Branch</span>
          {hint === undefined ? null : <span aria-live="polite">{hint}</span>}
        </span>
        <Input
          value={branch}
          onChange={event => form.setBranch(event.target.value)}
          onKeyDown={submitOnEnter}
          placeholder="feat/short-name"
          aria-label="Branch"
          aria-invalid={branch !== '' && !valid}
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
        />
        {branch !== '' && !valid ? (
          <span className="text-destructive text-xs">
            type/short-name: letters, digits, . _ - (no -- or spaces)
          </span>
        ) : null}
      </label>
      {error === undefined ? null : (
        <p role="alert" className="text-destructive text-xs break-words">
          {error}
        </p>
      )}
      <div className="flex items-center justify-between gap-3">
        <span className="text-muted-foreground text-xs max-lg:hidden">
          <kbd className="text-foreground">↵</kbd> create ·{' '}
          <kbd className="text-foreground">⇧↵</kbd> new line
        </span>
        <Button type="submit" disabled={pending || !ready}>
          {pending ? 'Creating…' : 'Create'}
        </Button>
      </div>
    </form>
  )
}

/**
 * The launcher (DESIGN.md "Launcher and worktrees"): a palette over the repositories on the host and
 * their worktrees, most recent agent activity first. Type to filter, `↑`/`↓` (or `j`/`k` from the
 * list) to move. `Enter` starts a new empty session in the highlighted repository or worktree;
 * `Shift+Enter` a new worktree in its repository: a task, a suggested branch, Create. `Escape`
 * closes. The phone gets a full-screen screen of its own instead (`LauncherPhone`).
 */
export function LauncherDialog({
  open,
  request,
  list,
  onOpenChange,
  onLaunched
}: {
  readonly open: boolean
  readonly request: LauncherRequest
  readonly list: LauncherList | undefined
  readonly onOpenChange: (open: boolean) => void
  readonly onLaunched: (launchID: string, branch: string) => void
}) {
  const phone = usePhoneLayout()
  const [step, setStep] = useState<LauncherRequest>(request)
  const [shown, setShown] = useState(request)
  const task = useRef<HTMLTextAreaElement>(null)

  // Every opening starts from its own request.
  if (shown !== request) {
    setShown(request)
    setStep(request)
  }

  const close = () => onOpenChange(false)

  const entry =
    step.step === 'new' ? launcherRepos(list).find(item => item.directory === step.repo) : undefined

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {phone ? (
        <DialogContent
          aria-label="Launcher"
          // Opened on the form (a project page's New worktree…), the task takes the focus; on the list
          // nothing that opens the keyboard does.
          initialFocus={step.step === 'new' ? task : undefined}
          className="bg-background inset-0 border-0 pt-[env(safe-area-inset-top)]"
        >
          <LauncherPhone
            open={open}
            step={step}
            list={list}
            taskRef={task}
            onStep={setStep}
            onLaunched={onLaunched}
            onClose={close}
          />
        </DialogContent>
      ) : (
        <DialogContent
          aria-label="Launcher"
          className="max-lg:inset-0 max-lg:pb-[env(safe-area-inset-bottom)] lg:top-[12vh] lg:left-1/2 lg:max-h-[70vh] lg:w-[40rem] lg:-translate-x-1/2"
        >
          {step.step === 'new' && entry !== undefined ? (
            <NewStep
              entry={entry}
              onBack={() => setStep({ step: 'pick' })}
              onLaunched={onLaunched}
              onClose={close}
            />
          ) : (
            <PickStep list={list} onNew={repo => setStep({ step: 'new', repo })} onClose={close} />
          )}
        </DialogContent>
      )}
    </Dialog>
  )
}
