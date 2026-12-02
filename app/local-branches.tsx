'use client'

import { Predicate } from 'effect'
import { useState, useTransition } from 'react'
import type { ReactNode } from 'react'
import { toast } from 'sonner'
import { CheckList, destructiveButton, outlineButton, toggled } from '@/app/check-list'
import type { CheckItem } from '@/app/check-list'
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
import { localBranches } from '@/lib/data/vltra/projects-view'
import type { ProjectSummary } from '@/lib/data/vltra/projects-view'
import type { LeftoverBranch } from '@/lib/data/vltra/types'
import { cn } from '@/lib/utils'

// Branches only on this machine (DESIGN.md "Launcher and worktrees" → Branches): leftover local
// branches whose commits are on no origin branch and in no PR, so deleting one loses its work.
// Clean up never touches them; this box deletes them on their own, after a confirmation that
// lists each with what it holds, every one ticked, with a red button. The server deletes a branch
// only while its tip is still the one listed here.

/** What deleting loses, said in the confirmation. */
export const lossWarning =
  'Their commits exist nowhere else; Git drops them for good after about two weeks.'

/** `3 commits · fix the parser`: what the branch holds that is not anywhere else. */
function BranchDetail({ branch }: { readonly branch: LeftoverBranch }) {
  return (
    <span className="text-muted-foreground">
      {branch.unique === undefined ? null : (
        <span className="text-foreground">{plural(branch.unique, 'commit', 'commits')} · </span>
      )}
      {branch.subject}
    </span>
  )
}

const branchItem = (branch: LeftoverBranch, now: number): CheckItem => ({
  key: branch.name,
  name: branch.name,
  age: relativeTime(branch.committedAt, now),
  detail: <BranchDetail branch={branch} />
})

/**
 * The confirmation's list and Delete: branches ticked (all at first), five then `N more`, the
 * warning, and `Delete N` in red, which sends each ticked branch with the tip shown, toasts the
 * outcome (each branch kept with why) and reloads the launcher's list.
 */
function LocalBranchesBody({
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
  const { now } = useVltra()
  const branches = localBranches(project)
  const [unticked, setUnticked] = useState<ReadonlySet<string>>(() => new Set())
  const [pending, startTransition] = useTransition()
  const ticked = branches.filter(branch => !unticked.has(branch.name))
  const { directory } = project

  const remove = () =>
    startTransition(async () => {
      if (directory === undefined) return

      const result = await settled(
        actions.deleteBranches({
          repo: directory,
          branches: ticked.map(branch => ({ kind: 'local', name: branch.name, tip: branch.tip }))
        })
      )

      if (Predicate.isTagged(result, 'Error')) {
        toast.error(`Could not delete branches: ${result.message}`)
      } else {
        const outcomes = result.value.branches
        const deleted = outcomes.filter(outcome => outcome.outcome === 'deleted').length

        const kept = outcomes.flatMap(outcome =>
          outcome.outcome === 'kept' ? [`${outcome.name} (${outcome.reason})`] : []
        )

        if (kept.length === 0) toast.success(`Deleted ${plural(deleted, 'branch', 'branches')}`)
        else toast.error(`Deleted ${deleted} of ${outcomes.length}; kept ${kept.join(', ')}`)
      }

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
        <CheckList
          label="Branches to delete"
          items={branches.map(branch => branchItem(branch, now))}
          unticked={unticked}
          onToggle={key => setUnticked(toggled(unticked, key))}
          phone={phone}
        />
      </div>
      <div
        className={cn(
          'border-destructive/40 text-muted-foreground rounded-md border p-3 text-[12.5px] leading-[1.45]',
          phone ? 'mx-4 my-3' : 'mt-1'
        )}
      >
        <span className="text-destructive">{lossWarning}</span>
        <div className={cn('mt-2.5 grid gap-2', phone ? 'grid-cols-1' : 'grid-cols-2')}>
          {phone ? null : cancel}
          <button
            type="button"
            disabled={pending || ticked.length === 0}
            onClick={remove}
            className={cn(destructiveButton, phone ? 'h-11 text-sm' : 'h-[34px] text-[12.5px]')}
          >
            {pending ? 'Deleting…' : `Delete ${ticked.length}`}
          </button>
        </div>
      </div>
      {phone ? cancel : null}
    </>
  )
}

/**
 * The only-local box, only while the project has such branches: `14 branches only on this
 * machine.`, then `Delete 14…` (desktop, a dialog) or a full-width `Delete…` (phone, a bottom
 * sheet).
 */
export function LocalBranchesBox({
  project,
  phone
}: {
  readonly project: ProjectSummary
  readonly phone: boolean
}) {
  const [open, setOpen] = useState(false)
  const count = project.counts.localBranches
  const title = `Delete ${plural(count, 'branch', 'branches')}`

  const description =
    'No worktree; their commits are on no GitHub branch or PR. Untick any to keep.'

  if (count === 0 || project.directory === undefined) return null

  const summary = (
    <b className="text-foreground font-semibold">
      {plural(count, 'branch', 'branches')} only on this machine.
    </b>
  )

  if (phone) {
    return (
      <section
        aria-label="Only on this machine"
        className="text-muted-foreground mx-4 mt-3.5 rounded-md border p-3 text-[12.5px] leading-[1.45]"
      >
        <p>{summary}</p>
        <button
          type="button"
          aria-haspopup="dialog"
          onClick={() => setOpen(true)}
          className={cn(outlineButton, 'text-foreground mt-2.5 h-11 w-full text-[13px]')}
        >
          Delete…
        </button>
        <Sheet open={open} onOpenChange={setOpen}>
          <SheetContent>
            <SheetHeader>
              <SheetTitle>{title}</SheetTitle>
            </SheetHeader>
            {open ? (
              <LocalBranchesBody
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
      aria-label="Only on this machine"
      className="mt-3 flex items-center gap-3.5 rounded-md border px-3.5 py-3 text-[12.5px] leading-[1.45]"
    >
      <p className="text-muted-foreground flex-1">{summary}</p>
      <button
        type="button"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
        className={cn(outlineButton, 'h-[34px] shrink-0 px-3 text-[12.5px]')}
      >
        Delete {count}…
      </button>
      <AlertDialog open={open} onOpenChange={setOpen}>
        <AlertDialogContent className="font-mono sm:max-w-md">
          <AlertDialogTitle className="text-base font-semibold">{title}</AlertDialogTitle>
          <AlertDialogDescription className="text-xs">{description}</AlertDialogDescription>
          {open ? (
            <div className="flex min-h-0 flex-col">
              <LocalBranchesBody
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
