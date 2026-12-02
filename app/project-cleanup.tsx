'use client'

import { Predicate } from 'effect'
import { CheckIcon } from 'lucide-react'
import { useState, useTransition } from 'react'
import type { ReactNode } from 'react'
import { toast } from 'sonner'
import { useLauncher } from '@/app/launcher-context'
import { settled, useVltraActions } from '@/app/vltra-actions'
import { useVltra } from '@/app/vltra-context'
import { plural, relativeTime } from '@/app/vltra-format'
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle
} from '@/components/ui/alert-dialog'
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetHeader,
  SheetTitle,
  sheetRow
} from '@/components/ui/sheet'
import { cleanupCandidates } from '@/lib/data/vltra/projects-view'
import type { ProjectSummary, WorktreeLine } from '@/lib/data/vltra/projects-view'
import { cn } from '@/lib/utils'

// Clean up (DESIGN.md "Launcher and worktrees" → Retire): one place to retire a project's merged
// and closed worktrees instead of a Retire per line. It counts what Pi made (retired in Herdr), and
// its confirmation lists what Vltra can retire, every one ticked; busy worktrees never show.

/** Candidates the confirmation shows before `N more`. */
export const cleanupFold = 5

const filledButton =
  'bg-attention border-attention text-background focus-visible:ring-ring/50 flex items-center justify-center gap-2 rounded-md border font-semibold outline-none focus-visible:ring-[3px] disabled:opacity-50'

const outlineButton =
  'focus-visible:ring-ring/50 hover:bg-accent active:bg-accent/60 flex items-center justify-center rounded-md border font-medium outline-none focus-visible:ring-[3px] disabled:opacity-50'

/** `#612 merged` or `#540 closed` (red). */
function MergedLine({ line }: { readonly line: WorktreeLine }) {
  const pr = line.worktree?.pr
  const state = pr?.state === 'closed' ? 'closed' : 'merged'

  return (
    <span
      className={cn(
        'col-start-2 col-end-4',
        state === 'closed' ? 'text-destructive' : 'text-muted-foreground'
      )}
    >
      {state}
      {pr?.number === undefined ? null : ` #${pr.number}`}
    </span>
  )
}

/** A candidate's checkbox row: a native checkbox (keyboard, screen readers) drawn as a 14px box. */
function Candidate({
  line,
  ticked,
  inset,
  onToggle
}: {
  readonly line: WorktreeLine
  readonly ticked: boolean
  /** The sheet's 16px sides (the dialog has its own padding). */
  readonly inset: boolean
  readonly onToggle: () => void
}) {
  const { now } = useVltra()

  return (
    <li>
      <label
        className={cn(
          'border-hairline active:bg-accent/60 grid cursor-pointer grid-cols-[18px_minmax(0,1fr)_auto] items-center gap-x-2.5 gap-y-0.5 border-b py-2.5 text-xs leading-[1.2]',
          inset && 'px-4'
        )}
      >
        <input
          type="checkbox"
          checked={ticked}
          onChange={onToggle}
          aria-label={line.name}
          className="peer sr-only"
        />
        <span
          aria-hidden="true"
          className={cn(
            'peer-focus-visible:ring-ring/50 flex size-3.5 items-center justify-center rounded-[2px] border peer-focus-visible:ring-[3px]',
            ticked ? 'bg-foreground border-foreground' : 'border-foreground'
          )}
        >
          {ticked ? <CheckIcon className="text-background size-3" strokeWidth={3} /> : null}
        </span>
        <span className="truncate text-[13px] leading-[1.25] font-medium">{line.name}</span>
        <span className="text-muted-foreground text-right">
          {line.activeAt === undefined ? null : relativeTime(line.activeAt, now)}
        </span>
        <MergedLine line={line} />
      </label>
    </li>
  )
}

const toggled = (set: ReadonlySet<string>, value: string): ReadonlySet<string> => {
  const next = new Set(set)

  if (!next.delete(value)) next.add(value)

  return next
}

/** One retirement's outcome. */
type Outcome = { readonly line: WorktreeLine; readonly error: string | undefined }

/** `Retired 3 worktrees`, or what failed and why. */
const report = (outcomes: ReadonlyArray<Outcome>) => {
  const failed = outcomes.filter(outcome => outcome.error !== undefined)
  const retired = outcomes.length - failed.length

  if (failed.length === 0) {
    toast.success(`Retired ${plural(retired, 'worktree', 'worktrees')}`)

    return
  }

  const reasons = failed.map(outcome => `${outcome.line.name} (${outcome.error})`).join(', ')

  toast.error(`Retired ${retired} of ${outcomes.length}; could not retire ${reasons}`)
}

/**
 * The confirmation's list and Retire: candidates ticked (all at first), five then `N more`, a
 * note on what happens, and `Retire N`, which retires the ticked ones one after another, toasts
 * the outcome and reloads the launcher's list (their PRs and owners).
 */
function CleanupBody({
  project,
  phone,
  onDone,
  cancel
}: {
  readonly project: ProjectSummary
  readonly phone: boolean
  readonly onDone: () => void
  readonly cancel: ReactNode
}) {
  const actions = useVltraActions()
  const launcher = useLauncher()
  const candidates = cleanupCandidates(project)
  const [unticked, setUnticked] = useState<ReadonlySet<string>>(() => new Set())
  const [unfolded, setUnfolded] = useState(false)
  const [pending, startTransition] = useTransition()
  const ticked = candidates.filter(line => !unticked.has(line.directory))
  const shown = unfolded ? candidates : candidates.slice(0, cleanupFold)
  const more = candidates.slice(shown.length)
  const moreTicked = more.filter(line => !unticked.has(line.directory)).length
  const { projectID } = project
  const { byPi } = project.counts

  const retire = () =>
    startTransition(async () => {
      if (projectID === undefined) return

      const outcomes: Array<Outcome> = []

      // One after another: each removal is a git worktree operation in the same repository.
      for (const line of ticked) {
        const result = await settled(
          actions.retireWorktree({ projectID, directory: line.directory })
        )

        outcomes.push({
          line,
          error: Predicate.isTagged(result, 'Error') ? result.message : undefined
        })
      }

      report(outcomes)
      launcher.reload()
      onDone()
    })

  return (
    <>
      <ul
        aria-label="Worktrees to retire"
        className={cn(
          'border-hairline min-h-0 overflow-y-auto overscroll-contain',
          !phone && 'max-h-[50vh] border-t'
        )}
      >
        {shown.map(line => (
          <Candidate
            key={line.directory}
            line={line}
            ticked={!unticked.has(line.directory)}
            inset={phone}
            onToggle={() => setUnticked(toggled(unticked, line.directory))}
          />
        ))}
        {more.length === 0 ? null : (
          <li>
            <button
              type="button"
              onClick={() => setUnfolded(true)}
              className={cn(
                'border-hairline text-muted-foreground grid w-full grid-cols-[18px_1fr] items-center gap-x-2.5 border-b py-2.5 text-left text-xs outline-none',
                phone && 'px-4'
              )}
            >
              <span aria-hidden="true" className="size-3.5 rounded-[2px] border" />
              {more.length} more ·{' '}
              {moreTicked === more.length ? 'all ticked' : `${moreTicked} ticked`}
            </button>
          </li>
        )}
      </ul>
      <div
        className={cn(
          'text-muted-foreground rounded-md border p-3 text-[12.5px] leading-[1.45]',
          phone ? 'mx-4 my-3' : 'mt-1'
        )}
      >
        Branches stay; sessions there become “folder deleted”.
        {byPi === 0 ? null : ` ${byPi} made by Pi: retire those in Herdr.`}
        <div className={cn('mt-2.5 grid gap-2', phone ? 'grid-cols-1' : 'grid-cols-2')}>
          {phone ? null : cancel}
          <button
            type="button"
            disabled={pending || ticked.length === 0}
            onClick={retire}
            className={cn(filledButton, phone ? 'h-11 text-sm' : 'h-[34px] text-[12.5px]')}
          >
            {pending ? 'Retiring…' : `Retire ${ticked.length}`}
          </button>
        </div>
      </div>
      {phone ? cancel : null}
    </>
  )
}

/** `50 merged or closed.` then who can retire them, as parts that apply. */
const cleanupText = (project: ProjectSummary, phone: boolean) => {
  const { toRetire, byPi } = project.counts

  const parts = [
    ...(toRetire === 0
      ? []
      : [phone ? `Vltra can retire ${toRetire}` : `Vltra can retire ${toRetire} of them`]),
    ...(byPi === 0
      ? []
      : [
          phone
            ? `${byPi} ${byPi === 1 ? 'was' : 'were'} made by Pi`
            : `${byPi} ${byPi === 1 ? 'was' : 'were'} made by Pi (retire those in Herdr)`
        ])
  ]

  return parts.length === 0 ? '' : ` ${parts.join('; ')}.`
}

/**
 * The Clean up box, only while the project has merged or closed worktrees: how many, how many
 * Vltra can retire and how many Pi made; then `Retire N…` (desktop, a dialog) or a full-width
 * `Clean up…` (phone, a bottom sheet), only when Vltra can retire any.
 */
export function CleanupBox({
  project,
  phone
}: {
  readonly project: ProjectSummary
  readonly phone: boolean
}) {
  const [open, setOpen] = useState(false)
  const { stages, toRetire } = project.counts
  const title = `Retire ${plural(toRetire, 'worktree', 'worktrees')}`

  if (stages.merged === 0) return null

  const summary = (
    <>
      <b className="text-foreground font-semibold">{stages.merged} merged or closed.</b>
      {cleanupText(project, phone)}
    </>
  )

  if (phone) {
    return (
      <section
        aria-label="Clean up"
        className="text-muted-foreground mx-4 mt-3.5 rounded-md border p-3 text-[12.5px] leading-[1.45]"
      >
        <p>{summary}</p>
        {toRetire === 0 ? null : (
          <button
            type="button"
            aria-haspopup="dialog"
            onClick={() => setOpen(true)}
            className={cn(outlineButton, 'text-foreground mt-2.5 h-11 w-full text-[13px]')}
          >
            Clean up…
          </button>
        )}
        <Sheet open={open} onOpenChange={setOpen}>
          <SheetContent>
            <SheetHeader>
              <SheetTitle>{title}</SheetTitle>
            </SheetHeader>
            {open ? (
              <CleanupBody
                project={project}
                phone
                onDone={() => setOpen(false)}
                cancel={
                  <SheetClose
                    className={cn(sheetRow, 'text-muted-foreground justify-center border-b-0')}
                  >
                    Cancel
                  </SheetClose>
                }
              />
            ) : null}
          </SheetContent>
        </Sheet>
      </section>
    )
  }

  return (
    <section
      aria-label="Clean up"
      className="mt-4 flex items-center gap-3.5 rounded-md border px-3.5 py-3 text-[12.5px] leading-[1.45]"
    >
      <p className="text-muted-foreground flex-1">{summary}</p>
      {toRetire === 0 ? null : (
        <button
          type="button"
          aria-haspopup="dialog"
          onClick={() => setOpen(true)}
          className={cn(outlineButton, 'h-[34px] shrink-0 px-3 text-[12.5px]')}
        >
          Retire {toRetire}…
        </button>
      )}
      <AlertDialog open={open} onOpenChange={setOpen}>
        <AlertDialogContent className="font-mono sm:max-w-md">
          <AlertDialogTitle className="text-base font-semibold">{title}</AlertDialogTitle>
          <AlertDialogDescription className="text-xs">
            Merged or closed, made by Vltra, nothing running there. Untick any to keep.
          </AlertDialogDescription>
          {open ? (
            <div className="flex min-h-0 flex-col">
              <CleanupBody
                project={project}
                phone={false}
                onDone={() => setOpen(false)}
                cancel={
                  <AlertDialogCancel className="h-[34px] text-[12.5px] md:h-[34px] md:text-[12.5px]">
                    Cancel
                  </AlertDialogCancel>
                }
              />
            </div>
          ) : null}
        </AlertDialogContent>
      </AlertDialog>
    </section>
  )
}
