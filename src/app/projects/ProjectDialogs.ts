import {
  checkFold,
  cleanupDescription,
  cleanupNote,
  cleanupTitle,
  deleteBlocker,
  localBranchesDescription,
  lossWarning,
  retireAllDescription,
  retireAllTitle
} from '#domain/ProjectActions'
import {
  cleanupCandidates,
  cleanupVerb,
  localBranches,
  oldBranches,
  stageLines
} from '#domain/ProjectsView'
import type { ProjectSummary, WorktreeLine } from '#domain/ProjectsView'
import { isWithin } from '#domain/Checkouts'
import { worktreeName } from '#domain/Palette'
import type { LeftoverBranch } from '#domain/Vltra'
import { plural, relativeTime } from '#domain/VltraFormat'
import type { View } from 'effect/ui'
import type { Html } from 'effect/ui/html'
import {
  AlertDialog,
  alertDescriptionClass,
  alertFooterClass,
  alertHeaderClass,
  alertTitleClass
} from '../kit/AlertDialog.ts'
import { buttonClass } from '../kit/Button.ts'
import { cn } from '../kit/ClassNames.ts'
import { Icon } from '../kit/Icon.ts'
import { Sheet, sheetRow } from '../kit/Sheet.ts'
import { ShellDef } from '../shell/ShellDef.ts'
import { ShellMessage } from '../shell/ShellModel.ts'
import type { ShellModel } from '../shell/ShellModel.ts'
import type { ShellState } from '../shell/ShellState.ts'
import { checkKey } from './ProjectsModel.ts'
import type { BranchCleanup, CheckList, ProjectDialog, ProjectsDialog } from './ProjectsModel.ts'
import { branchCount, selectedBranches } from './ProjectsState.ts'

// A project page's confirmations (the Next app's `retire-worktree.tsx`, `delete-project.tsx`,
// `project-cleanup.tsx`, `local-branches.tsx`, `check-list.tsx`): Retire one worktree, Delete
// project, Clean up, Retire all, the branches only on this machine; on the phone the `⋯` and the
// checklists as bottom sheets. One shows at a time (`projectDialog`).

type H = Html.H<ShellMessage>

type Kids = View.Input<ShellMessage>

/** The confirmations' main button: green for what loses nothing. */
const filledButton =
  'bg-attention border-attention text-background focus-visible:ring-ring/50 flex items-center justify-center gap-2 rounded-md border font-semibold outline-none focus-visible:ring-[3px] disabled:opacity-50'

/** Red for what cannot be undone (deleting commits that exist nowhere else). */
const destructiveButton =
  'bg-destructive border-destructive text-background focus-visible:ring-destructive/30 flex items-center justify-center gap-2 rounded-md border font-semibold outline-none focus-visible:ring-[3px] disabled:opacity-50'

/** The desktop dialog's Cancel beside the main button. */
const dialogCancelClass = buttonClass({
  variant: 'outline',
  className: 'h-[34px] text-[12.5px] md:h-[34px] md:text-[12.5px]'
})

/** One row of a checklist: what its checkbox stands for, name, age and a second line. */
type CheckItem = {
  readonly key: string
  readonly name: string
  readonly age: string | undefined
  readonly detail: Kids
}

/** A row's checkbox: a native checkbox (keyboard, screen readers) drawn as a 14px box. */
const CheckRow = (
  h: H,
  item: CheckItem,
  ticked: boolean,
  inset: boolean,
  key: string,
  pending: boolean
) =>
  h.li.key(item.key).children(
    h.label
      .class(
        cn(
          'border-hairline active:bg-accent/60 grid cursor-pointer grid-cols-[18px_minmax(0,1fr)_auto] items-center gap-x-2.5 gap-y-0.5 border-b py-2.5 text-xs leading-[1.2]',
          inset && 'px-4'
        )
      )
      .children(
        h.input
          .attrs({ type: 'checkbox', 'aria-label': item.name })
          .checked(ticked)
          .disabled(pending)
          .class('peer sr-only')
          .on('change', ShellMessage.ToggledProjectCheck({ key })),
        h.span
          .attr('aria-hidden', 'true')
          .class(
            cn(
              'peer-focus-visible:ring-ring/50 border-foreground flex size-3.5 items-center justify-center rounded-[2px] border peer-focus-visible:ring-[3px]',
              ticked && 'bg-foreground'
            )
          )
          .children(ticked && Icon(h, 'check', 'text-background size-3', 3)),
        h.span.class('truncate text-[13px] leading-[1.25] font-medium').children(item.name),
        h.span.class('text-muted-foreground text-right').children(item.age ?? null),
        h.span.class('col-start-2 col-end-4 truncate').children(item.detail)
      )
  )

/**
 * A list of checkbox rows, five then `N more · all ticked` (unfolding the rest); `unticked` holds
 * the keys left out, so every row comes ticked.
 */
const CheckListRows = (
  h: H,
  dialog: ProjectsDialog,
  options: {
    readonly list: CheckList
    readonly label: string
    readonly heading: string | undefined
    readonly items: ReadonlyArray<CheckItem>
    readonly phone: boolean
  }
) => {
  const { list, items, phone } = options
  const ticked = (item: CheckItem) => !dialog.unticked.has(checkKey(list, item.key))
  const shown = dialog.unfolded.has(list) ? items : items.slice(0, checkFold)
  const more = items.slice(shown.length)
  const moreTicked = more.filter(ticked).length

  return [
    options.heading !== undefined &&
      h.p
        .key(`${list}-heading`)
        .attr('aria-hidden', 'true')
        .class(
          cn(
            'border-hairline text-muted-foreground border-b pt-3 pb-1.5 text-[11px] tracking-wider uppercase',
            dialog.kind === 'allBranches' &&
              'bg-popover sticky top-0 z-10 font-semibold break-all normal-case',
            phone && 'px-4'
          )
        )
        .children(options.heading),
    h.ul
      .key(list)
      .attr('aria-label', options.label)
      .children(
        shown.map(item =>
          CheckRow(h, item, ticked(item), phone, checkKey(list, item.key), dialog.pending)
        ),
        more.length > 0 &&
          h.li.key('more').children(
            h.button
              .attr('type', 'button')
              .class(
                cn(
                  'border-hairline text-muted-foreground grid w-full grid-cols-[18px_1fr] items-center gap-x-2.5 border-b py-2.5 text-left text-xs outline-none',
                  phone && 'px-4'
                )
              )
              .on('click', ShellMessage.UnfoldedProjectChecks({ list }))
              .children(
                h.span.attr('aria-hidden', 'true').class('size-3.5 rounded-[2px] border'),
                `${more.length} more · ${moreTicked === more.length ? 'all ticked' : `${moreTicked} ticked`}`
              )
          )
      )
  ]
}

/** `merged #612`, `closed #540` (red), `open #7` or `no PR`, then `· pi` for a Pi-made one. */
const MergedLine = (h: H, line: WorktreeLine) => {
  const pr = line.worktree?.pr
  const byPi = line.worktree?.owner === 'other'

  const state =
    pr?.state === 'closed' || pr?.state === 'merged' || pr?.state === 'open' ? pr.state : 'no PR'

  const number = pr?.number

  return h.span
    .class(state === 'closed' ? 'text-destructive' : 'text-muted-foreground')
    .children(
      state,
      number === undefined ? null : ` #${number}`,
      byPi && h.span.class('text-muted-foreground').children(' · pi')
    )
}

const worktreeItem = (h: H, line: WorktreeLine, now: number): CheckItem => ({
  key: line.directory,
  name: line.name,
  age: line.activeAt === undefined ? undefined : relativeTime(line.activeAt, now),
  detail: MergedLine(h, line)
})

const oldBranchItem = (h: H, branch: LeftoverBranch, now: number): CheckItem => ({
  key: branch.name,
  name: branch.name,
  age: relativeTime(branch.committedAt, now),
  detail: h.span.class('text-muted-foreground').children(branch.subject)
})

/** `3 commits · fix the parser`: what the branch holds that is not anywhere else. */
const localBranchItem = (h: H, branch: LeftoverBranch, now: number): CheckItem => ({
  key: branch.name,
  name: branch.name,
  age: relativeTime(branch.committedAt, now),
  detail: h.span
    .class('text-muted-foreground')
    .children(
      branch.unique !== undefined &&
        h.span
          .class('text-foreground')
          .children(`${plural(branch.unique, 'commit', 'commits')} · `),
      branch.subject
    )
})

const scrollClass = (phone: boolean) =>
  cn(
    'border-hairline min-h-0 overflow-y-auto overscroll-contain',
    !phone && 'max-h-[50vh] border-t'
  )

const noteClass = (phone: boolean, warning: boolean) =>
  cn(
    'text-muted-foreground rounded-md border p-3 text-[12.5px] leading-[1.45]',
    warning && 'border-destructive/40',
    phone ? 'mx-4 my-3' : 'mt-1'
  )

type Checklist = {
  readonly title: string
  readonly description: string
  readonly lists: Kids
  readonly note: Kids
  readonly warning: boolean
  readonly action: string
  readonly running: string
  readonly ready: boolean
}

/** The scrolling lists, then the note and actions. */
const ChecklistBody = (
  h: H,
  dialog: ProjectsDialog,
  options: Checklist & { readonly phone: boolean; readonly cancel: Kids }
) => {
  const { phone } = options

  return [
    h.div
      .key('lists')
      .class(cn(scrollClass(phone), dialog.kind === 'allBranches' && 'scroll-pt-10'))
      .children(options.lists),
    h.div
      .key('note')
      .class(noteClass(phone, options.warning))
      .children(
        options.note,
        h.div.class(cn('mt-2.5 grid gap-2', phone ? 'grid-cols-1' : 'grid-cols-2')).children(
          !phone && options.cancel,
          h.button
            .attr('type', 'button')
            .disabled(dialog.pending || !options.ready)
            .class(
              cn(
                options.warning ? destructiveButton : filledButton,
                phone ? 'h-11 text-sm' : 'h-[34px] text-[12.5px]'
              )
            )
            .on('click', ShellMessage.ConfirmedProjectDialog())
            .children(dialog.pending ? options.running : options.action)
        )
      )
  ]
}

/** What a checklist confirmation shows: its title, the line under it, its lists and button. */
const checklistOf = (
  h: H,
  dialog: ProjectDialog,
  project: ProjectSummary,
  phone: boolean,
  now: number
) => {
  const ticked = (list: CheckList, key: string) => !dialog.unticked.has(checkKey(list, key))

  if (dialog.kind === 'local') {
    const branches = localBranches(project)
    const count = branches.filter(branch => ticked('branches', branch.name)).length

    return {
      title: `Delete ${plural(project.counts.localBranches, 'branch', 'branches')}`,
      description: localBranchesDescription,
      lists: CheckListRows(h, dialog, {
        list: 'branches',
        label: 'Branches to delete',
        heading: undefined,
        items: branches.map(branch => localBranchItem(h, branch, now)),
        phone
      }),
      note: h.span.class('text-destructive').children(lossWarning),
      warning: true,
      action: `Delete ${count}`,
      running: 'Deleting…',
      ready: count > 0
    }
  }

  const stage = dialog.stage ?? 'idle'

  const worktrees =
    dialog.kind === 'cleanup'
      ? cleanupCandidates(project)
      : stageLines(project, stage).filter(line => line.retirable)

  const branches = dialog.kind === 'cleanup' ? oldBranches(project) : []
  const both = worktrees.length > 0 && branches.length > 0
  const tickedWorktrees = worktrees.filter(line => ticked('worktrees', line.directory)).length
  const tickedBranches = branches.filter(branch => ticked('branches', branch.name)).length

  return {
    title:
      dialog.kind === 'cleanup'
        ? cleanupTitle(project.counts.toRetire, project.counts.oldBranches)
        : retireAllTitle(stage, worktrees.length),
    description:
      dialog.kind === 'cleanup'
        ? cleanupDescription(project.counts.toRetire, project.counts.oldBranches)
        : retireAllDescription(stage),
    lists: [
      ...(worktrees.length === 0
        ? []
        : CheckListRows(h, dialog, {
            list: 'worktrees',
            label: 'Worktrees to retire',
            heading: both ? 'Worktrees' : undefined,
            items: worktrees.map(line => worktreeItem(h, line, now)),
            phone
          })),
      ...(branches.length === 0
        ? []
        : CheckListRows(h, dialog, {
            list: 'branches',
            label: 'Old branches to delete',
            heading: both ? 'Old branches' : undefined,
            items: branches.map(branch => oldBranchItem(h, branch, now)),
            phone
          }))
    ],
    note: cleanupNote(worktrees.length),
    warning: false,
    action: `${cleanupVerb(tickedWorktrees, tickedBranches)} ${tickedWorktrees + tickedBranches}`,
    running: 'Cleaning up…',
    ready: tickedWorktrees + tickedBranches > 0
  }
}

const allBranchesChecklist = (h: H, dialog: BranchCleanup, phone: boolean, now: number) => {
  const count = branchCount(selectedBranches(dialog))

  return {
    title: cleanupTitle(0, branchCount(dialog.groups)),
    description: `${plural(dialog.groups.length, 'project', 'projects')}. Untick any branch to keep it.`,
    lists: dialog.groups.map(({ repo, name, branches }) =>
      h.div.key(repo).children(
        CheckListRows(h, dialog, {
          list: `repo:${repo}`,
          label: `Old branches in ${name}`,
          heading: `${name} · ${branches.length}`,
          items: branches.map(branch => oldBranchItem(h, branch, now)),
          phone
        })
      )
    ),
    note: 'Vltra deletes a local branch only if GitHub still has its commits. Remote branches and worktrees stay.',
    warning: false,
    action: `Delete ${count}`,
    running: 'Deleting…',
    ready: count > 0
  }
}

/** A checklist confirmation: a dialog on the desktop, a bottom sheet on the phone. */
const ChecklistDialog = (h: H, dialog: ProjectsDialog, phone: boolean, shown: Checklist) => {
  const body = (cancel: Kids) => ChecklistBody(h, dialog, { ...shown, phone, cancel })

  if (phone) {
    return Sheet(h, {
      key: `sheet-${dialog.kind}`,
      open: true,
      title: shown.title,
      cancel: true,
      onRequestedClose: ShellMessage.RequestedCloseProjectDialog(),
      children: body(null)
    })
  }

  return AlertDialog(h, {
    key: `dialog-${dialog.kind}`,
    open: true,
    className: 'sm:max-w-md',
    onRequestedClose: ShellMessage.RequestedCloseProjectDialog(),
    view: parts => [
      parts.title(h.h2).class('text-base font-semibold').children(shown.title),
      parts
        .description(h.p)
        .class(cn(alertDescriptionClass, 'text-xs'))
        .children(shown.description),
      h.div
        .class('flex min-h-0 flex-col')
        .children(body(parts.close(h.button).class(dialogCancelClass).children('Cancel')))
    ]
  })
}

/** A question with a list of what happens, then Keep it and the red action. */
const QuestionDialog = (
  h: H,
  dialog: ProjectDialog,
  options: {
    readonly title: string
    readonly points: Kids
    readonly action: string
    readonly running: string
  }
) =>
  AlertDialog(h, {
    key: `dialog-${dialog.kind}`,
    open: true,
    onRequestedClose: ShellMessage.RequestedCloseProjectDialog(),
    view: parts => [
      h.div
        .class(alertHeaderClass)
        .children(
          parts.title(h.h2).class(alertTitleClass).children(options.title),
          parts
            .description(h.p)
            .class(alertDescriptionClass)
            .children(h.ul.class('list-disc space-y-1 pl-4 text-left').children(options.points))
        ),
      h.div.class(alertFooterClass).children(
        parts
          .close(h.button)
          .class(buttonClass({ variant: 'outline' }))
          .children('Keep it'),
        h.button
          .attr('type', 'button')
          .disabled(dialog.pending)
          .class(buttonClass({ variant: 'destructive' }))
          .on('click', ShellMessage.ConfirmedProjectDialog())
          .children(dialog.pending ? options.running : options.action)
      )
    ]
  })

/** Retire one worktree: what happens to it, its branch, its containers and its sessions. */
const RetireDialog = (h: H, dialog: ProjectDialog, project: ProjectSummary, state: ShellState) => {
  const worktree = project.worktrees.find(line => line.directory === dialog.directory)?.worktree

  if (worktree === undefined) return null

  const rows = state.view === undefined ? [] : Array.from(state.view.rows.values())
  const sessions = rows.filter(row => isWithin(row.directory, worktree.directory)).length
  const path = h.span.class('break-all').children(worktree.directory)

  return QuestionDialog(h, dialog, {
    title: `Retire ${worktreeName(worktree)}?`,
    action: 'Retire',
    running: 'Retiring…',
    points: [
      h.li
        .key('how')
        .children(
          ...(worktree.owner === 'dotfiles'
            ? [
                'OpenCode removes the worktree at ',
                path,
                ' through the dotfiles plugin (worktree-manage): database leases are released and the checkout is removed, never forced.'
              ]
            : [
                'Vltra retires the Pi worktree at ',
                path,
                ' with worktree-manage: database leases are released and the checkout is removed, never forced; refused while a Herdr workspace, pane or agent is there.'
              ])
        ),
      h.li
        .key('branch')
        .children(
          worktree.branch === undefined
            ? 'No branch is checked out there.'
            : `The branch ${worktree.branch} is deleted if GitHub has its commits (an origin branch or a PR), checked again now; otherwise it is kept.`
        ),
      h.li
        .key('docker')
        .children(
          'Its Docker containers and named volumes are removed: those labelled dev.checkout for this checkout (its dev and test databases), and o-o and yolk-sdk test:pg containers.'
        ),
      h.li.key('dirty').children('Refused if the checkout has uncommitted or untracked changes.'),
      h.li
        .key('sessions')
        .children(
          sessions === 0
            ? 'No sessions ran there.'
            : `${plural(sessions, 'session', 'sessions')} there ${sessions === 1 ? 'becomes' : 'become'} “folder deleted” (done).`
        )
    ]
  })
}

/** Delete project: every session there removed in OpenCode, for good; files stay. */
const DeleteDialog = (h: H, dialog: ProjectDialog, project: ProjectSummary) =>
  QuestionDialog(h, dialog, {
    title: `Delete ${project.name}?`,
    action: 'Delete',
    running: 'Deleting…',
    points: [
      h.li
        .key('sessions')
        .children(
          `OpenCode deletes ${project.other ? 'every session outside a repository' : 'the project’s sessions'} (${plural(project.rows.length, 'session', 'sessions')}, with their messages and subagents) for good. This cannot be undone.`
        ),
      h.li.key('files').children('Files, folders, worktrees and branches stay as they are.')
    ]
  })

/** The phone's `⋯`: a sheet with Open in Agents, Delete project, Cancel. */
const MenuSheet = (h: H, project: ProjectSummary) => {
  const blocker = deleteBlocker(project)

  return Sheet(h, {
    key: 'sheet-menu',
    open: true,
    title: project.name,
    cancel: true,
    onRequestedClose: ShellMessage.RequestedCloseProjectDialog(),
    children: [
      h.nav
        .attr('aria-label', 'Project actions')
        .class('flex flex-col')
        .children(
          h.button
            .attr('type', 'button')
            .disabled(!project.filed)
            .class(cn(sheetRow, 'disabled:opacity-50'))
            .on('click', ShellMessage.PickedProjectMenu({ value: 'agents' }))
            .children('Open in Agents'),
          h.button
            .attr('type', 'button')
            .disabled(blocker !== undefined)
            .class(cn(sheetRow, 'disabled:opacity-50'))
            .on('click', ShellMessage.PickedProjectMenu({ value: 'delete' }))
            .children(
              'Delete project…',
              blocker !== undefined &&
                h.span.class('text-muted-foreground text-xs').children(blocker)
            )
        )
    ]
  })
}

/** Settings → Maintenance uses the same checklist and deletion flow as a project. */
export const BranchCleanupDialog = ShellDef.fragment((h, model: ShellModel, now: number) => {
  const dialog = model.projectDialog

  return (
    dialog?.kind === 'allBranches' &&
    ChecklistDialog(h, dialog, model.phone, allBranchesChecklist(h, dialog, model.phone, now))
  )
})

/** The confirmation (or the phone's menu) that shows on `project`'s page, if any. */
export const ProjectDialogs = ShellDef.fragment(
  (h, model: ShellModel, state: ShellState, project: ProjectSummary, now: number) => {
    const dialog = model.projectDialog

    if (dialog === null || dialog.kind === 'allBranches' || dialog.project !== project.id)
      return null

    switch (dialog.kind) {
      case 'menu':
        return model.phone && MenuSheet(h, project)
      case 'delete':
        return DeleteDialog(h, dialog, project)
      case 'retire':
        return RetireDialog(h, dialog, project, state)
      case 'cleanup':
      case 'retireAll':
      case 'local':
        return ChecklistDialog(
          h,
          dialog,
          model.phone,
          checklistOf(h, dialog, project, model.phone, now)
        )
    }
  }
)
