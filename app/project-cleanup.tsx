'use client'

import { Predicate } from 'effect'
import { useState, useTransition } from 'react'
import type { ReactNode } from 'react'
import { toast } from 'sonner'
import { CheckList, filledButton, outlineButton, toggled } from '@/app/check-list'
import type { CheckItem } from '@/app/check-list'
import { useLauncher } from '@/app/launcher-context'
import { settled, useVltraActions } from '@/app/vltra-actions'
import { useVltra } from '@/app/vltra-context'
import { relativeTime } from '@/domain/VltraFormat'
import {
  cleanupDescription,
  cleanupNote,
  cleanupReport,
  cleanupTitle,
  retireAllDescription,
  retireAllTitle
} from '@/domain/ProjectActions'
import type { RetireOutcome } from '@/domain/ProjectActions'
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
import {
  cleanupCandidates,
  cleanupHeadline,
  cleanupVerb,
  keptText,
  oldBranches,
  stageLines
} from '@/domain/ProjectsView'
import type { ProjectSummary, WorktreeLine, WorktreeStage } from '@/domain/ProjectsView'
import type { BranchOutcome, LeftoverBranch } from '@/domain/Vltra'
import { cn } from '@/lib/utils'

// Clean up (DESIGN.md "Launcher and worktrees" → Retire): one place to retire a project's merged
// and closed worktrees instead of a Retire per line, Vltra's and Pi's alike, and to delete its old
// branches (no worktree, their commits on GitHub). It says how many stay and why, and its
// confirmation lists what Vltra can retire and delete, every one ticked; busy worktrees never
// show. What only worktree-manage knows (uncommitted changes, a Herdr pane there) and what the
// server finds on GitHub now come back per worktree and branch in the toast.

/** `merged #612`, `closed #540` (red), `open #7` or `no PR`, then `· pi` for a Pi-made one. */
function MergedLine({ line }: { readonly line: WorktreeLine }) {
  const pr = line.worktree?.pr
  const byPi = line.worktree?.owner === 'other'

  const state =
    pr?.state === 'closed' || pr?.state === 'merged' || pr?.state === 'open' ? pr.state : 'no PR'

  const number = pr !== undefined && 'number' in pr ? pr.number : undefined

  return (
    <span className={state === 'closed' ? 'text-destructive' : 'text-muted-foreground'}>
      {state}
      {number === undefined ? null : ` #${number}`}
      {byPi ? <span className="text-muted-foreground"> · pi</span> : null}
    </span>
  )
}

/** Shows a run's report: a success toast when everything went, else an error one. */
const report = (...args: Parameters<typeof cleanupReport>) => {
  const { text, ok } = cleanupReport(...args)

  if (ok) toast.success(text)
  else toast.error(text)
}

const worktreeItem = (line: WorktreeLine, now: number): CheckItem => ({
  key: line.directory,
  name: line.name,
  age: line.activeAt === undefined ? undefined : relativeTime(line.activeAt, now),
  detail: <MergedLine line={line} />
})

const branchItem = (branch: LeftoverBranch, now: number): CheckItem => ({
  key: branch.name,
  name: branch.name,
  age: relativeTime(branch.committedAt, now),
  detail: <span className="text-muted-foreground">{branch.subject}</span>
})

/**
 * The confirmation's lists and its button: worktrees and old branches ticked (all at first), five
 * each then `N more`, a note on what happens, and `Retire N` / `Delete N` / `Clean up N`. It
 * retires the ticked worktrees one after another keeping their branches, then deletes their
 * branches and the ticked old ones in one call (one `git fetch`; the server deletes only what
 * GitHub has), toasts the outcome and reloads the launcher's list.
 */
function CleanupBody({
  project,
  worktrees,
  branches,
  phone,
  onDone,
  cancel
}: {
  readonly project: ProjectSummary
  readonly worktrees: ReadonlyArray<WorktreeLine>
  readonly branches: ReadonlyArray<LeftoverBranch>
  readonly phone: boolean
  readonly onDone: () => void
  readonly cancel: ReactNode
}) {
  const actions = useVltraActions()
  const launcher = useLauncher()
  const { now } = useVltra()
  const [untickedWorktrees, setUntickedWorktrees] = useState<ReadonlySet<string>>(() => new Set())
  const [untickedBranches, setUntickedBranches] = useState<ReadonlySet<string>>(() => new Set())
  const [pending, startTransition] = useTransition()
  const tickedWorktrees = worktrees.filter(line => !untickedWorktrees.has(line.directory))
  const tickedBranches = branches.filter(branch => !untickedBranches.has(branch.name))
  const total = tickedWorktrees.length + tickedBranches.length
  const both = worktrees.length > 0 && branches.length > 0
  const { projectID, directory } = project

  const run = () =>
    startTransition(async () => {
      const retired: Array<RetireOutcome> = []
      const freed: Array<string> = []

      // Retire names the OpenCode project (candidates are retirable only with one).
      const retiring =
        projectID === undefined ? [] : tickedWorktrees.map(line => ({ line, projectID }))

      // One after another: each removal is a git worktree operation in the same repository.
      for (const { line, projectID: id } of retiring) {
        const result = await settled(
          actions.retireWorktree({ projectID: id, directory: line.directory, keepBranch: true })
        )

        const failed = Predicate.isTagged(result, 'Error')
        const error = failed ? result.message : undefined

        retired.push({
          name: line.name,
          error,
          testDatabases: failed ? undefined : result.value.testDatabases
        })

        const branch = line.worktree?.branch

        if (error === undefined && branch !== undefined) freed.push(branch)
      }

      const names = [...freed, ...tickedBranches.map(branch => branch.name)]
      let outcomes: ReadonlyArray<BranchOutcome> = []
      let branchFailure: string | undefined

      if (names.length > 0 && directory !== undefined) {
        const result = await settled(
          actions.deleteBranches({
            repo: directory,
            branches: names.map(name => ({ kind: 'github', name }))
          })
        )

        if (Predicate.isTagged(result, 'Error')) branchFailure = result.message
        else outcomes = result.value.branches
      }

      report(retired, outcomes, branchFailure)
      launcher.reload()
      onDone()
    })

  return (
    <>
      <div
        className={cn(
          'border-hairline min-h-0 overflow-y-auto overscroll-contain',
          !phone && 'max-h-[50vh] border-t'
        )}
      >
        {worktrees.length === 0 ? null : (
          <CheckList
            label="Worktrees to retire"
            heading={both ? 'Worktrees' : undefined}
            items={worktrees.map(line => worktreeItem(line, now))}
            unticked={untickedWorktrees}
            onToggle={key => setUntickedWorktrees(toggled(untickedWorktrees, key))}
            phone={phone}
          />
        )}
        {branches.length === 0 ? null : (
          <CheckList
            label="Old branches to delete"
            heading={both ? 'Old branches' : undefined}
            items={branches.map(branch => branchItem(branch, now))}
            unticked={untickedBranches}
            onToggle={key => setUntickedBranches(toggled(untickedBranches, key))}
            phone={phone}
          />
        )}
      </div>
      <div
        className={cn(
          'text-muted-foreground rounded-md border p-3 text-[12.5px] leading-[1.45]',
          phone ? 'mx-4 my-3' : 'mt-1'
        )}
      >
        {cleanupNote(worktrees.length)}
        <div className={cn('mt-2.5 grid gap-2', phone ? 'grid-cols-1' : 'grid-cols-2')}>
          {phone ? null : cancel}
          <button
            type="button"
            disabled={pending || total === 0}
            onClick={run}
            className={cn(filledButton, phone ? 'h-11 text-sm' : 'h-[34px] text-[12.5px]')}
          >
            {pending
              ? 'Cleaning up…'
              : `${cleanupVerb(tickedWorktrees.length, tickedBranches.length)} ${total}`}
          </button>
        </div>
      </div>
      {phone ? cancel : null}
    </>
  )
}

/**
 * The Clean up box, only while the project has merged or closed worktrees or old branches: how
 * many (`cleanupHeadline`), and how many worktrees stay and why (`keptText`), when any; then
 * `Retire N…` / `Clean up N…` (desktop, a dialog) or a full-width `Clean up…` (phone, a bottom
 * sheet), only when there is anything to do.
 */
export function CleanupBox({
  project,
  phone
}: {
  readonly project: ProjectSummary
  readonly phone: boolean
}) {
  const [open, setOpen] = useState(false)
  const { stages, toRetire, oldBranches: branches } = project.counts
  const title = cleanupTitle(toRetire, branches)
  const total = toRetire + branches

  if (stages.merged === 0 && branches === 0) return null

  const summary = (
    <>
      <b className="text-foreground font-semibold">{cleanupHeadline(project.counts)}</b>
      {keptText(project.counts)}
    </>
  )

  if (phone) {
    return (
      <section
        aria-label="Clean up"
        className="text-muted-foreground mx-4 mt-3.5 rounded-md border p-3 text-[12.5px] leading-[1.45]"
      >
        <p>{summary}</p>
        {total === 0 ? null : (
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
                worktrees={cleanupCandidates(project)}
                branches={oldBranches(project)}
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
      {total === 0 ? null : (
        <button
          type="button"
          aria-haspopup="dialog"
          onClick={() => setOpen(true)}
          className={cn(outlineButton, 'h-[34px] shrink-0 px-3 text-[12.5px]')}
        >
          {branches === 0 ? 'Retire' : 'Clean up'} {total}…
        </button>
      )}
      <AlertDialog open={open} onOpenChange={setOpen}>
        <AlertDialogContent className="font-mono sm:max-w-md">
          <AlertDialogTitle className="text-base font-semibold">{title}</AlertDialogTitle>
          <AlertDialogDescription className="text-xs">
            {cleanupDescription(toRetire, branches)}
          </AlertDialogDescription>
          {open ? (
            <div className="flex min-h-0 flex-col">
              <CleanupBody
                project={project}
                worktrees={cleanupCandidates(project)}
                branches={oldBranches(project)}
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

/**
 * `Retire all N…` under a stage's rows (idle, in review: what Clean up leaves alone) when it holds
 * two or more worktrees Vltra can retire: the same confirmation as Clean up, those worktrees ticked,
 * no branches of its own. A branch goes after its worktree only if GitHub has its commits, so a
 * branch with work only here stays; a checkout with uncommitted changes is refused.
 */
export function RetireAll({
  project,
  stage,
  phone
}: {
  readonly project: ProjectSummary
  readonly stage: WorktreeStage
  readonly phone: boolean
}) {
  const [open, setOpen] = useState(false)
  const worktrees = stageLines(project, stage).filter(line => line.retirable)

  // Merged ones are Clean up's; in progress ones are busy.
  if ((stage !== 'idle' && stage !== 'review') || worktrees.length < 2) return null

  const title = retireAllTitle(stage, worktrees.length)

  const body = (cancel: ReactNode) => (
    <CleanupBody
      project={project}
      worktrees={worktrees}
      branches={[]}
      phone={phone}
      onDone={() => setOpen(false)}
      cancel={cancel}
    />
  )

  const trigger = (
    <button
      type="button"
      aria-haspopup="dialog"
      onClick={() => setOpen(true)}
      className={cn(
        outlineButton,
        phone ? 'mt-2 h-11 w-full text-[13px]' : 'mt-2 ml-auto h-[30px] px-3 text-xs'
      )}
    >
      Retire all {worktrees.length}…
    </button>
  )

  if (phone) {
    return (
      <>
        {trigger}
        <Sheet open={open} onOpenChange={setOpen}>
          <SheetContent>
            <SheetHeader>
              <SheetTitle>{title}</SheetTitle>
            </SheetHeader>
            {open
              ? body(
                  <SheetClose
                    className={cn(sheetRow, 'text-muted-foreground justify-center border-b-0')}
                  >
                    Cancel
                  </SheetClose>
                )
              : null}
          </SheetContent>
        </Sheet>
      </>
    )
  }

  return (
    <div className="flex">
      {trigger}
      <AlertDialog open={open} onOpenChange={setOpen}>
        <AlertDialogContent className="font-mono sm:max-w-md">
          <AlertDialogTitle className="text-base font-semibold">{title}</AlertDialogTitle>
          <AlertDialogDescription className="text-xs">
            {retireAllDescription(stage)}
          </AlertDialogDescription>
          {open ? (
            <div className="flex min-h-0 flex-col">
              {body(
                <AlertDialogCancel className="h-[34px] text-[12.5px] md:h-[34px] md:text-[12.5px]">
                  Cancel
                </AlertDialogCancel>
              )}
            </div>
          ) : null}
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
