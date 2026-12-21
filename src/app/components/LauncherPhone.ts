import {
  foldedWorktrees,
  matchedCharacters,
  paletteItems,
  placeTarget,
  worktreeName
} from '#domain/Palette'
import type { PaletteItem } from '#domain/Palette'
import type {
  LauncherEntry,
  LauncherList,
  LauncherRepo,
  LauncherWorktree,
  SessionTally
} from '#domain/Vltra'
import { relativeTime } from '#domain/VltraFormat'
import type { View } from 'effect/ui'
import { Html } from 'effect/ui/html'
import type { Dialog } from 'effect/ui/kit'
import { cn } from '../kit/ClassNames.ts'
import { FocusOnMount } from '../kit/Focus.ts'
import { Icon } from '../kit/Icon.ts'
import { LauncherDialogMessage } from '../launches/Launcher.ts'
import { labelClass } from './MeterCells.ts'

// The launcher on the phone (DESIGN.md "Launcher and worktrees", the Next app's
// `launcher-phone.tsx`), a screen of its own instead of the desktop palette: one row per repository
// or folder with its worktrees folded under it, a dock above the thumb with the selected row's two
// actions, a flat list while searching, and the new-worktree form. `LauncherDialog` holds the state
// (the search, the selection, the folds, the form) and draws these views when `phone`.

/** Worktrees an unfolded repository shows before `N more · show`. */
export const foldedCount = 10

/** Which repositories show their worktrees, and which show all of them. */
export type Folds = {
  readonly unfolded: ReadonlySet<string>
  readonly showAll: ReadonlySet<string>
}

/** An unfolded repository's worktrees on show: busy ones first, ten unless all were asked for. */
export const shownWorktrees = (entry: LauncherEntry, folds: Folds) => {
  if (!folds.unfolded.has(entry.directory)) return { shown: [], more: 0 }

  const worktrees = foldedWorktrees(entry.worktrees)
  const shown = folds.showAll.has(entry.directory) ? worktrees : worktrees.slice(0, foldedCount)

  return { shown, more: worktrees.length - shown.length }
}

/** The rows the list shows, in order (what can be selected): the matches while searching. */
export const phoneItems = (
  list: LauncherList | null,
  query: string,
  folds: Folds
): ReadonlyArray<PaletteItem> => {
  const entries = list?.entries ?? []

  if (query.trim() !== '') return paletteItems(entries, query)

  return entries.flatMap((entry): ReadonlyArray<PaletteItem> => [
    { kind: 'repo', key: entry.directory, entry },
    ...shownWorktrees(entry, folds).shown.map((worktree): PaletteItem => ({
      kind: 'worktree',
      key: worktree.directory,
      entry,
      worktree
    }))
  ])
}

/** The selected row: the tapped one while it is listed, else the first. */
export const currentItem = (items: ReadonlyArray<PaletteItem>, selected: string | null) =>
  items.find(item => item.key === selected) ?? items[0]

type Parts = Parameters<Parameters<typeof Dialog>[1]['view']>[0]

type H = Html.H<LauncherDialogMessage>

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

const emptyClass = 'text-muted-foreground px-4 py-6 text-center text-xs'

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
const PartsLine = (h: H, parts: ReadonlyArray<Part>) =>
  parts.map((item, index) =>
    h.span
      .key(item.text)
      .children(
        index === 0 ? null : ' · ',
        h.span.class(item.green ? 'text-attention' : '').children(item.text)
      )
  )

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
const Marked = (h: H, text: string, marked: ReadonlyArray<number>) =>
  markedRuns(text, marked).map((run, index) =>
    run.marked
      ? h.mark
          .key(`${index}`)
          .class('text-attention bg-transparent underline underline-offset-3')
          .children(run.text)
      : h.span.key(`${index}`).children(run.text)
  )

/** The 52px header: back (a chevron) and the title. */
const ScreenHeader = (
  h: H,
  dialog: Parts,
  options: {
    readonly backLabel: string
    readonly onBack: LauncherDialogMessage | 'close'
    readonly title: View.Children<LauncherDialogMessage, never>
  }
) => {
  const button = h.button.attrs({ type: 'button', 'aria-label': options.backLabel })

  return h.div
    .class('flex h-13 shrink-0 items-center gap-1.5 pr-4 pl-2')
    .children(
      (options.onBack === 'close' ? dialog.close(button) : button.on('click', options.onBack))
        .class(
          'focus-visible:ring-ring/50 active:bg-accent/60 flex size-10 shrink-0 items-center justify-center rounded-md outline-none focus-visible:ring-[3px]'
        )
        .children(Icon(h, 'chevronLeft', 'size-4.5', 1.6)),
      dialog
        .title(h.h2)
        .class('min-w-0 flex-1 truncate text-base leading-none font-semibold')
        .children(options.title)
    )
}

/** The dock under the list or the form: popover ground, a hairline on top, above the gesture bar. */
const Dock = (h: H, children: View.Children<LauncherDialogMessage, never>) =>
  h.div
    .class(
      'bg-popover shrink-0 border-t px-4 pt-2.5 pb-[calc(0.75rem+env(safe-area-inset-bottom))]'
    )
    .children(children)

/** A repository or folder row: name, what is going on there, and its count or branch right. */
const EntryRow = (
  h: H,
  entry: LauncherEntry,
  options: { readonly selected: boolean; readonly unfolded: boolean; readonly now: number }
) => {
  const count = entry.worktrees.length

  const meta = [
    ...part(needYouText(entry.sessions), true),
    ...part(workingText(entry.sessions)),
    ...part(
      entry.lastActivity === undefined ? undefined : relativeTime(entry.lastActivity, options.now)
    )
  ]

  // The whole row selects (its padding and the box right too); the radio is its keyboard and
  // screen reader face, its click reaching the row.
  return h.li
    .key(entry.directory)
    .attrs({
      'data-key': entry.directory,
      'data-selected': String(options.selected),
      'data-kind': 'repo'
    })
    .class(
      cn(selectable, 'grid min-h-15 grid-cols-[1fr_auto] items-center gap-3 py-2.5 pr-4 pl-3.5')
    )
    .on('click', LauncherDialogMessage.SelectedPhoneRow({ key: entry.directory }))
    .children(
      h.button
        .attrs({
          type: 'button',
          role: 'radio',
          'aria-checked': options.selected ? 'true' : 'false'
        })
        .class('flex min-w-0 flex-col gap-1 text-left outline-none')
        .children(
          h.span.class('truncate text-[15px] leading-[1.2] font-semibold').children(entry.name),
          meta.length > 0 &&
            h.span
              .class('text-muted-foreground truncate text-xs leading-[1.2]')
              .children(PartsLine(h, meta))
        ),
      entry.kind === 'folder'
        ? h.span.class(sideBox).children('folder')
        : count === 0
          ? h.span.class(sideBox).children(entry.branch ?? 'detached')
          : // Unfolding is not choosing the repository: the button's click is its own.
            h.button
              .attrs({
                type: 'button',
                'aria-expanded': options.unfolded ? 'true' : 'false',
                'aria-label': `${count} worktrees in ${entry.name}`
              })
              .class(
                cn(
                  sideBox,
                  'focus-visible:ring-ring/50 active:bg-accent/60 outline-none focus-visible:ring-[3px]'
                )
              )
              .on('click', LauncherDialogMessage.ToggledFold({ directory: entry.directory }))
              .children(
                h.span.class('tabular-nums').children(String(count)),
                Icon(h, options.unfolded ? 'chevronUp' : 'chevronDown', 'size-3.5', 1.7)
              )
    )
}

/** An unfolded worktree: `└ branch`, its age, then its state line. */
const WorktreeRow = (h: H, worktree: LauncherWorktree, selected: boolean, now: number) => {
  const parts = worktreeParts(worktree)

  return h.li
    .key(worktree.directory)
    .attrs({
      'data-key': worktree.directory,
      'data-selected': String(selected),
      'data-kind': 'worktree'
    })
    .class(selectable)
    .children(
      h.button
        .attrs({ type: 'button', role: 'radio', 'aria-checked': selected ? 'true' : 'false' })
        .class(
          'grid min-h-12 w-full grid-cols-[14px_1fr_auto] items-center gap-x-2 gap-y-0.5 py-2 pr-4 pl-7 text-left outline-none'
        )
        .on('click', LauncherDialogMessage.SelectedPhoneRow({ key: worktree.directory }))
        .children(
          h.span
            .attr('aria-hidden', 'true')
            .class('text-muted-foreground text-[13px] leading-none')
            .children('└'),
          h.span
            .class('truncate text-[13.5px] leading-[1.25] font-medium')
            .children(worktreeName(worktree)),
          h.span
            .class('text-muted-foreground text-right text-[11.5px] leading-none')
            .children(worktree.activeAt === undefined ? '' : relativeTime(worktree.activeAt, now)),
          parts.length > 0 &&
            h.span
              .class(
                'text-muted-foreground col-start-2 col-end-4 truncate text-[11.5px] leading-[1.2]'
              )
              .children(PartsLine(h, parts))
        )
    )
}

/** A search match: muted above, the name with the match marked, the age right. */
const ResultRow = (
  h: H,
  item: PaletteItem,
  options: { readonly query: string; readonly selected: boolean; readonly now: number }
) => {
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

  const inName = matchedCharacters(options.query, name)

  const inAbove =
    inName === undefined && item.kind === 'worktree'
      ? matchedCharacters(options.query, above)
      : undefined

  return h.li
    .key(item.key)
    .attrs({
      'data-key': item.key,
      'data-selected': String(options.selected),
      'data-kind': item.kind
    })
    .class(selectable)
    .children(
      h.button
        .attrs({
          type: 'button',
          role: 'radio',
          'aria-checked': options.selected ? 'true' : 'false'
        })
        .class(
          'grid min-h-14 w-full grid-cols-[1fr_auto] gap-x-2.5 gap-y-[3px] py-2.5 pr-4 pl-3.5 text-left outline-none'
        )
        .on('click', LauncherDialogMessage.SelectedPhoneRow({ key: item.key }))
        .children(
          h.span
            .class('text-muted-foreground truncate text-[11.5px] leading-[1.2]')
            .children(Marked(h, above, inAbove ?? [])),
          h.span
            .class(
              'text-muted-foreground col-start-2 row-span-2 self-center text-[11.5px] leading-none'
            )
            .children(at === undefined ? '' : relativeTime(at, options.now)),
          h.span
            .class('col-start-1 truncate text-sm leading-[1.25] font-medium')
            .children(Marked(h, name, inName ?? []))
        )
    )
}

/** The list's rows with nothing typed: every entry, unfolded repositories' worktrees under them. */
const EntryRows = (
  h: H,
  entries: ReadonlyArray<LauncherEntry>,
  folds: Folds,
  current: string | undefined,
  now: number
) =>
  entries.flatMap(entry => {
    const { shown, more } = shownWorktrees(entry, folds)

    return [
      EntryRow(h, entry, {
        selected: current === entry.directory,
        unfolded: folds.unfolded.has(entry.directory),
        now
      }),
      ...shown.map(worktree => WorktreeRow(h, worktree, current === worktree.directory, now)),
      more > 0 &&
        h.li
          .key(`${entry.directory} more`)
          .class('border-hairline border-b')
          .children(
            h.button
              .attr('type', 'button')
              .class('text-muted-foreground w-full py-3 pr-4 pl-11 text-left text-xs outline-none')
              .on('click', LauncherDialogMessage.ShowedAllWorktrees({ directory: entry.directory }))
              .children(`${more} more · show`)
          )
    ]
  })

/** The search field, which `PressedSearchEnter` blurs (Enter only puts the keyboard away). */
export const PhoneSearch = Html.ref('LauncherPhoneSearch', 'input')

/**
 * The list: search (never focused on its own: no keyboard until asked), then the repositories
 * (or, with a query, the flat matches), the selected row driving the dock. Back closes. `hidden`
 * under the form, so returning finds it as it was left.
 */
export const PhoneList = (
  h: H,
  dialog: Parts,
  options: {
    readonly list: LauncherList | null
    readonly now: number
    readonly query: string
    readonly selected: string | null
    readonly folds: Folds
    readonly starting: string | null
    readonly hidden: boolean
  }
) => {
  const { list, now, query, folds, starting } = options
  const entries = list?.entries ?? []
  const searching = query.trim() !== ''
  const items = phoneItems(list, query, folds)
  const current = currentItem(items, options.selected)
  const repo = current?.entry.kind === 'repo' ? current.entry : undefined

  return h.div
    .key('list')
    .attr('hidden', options.hidden ? '' : undefined)
    .class('flex min-h-0 flex-1 flex-col')
    .children(
      options.hidden
        ? h.span.class('sr-only').children('New session')
        : ScreenHeader(h, dialog, { backLabel: 'Close', onBack: 'close', title: ['New session'] }),
      h.label
        .class(
          'border-border focus-within:border-foreground mx-4 mb-2 flex h-11 shrink-0 items-center gap-2.5 rounded-md border px-3'
        )
        .children(
          Icon(h, 'search', 'text-muted-foreground size-4', 1.7),
          h.input
            .ref(PhoneSearch)
            .attrs({
              placeholder: 'Find a repo or worktree',
              'aria-label': 'Find a repo or worktree',
              enterkeyhint: 'done',
              autocapitalize: 'off',
              autocorrect: 'off',
              spellcheck: 'false'
            })
            .value(query)
            .class(
              'placeholder:text-muted-foreground min-w-0 flex-1 bg-transparent text-sm outline-none'
            )
            .on('input', ({ value }) => LauncherDialogMessage.TypedQuery({ text: value }))
            .on(
              'keydown',
              ({ key }) =>
                key === 'Enter' ? LauncherDialogMessage.PressedSearchEnter() : undefined,
              { preventDefault: true }
            )
        ),
      h.div
        .class('border-hairline min-h-0 flex-1 overflow-y-auto overscroll-contain border-t')
        .children(
          list === null
            ? h.p.class(emptyClass).children('Loading repositories…')
            : entries.length === 0
              ? h.p.class(emptyClass).children('Nothing under the launcher roots.')
              : items.length === 0
                ? h.p.class(emptyClass).children('No matches.')
                : h.ul
                    .attrs({
                      role: 'radiogroup',
                      'aria-label': searching ? 'Matches' : 'Repositories'
                    })
                    .children(
                      searching
                        ? items.map(item =>
                            ResultRow(h, item, { query, selected: item.key === current?.key, now })
                          )
                        : EntryRows(h, entries, folds, current?.key, now)
                    )
        ),
      current !== undefined &&
        Dock(h, [
          h.p
            .class('mb-2.5 flex items-baseline justify-between gap-4')
            .children(
              h.span.class(labelClass).children('In'),
              h.span
                .class('min-w-0 truncate text-xs font-medium tracking-[0.04em]')
                .children(placeTarget(current))
            ),
          h.div.class('grid grid-cols-2 gap-2').children(
            h.button
              .attr('type', 'button')
              .disabled(starting !== null)
              .class(filledButton)
              .on('click', LauncherDialogMessage.ClickedPhoneNewSession())
              .children(
                Icon(h, 'plus', 'size-4', 1.8),
                starting === current.key ? 'Starting…' : 'New session'
              ),
            // Disabled, not hidden, for a plain folder: the dock keeps its shape as the selection
            // moves.
            h.button
              .attrs({
                type: 'button',
                title: repo === undefined ? 'A plain folder has no worktrees' : undefined
              })
              .disabled(repo === undefined || starting !== null)
              .class(cn(dockButton, 'border-border text-foreground font-medium'))
              .on(
                'click',
                LauncherDialogMessage.ClickedNewWorktree({ repo: repo?.directory ?? '' })
              )
              .children('New worktree…')
          )
        ])
    )
}

/** The form's fields as `LauncherDialog` reads them (`formOf`). */
export type PhoneFormState = {
  readonly task: string
  readonly branch: string
  readonly valid: boolean
  readonly suggesting: boolean
  readonly suggested: boolean
  readonly ready: boolean
  readonly pending: boolean
  readonly error: string | null
}

/**
 * The new-worktree form: the task (large, focused), the branch (suggested until edited), what
 * happens next, and Create in the dock. Enter in the task is a new line. Back returns to the list,
 * the task kept (it lives in the dialog's Model).
 */
export const PhoneForm = (h: H, dialog: Parts, entry: LauncherRepo, form: PhoneFormState) => {
  const invalid = form.branch !== '' && !form.valid

  return h.form
    .key('form')
    .class('flex min-h-0 flex-1 flex-col')
    .on('submit', LauncherDialogMessage.SubmittedWorktree())
    .children(
      ScreenHeader(h, dialog, {
        backLabel: 'Back to the list',
        onBack: LauncherDialogMessage.ClickedBack(),
        title: [
          'New worktree ',
          h.small.class('text-muted-foreground text-xs font-normal').children(`in ${entry.name}`)
        ]
      }),
      h.div.class('min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pt-1.5 pb-4').children(
        h.label.class('block').children(
          h.span.class(cn(labelClass, 'mt-3.5 mb-2 block')).children('Task'),
          dialog
            .initialFocus(h.textarea)
            .attrs({ placeholder: 'What should the agent do?', 'aria-label': 'Task' })
            .value(form.task)
            .disabled(form.pending)
            .class(
              'border-border focus:border-foreground placeholder:text-muted-foreground block min-h-[210px] w-full resize-none rounded-md border bg-transparent p-3 text-sm leading-[1.5] outline-none'
            )
            .onMount(FocusOnMount({}))
            .on('input', ({ value }) => LauncherDialogMessage.TypedTask({ text: value }))
        ),
        h.label.class('block').children(
          h.span.class(cn(labelClass, 'mt-3.5 mb-2 block')).children('Branch'),
          h.span
            .class(
              cn(
                'border-border focus-within:border-foreground flex h-11 items-center gap-3 rounded-md border px-3',
                invalid && 'border-destructive focus-within:border-destructive'
              )
            )
            .children(
              h.input
                .attrs({
                  placeholder: 'feat/short-name',
                  'aria-label': 'Branch',
                  'aria-invalid': invalid ? 'true' : 'false',
                  enterkeyhint: 'go',
                  spellcheck: 'false',
                  autocapitalize: 'off',
                  autocorrect: 'off'
                })
                .value(form.branch)
                .disabled(form.pending)
                .class(
                  'placeholder:text-muted-foreground min-w-0 flex-1 bg-transparent text-[13.5px] outline-none'
                )
                .on('input', ({ value }) => LauncherDialogMessage.TypedBranch({ text: value })),
              h.span
                .attr('aria-live', 'polite')
                .class('shrink-0 text-[10.5px] font-medium tracking-[0.08em] uppercase')
                .children(
                  form.suggesting
                    ? h.span.class('text-muted-foreground').children('suggesting…')
                    : form.suggested && h.span.class('text-attention').children('suggested')
                )
            )
        ),
        invalid &&
          h.p
            .class('text-destructive mt-2 text-xs')
            .children('type/short-name: letters, digits, . _ - (no -- or spaces)'),
        h.p
          .class('text-muted-foreground mt-3 text-xs leading-[1.5]')
          .children(
            "Branches from origin's default branch, provisions the worktree, then starts a session there with the task. It opens when ready."
          ),
        form.error !== null &&
          h.p
            .attr('role', 'alert')
            .class('text-destructive mt-3 text-xs break-words')
            .children(form.error)
      ),
      Dock(h, [
        h.button
          .attr('type', 'submit')
          .disabled(form.pending || !form.ready)
          .class(cn(filledButton, 'w-full'))
          .children(form.pending ? 'Creating…' : 'Create worktree')
      ])
    )
}
