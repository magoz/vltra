'use client'

import { Predicate } from 'effect'
import { useId, useMemo, useState, useTransition } from 'react'
import { toast } from 'sonner'
import { settled, useVltraActions } from '@/app/vltra-actions'
import { useVltra } from '@/app/vltra-context'
import { plural } from '@/app/vltra-format'
import { useLauncher } from '@/app/launcher-context'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { busySessions, isWithin } from '@/lib/data/vltra/checkouts'
import { worktreeName } from '@/lib/data/vltra/palette'
import type { LauncherWorktree, RetiredWorktree, TestDatabases } from '@/lib/data/vltra/types'

/** Why Retire is disabled: sessions there still work or wait on me. */
export const busyReason = (count: number) =>
  `${count} ${count === 1 ? 'session there is' : 'sessions there are'} working or blocked`

/**
 * `test database removed`, `2 test databases and volume kept: Docker could not remove it`, ...
 */
export const testDatabasesText = (testDatabases: TestDatabases): string => {
  switch (testDatabases.outcome) {
    case 'removed':
      return `${testDatabasesCount(testDatabases.count, testDatabases.volumes)} removed`
    case 'kept':
      return `${testDatabasesCount(testDatabases.count, testDatabases.volumes)} kept: ${testDatabases.reason}`
    case 'unchecked':
      return `test databases not checked: ${testDatabases.reason}`
  }
}

const testDatabasesCount = (count: number, volumes = 0) =>
  [
    ...(count === 0 ? [] : [count === 1 ? 'test database' : `${count} test databases`]),
    ...(volumes === 0 ? [] : [volumes === 1 ? 'volume' : `${volumes} volumes`])
  ].join(' and ')

/**
 * The toast after a retirement: `Retired feat/x`, then what became of its branch (deleted, or kept
 * and why: `branch kept: 3 commits only on this machine`) and its test databases (`test database
 * removed`, `test databases not checked: Docker unreachable`).
 */
export const retiredText = (name: string, retired: RetiredWorktree): string => {
  const { branch, testDatabases } = retired

  const head =
    branch === undefined
      ? `Retired ${name}`
      : branch.outcome === 'deleted'
        ? `Retired ${name} and deleted its branch`
        : `Retired ${name}; branch kept: ${branch.reason}`

  return testDatabases === undefined ? head : `${head}; ${testDatabasesText(testDatabases)}`
}

/**
 * Retire for a worktree on a branch, Vltra/OpenCode (dotfiles-owned) or Pi-made: disabled with the
 * reason while any session there is working or blocked; otherwise a confirmation that says what
 * happens, then `retireWorktree` (OpenCode `worktree.remove`, or worktree-manage for Pi's; never
 * forced; its branch deleted when GitHub has its commits, its test databases removed) with a toast.
 */
export function RetireWorktree({
  projectID,
  worktree
}: {
  readonly projectID: string
  readonly worktree: LauncherWorktree
}) {
  const actions = useVltraActions()
  const launcher = useLauncher()
  const { view } = useVltra()
  const [open, setOpen] = useState(false)
  const [pending, startTransition] = useTransition()
  const reasonID = useId()
  const rows = useMemo(() => Array.from(view.rows.values()), [view])
  const busy = busySessions(rows, worktree.directory).length
  const sessions = rows.filter(row => isWithin(row.directory, worktree.directory)).length
  const name = worktreeName(worktree)

  if (busy > 0) {
    return (
      <span className="flex items-center gap-1.5">
        <span id={reasonID} className="text-muted-foreground" title={busyReason(busy)}>
          <span aria-hidden="true">busy</span>
          <span className="sr-only">{busyReason(busy)}</span>
        </span>
        <Button variant="outline" size="sm" disabled aria-describedby={reasonID}>
          Retire
        </Button>
      </span>
    )
  }

  const retire = () =>
    startTransition(async () => {
      const result = await settled(
        actions.retireWorktree({ projectID, directory: worktree.directory })
      )

      setOpen(false)

      if (Predicate.isTagged(result, 'Error')) {
        toast.error(`Could not retire ${name}: ${result.message}`)

        return
      }

      toast.success(retiredText(name, result.value))
      launcher.reload()
    })

  return (
    <AlertDialog open={open} onOpenChange={setOpen}>
      <AlertDialogTrigger render={<Button variant="outline" size="sm" />}>
        Retire
      </AlertDialogTrigger>
      <AlertDialogContent className="font-mono">
        <AlertDialogHeader>
          <AlertDialogTitle>Retire {name}?</AlertDialogTitle>
          <AlertDialogDescription render={<div />}>
            <ul className="list-disc space-y-1 pl-4 text-left">
              <li>
                {worktree.owner === 'dotfiles' ? (
                  <>
                    OpenCode removes the worktree at{' '}
                    <span className="break-all">{worktree.directory}</span> through the dotfiles
                    plugin (worktree-manage): database leases are released and the checkout is
                    removed, never forced.
                  </>
                ) : (
                  <>
                    Vltra retires the Pi worktree at{' '}
                    <span className="break-all">{worktree.directory}</span> with worktree-manage:
                    database leases are released and the checkout is removed, never forced; refused
                    while a Herdr workspace, pane or agent is there.
                  </>
                )}
              </li>
              <li>
                {worktree.branch === undefined
                  ? 'No branch is checked out there.'
                  : `The branch ${worktree.branch} is deleted if GitHub has its commits (an origin branch or a PR), checked again now; otherwise it is kept.`}
              </li>
              <li>
                Its Docker containers and named volumes are removed: those labelled dev.checkout for
                this checkout (its dev and test databases), and o-o and yolk-sdk test:pg containers.
              </li>
              <li>Refused if the checkout has uncommitted or untracked changes.</li>
              <li>
                {sessions === 0
                  ? 'No sessions ran there.'
                  : `${plural(sessions, 'session', 'sessions')} there ${sessions === 1 ? 'becomes' : 'become'} “folder deleted” (done).`}
              </li>
            </ul>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Keep it</AlertDialogCancel>
          <AlertDialogAction variant="destructive" disabled={pending} onClick={retire}>
            {pending ? 'Retiring…' : 'Retire'}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
