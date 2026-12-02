'use client'

import { Predicate } from 'effect'
import { useTransition } from 'react'
import { toast } from 'sonner'
import { settled, useVltraActions } from '@/app/vltra-actions'
import { plural } from '@/app/vltra-format'
import { busyReason } from '@/app/retire-worktree'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle
} from '@/components/ui/alert-dialog'
import { busyStates } from '@/lib/data/vltra/checkouts'
import type { ProjectSummary } from '@/lib/data/vltra/projects-view'

/**
 * Why a project cannot be deleted, if it cannot: it has no sessions to delete, or some are
 * working or blocked.
 */
export const deleteBlocker = (project: ProjectSummary): string | undefined => {
  if (!project.filed) return 'No sessions to delete'

  const busy = project.rows.filter(item => busyStates.includes(item.row.state)).length

  return busy === 0 ? undefined : busyReason(busy)
}

/**
 * Delete for a project page's `⋯` (`deleteBlocker` keeps the item disabled while it cannot): a
 * confirmation, then `deleteProject` (every session there removed in OpenCode for good) with a
 * toast. The project leaves the list as the deletions stream in, unless it is a checkout on the
 * host.
 */
export function DeleteProjectDialog({
  project,
  open,
  onOpenChange
}: {
  readonly project: ProjectSummary
  readonly open: boolean
  readonly onOpenChange: (open: boolean) => void
}) {
  const actions = useVltraActions()
  const [pending, startTransition] = useTransition()
  const sessions = project.rows.length

  const remove = () =>
    startTransition(async () => {
      const result = await settled(actions.deleteProject({ project: project.id }))

      onOpenChange(false)

      if (Predicate.isTagged(result, 'Error')) {
        toast.error(`Could not delete ${project.name}: ${result.message}`)

        return
      }

      toast.success(`Deleted ${project.name}`)
    })

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent className="font-mono">
        <AlertDialogHeader>
          <AlertDialogTitle>Delete {project.name}?</AlertDialogTitle>
          <AlertDialogDescription render={<div />}>
            <ul className="list-disc space-y-1 pl-4 text-left">
              <li>
                OpenCode deletes{' '}
                {project.other ? 'every session outside a repository' : 'the project’s sessions'} (
                {plural(sessions, 'session', 'sessions')}, with their messages and subagents) for
                good. This cannot be undone.
              </li>
              <li>Files, folders, worktrees and branches stay as they are.</li>
            </ul>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Keep it</AlertDialogCancel>
          <AlertDialogAction variant="destructive" disabled={pending} onClick={remove}>
            {pending ? 'Deleting…' : 'Delete'}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
