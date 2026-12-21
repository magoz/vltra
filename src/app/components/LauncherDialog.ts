import { branchToName } from '#domain/Branch'
import { paletteItems, placeDirectory, placeName, worktreeName } from '#domain/Palette'
import type { PaletteItem } from '#domain/Palette'
import { LauncherList } from '#domain/Vltra'
import type { LauncherRepo, SessionTally, WorktreeOwner } from '#domain/Vltra'
import { relativeTime } from '#domain/VltraFormat'
import { Option, Predicate, Schema } from 'effect'
import { Command, Subscription } from 'effect/ui'
import { Html, HtmlCommand } from 'effect/ui/html'
import { Dialog } from 'effect/ui/kit'
import { buttonClass } from '../kit/Button.ts'
import { cn } from '../kit/ClassNames.ts'
import { FocusOnMount } from '../kit/Focus.ts'
import {
  LaunchWorktree,
  LauncherDialogEvents,
  LauncherDialogMessage,
  LauncherRequest,
  StartSession,
  Suggestion,
  suggestionFor,
  waitForPause
} from '../launches/Launcher.ts'
import { currentItem, PhoneForm, PhoneList, PhoneSearch, phoneItems } from './LauncherPhone.ts'
import { PrBadge } from './PrBadge.ts'
import { ScrollIntoView } from './ScrollIntoView.ts'

// The launcher on the desktop (DESIGN.md "Launcher and worktrees", the Next app's
// `launcher-dialog.tsx` and `launcher-actions.ts`): a palette over the repositories on the host
// and their worktrees, then the new-worktree form.

const LauncherDialogModel = Schema.Struct({
  /** The form's repository, while on it. */
  repo: Schema.NullOr(Schema.String),
  query: Schema.String,
  cursor: Schema.Number,
  /** The row whose session is starting (one at a time). */
  starting: Schema.NullOr(Schema.String),
  task: Schema.String,
  /** The branch as typed by hand (no more suggestions), if it was. */
  typed: Schema.NullOr(Schema.String),
  paused: Schema.Boolean,
  suggestion: Schema.NullOr(Suggestion),
  pending: Schema.Boolean,
  error: Schema.NullOr(Schema.String),
  // The phone's screen (`LauncherPhone.ts`): the tapped row, and the repositories unfolded.
  selected: Schema.NullOr(Schema.String),
  unfolded: Schema.ReadonlySet(Schema.String),
  showAll: Schema.ReadonlySet(Schema.String)
})

type LauncherDialogModel = typeof LauncherDialogModel.Type

/** The rows the pick step shows for the model's query. */
const itemsOf = (list: LauncherList | null, query: string) =>
  paletteItems(list?.entries ?? [], query)

/** The highlighted row: the cursor held to the rows. */
const highlightedOf = (items: ReadonlyArray<PaletteItem>, cursor: number) =>
  Math.max(0, Math.min(cursor, items.length - 1))

const reposOf = (list: LauncherList | null): ReadonlyArray<LauncherRepo> =>
  list?.entries.flatMap(entry => (entry.kind === 'repo' ? [entry] : [])) ?? []

/** The form's state for its task and branch fields. */
const formOf = (model: LauncherDialogModel) => {
  const wanted = model.task.trim()

  const suggested =
    model.typed === null && model.suggestion?.task === wanted ? model.suggestion : null

  const branch = model.typed ?? suggested?.branch ?? ''
  const valid = Option.isSome(branchToName(branch))

  return {
    wanted,
    branch,
    valid,
    suggesting: model.typed === null && wanted !== '' && suggested === null,
    suggested,
    // Without a hand-edited branch, Create waits for the suggestion (asking at once if needed).
    ready: wanted !== '' && (model.typed === null || valid)
  }
}

const foldsOf = (model: LauncherDialogModel) => ({
  unfolded: model.unfolded,
  showAll: model.showAll
})

/** The phone's selected row (`LauncherPhone.ts`). */
const phoneCurrent = (list: LauncherList | null, model: LauncherDialogModel) =>
  currentItem(phoneItems(list, model.query, foldsOf(model)), model.selected)

const toggled = (set: ReadonlySet<string>, value: string): ReadonlySet<string> =>
  set.has(value) ? new Set([...set].filter(item => item !== value)) : new Set([...set, value])

const startSession = (item: PaletteItem) =>
  StartSession.make({ directory: placeDirectory(item), place: placeName(item) })

/** `2 need you · 1 working`, zeros left out (need you in green). */
const Tally = <M>(h: Html.H<M>, sessions: SessionTally) => {
  const needMe = sessions.blocked + sessions.finished

  return [
    needMe > 0 &&
      h.span
        .key('need')
        .class('text-attention')
        .children(`${needMe} ${needMe === 1 ? 'needs you' : 'need you'}`),
    sessions.working > 0 && h.span.key('working').children(`${sessions.working} working`)
  ]
}

/** `pi` or `detached` for a worktree Vltra does not own (nothing for the dotfiles' own). */
const OwnerBadge = <M>(h: Html.H<M>, owner: WorktreeOwner, branch: string | undefined) =>
  owner === 'dotfiles'
    ? null
    : branch === undefined
      ? h.span
          .attr('title', 'Detached checkout, not managed by Vltra')
          .class('text-muted-foreground')
          .children('detached')
      : h.span
          .attr('title', 'Pi/Herdr worktree (no dotfiles marker)')
          .class('text-muted-foreground')
          .children('pi')

/** A row: the repository (bold), or `└ branch` under it (`repo · ` once filtered), its facts. */
const Row = <M>(h: Html.H<M>, item: PaletteItem, now: number, grouped: boolean) => {
  const at = item.kind === 'repo' ? item.entry.lastActivity : item.worktree.activeAt
  const sessions = item.kind === 'repo' ? item.entry.sessions : item.worktree.sessions

  return [
    item.kind === 'repo'
      ? h.span.class('min-w-0 font-semibold break-all').children(item.entry.name)
      : h.span
          .class('min-w-0 pl-4 break-all')
          .children(
            h.span.attr('aria-hidden', 'true').class('text-muted-foreground').children('└ '),
            !grouped && h.span.class('text-muted-foreground').children(`${item.entry.name} · `),
            worktreeName(item.worktree)
          ),
    h.span
      .class('text-muted-foreground ml-auto flex shrink-0 items-baseline gap-x-2.5 text-xs')
      .children(
        item.kind === 'worktree' && OwnerBadge(h, item.worktree.owner, item.worktree.branch),
        item.kind === 'worktree' && PrBadge(h, { pr: item.worktree.pr }),
        item.kind === 'repo' && item.entry.kind === 'folder' && h.span.children('folder'),
        ...Tally(h, sessions),
        at !== undefined && h.span.children(relativeTime(at, now))
      )
  ]
}

const inputClass =
  'border-input placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-ring/50 aria-invalid:border-destructive h-10 w-full min-w-0 rounded-md border bg-transparent px-3 text-base transition-colors outline-none focus-visible:ring-[3px] disabled:pointer-events-none disabled:opacity-50 md:h-8 md:text-sm'

const textareaClass =
  'border-input placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-ring/50 aria-invalid:border-destructive min-h-20 w-full min-w-0 rounded-md border bg-transparent px-3 py-2 text-base transition-colors outline-none focus-visible:ring-[3px] disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 md:text-sm'

const popupClass =
  'bg-popover text-popover-foreground fixed z-50 flex flex-col border font-mono text-sm outline-none transition-opacity duration-100 data-starting-style:opacity-0 data-ending-style:opacity-0 max-lg:inset-0 max-lg:pb-[env(safe-area-inset-bottom)] lg:top-[12vh] lg:left-1/2 lg:max-h-[70vh] lg:w-[40rem] lg:-translate-x-1/2'

/** The phone's: the whole screen, the page's ground, under the status bar. */
const phonePopupClass =
  'bg-background text-popover-foreground fixed inset-0 z-50 flex flex-col font-mono text-sm outline-none transition-opacity duration-100 data-starting-style:opacity-0 data-ending-style:opacity-0 pt-[env(safe-area-inset-top)]'

const backdropClass =
  'fixed inset-0 isolate z-50 bg-black/40 transition-opacity duration-100 data-starting-style:opacity-0 data-ending-style:opacity-0'

const actionClass =
  'hover:text-foreground flex min-w-0 items-baseline gap-2 text-left disabled:opacity-50 max-lg:py-2'

/**
 * The launcher (DESIGN.md "Launcher and worktrees"): a palette over the repositories on the host
 * and their worktrees, most recent agent activity first. Type to filter, `↑`/`↓` (or `j`/`k` from
 * the list) to move; a click moves the highlight, hovering does not. The bar under the list shows
 * what the highlighted row starts: `Enter` a new empty session there, `Shift+Enter` a new worktree
 * in its repository: a task, a branch suggested 600 ms after typing stops (until edited by hand),
 * Create (`Enter`; `Shift+Enter` a new line). `Escape` closes. The shell opens the session started,
 * and waits for a launch's.
 */
export const LauncherDialog = Html.component({
  name: 'LauncherDialog',
  props: Schema.Struct({
    list: Schema.NullOr(LauncherList),
    request: LauncherRequest,
    now: Schema.Number,
    /** The phone's full-screen screen (`LauncherPhone.ts`) instead of the palette. */
    phone: Schema.Boolean
  }),
  model: LauncherDialogModel,
  message: LauncherDialogMessage,
  events: LauncherDialogEvents,
  restore: false
}).make({
  init: $ => ({
    repo: Predicate.isTagged($.props.request, 'NewWorktree') ? $.props.request.repo : null,
    query: '',
    cursor: 0,
    starting: null,
    task: '',
    typed: null,
    paused: false,
    suggestion: null,
    pending: false,
    error: null,
    selected: null,
    unfolded: new Set(),
    showAll: new Set()
  }),
  update: {
    // Android's back on the phone's form returns to the list; on the list it closes.
    RequestedCloseDialog: ($, { reason }) =>
      $.props.phone && $.model.repo !== null && reason === 'close-watcher'
        ? $.evolve(backToList($.model))
        : $.emit(LauncherDialogEvents.RequestedClose()),
    TypedQuery: ($, { text }) => $.evolve({ query: text, cursor: 0, selected: null }),
    ClickedRow: ($, { index }) => $.evolve({ cursor: index }),
    PressedKey: ($, { key, shift, editable }) => {
      const model = $.model

      if (model.repo !== null) return model

      const items = itemsOf($.props.list, model.query)
      const index = highlightedOf(items, model.cursor)
      const current = items[index]
      const typing = editable

      if (key === 'ArrowDown' || (!typing && key === 'j')) {
        return $.evolve({ cursor: Math.max(0, Math.min(index + 1, items.length - 1)) })
      }

      if (key === 'ArrowUp' || (!typing && key === 'k')) {
        return $.evolve({ cursor: Math.max(0, index - 1) })
      }

      if (key !== 'Enter' || current === undefined) return model

      if (!shift) {
        return model.starting === null
          ? $.evolve({ starting: current.key }).run(startSession(current))
          : model
      }

      return current.entry.kind === 'repo' ? $.evolve({ repo: current.entry.directory }) : model
    },
    ClickedNewSession: $ => {
      const items = itemsOf($.props.list, $.model.query)
      const current = items[highlightedOf(items, $.model.cursor)]

      return current === undefined || $.model.starting !== null
        ? $.model
        : $.evolve({ starting: current.key }).run(startSession(current))
    },
    ClickedNewWorktree: ($, { repo }) => $.evolve({ repo }),
    StartedSession: ($, { sessionID, place }) =>
      $.evolve({ starting: null }).emit(LauncherDialogEvents.StartedSession({ sessionID, place })),
    FailedSession: ($, { message }) =>
      $.evolve({ starting: null }).emit(LauncherDialogEvents.FailedSession({ message })),
    ClickedBack: $ => $.evolve(backToList($.model)),
    TypedTask: ($, { text }) =>
      $.model.pending
        ? $.model
        : $.evolve({
            task: text,
            paused: $.model.paused && text.trim() === $.model.task.trim()
          }),
    PausedTyping: ($, { task }) =>
      task === $.model.task.trim() ? $.evolve({ paused: true }) : $.model,
    TypedBranch: ($, { text }) => ($.model.pending ? $.model : $.evolve({ typed: text })),
    SuggestedBranch: ($, { task, branch, source }) => {
      const { repo, pending } = $.model
      const form = formOf($.model)

      if (repo === null || !form.suggesting || form.wanted !== task) return $.model

      const step = $.evolve({ suggestion: { task, branch, source } })

      return pending ? step.run(LaunchWorktree.make({ repoDir: repo, task, branch })) : step
    },
    SubmittedWorktree: $ => {
      const { repo, pending } = $.model
      const form = formOf($.model)

      if (pending || !form.ready || repo === null) return $.model

      const step = $.evolve({ pending: true, error: null })

      return form.suggesting
        ? step
        : step.run(
            LaunchWorktree.make({
              repoDir: repo,
              task: form.wanted,
              branch: form.branch
            })
          )
    },
    Launched: ($, { launchID, branch }) =>
      $.evolve({ pending: false }).emit(LauncherDialogEvents.Launched({ launchID, branch })),
    FailedLaunch: ($, { message }) => $.evolve({ pending: false, error: message }),
    SelectedPhoneRow: ($, { key }) => $.evolve({ selected: key }),
    ToggledFold: ($, { directory }) => {
      const model = $.model
      const current = phoneCurrent($.props.list, model)

      // Folding the selected worktree away selects its repository instead.
      const folded = current?.kind === 'worktree' && current.entry.directory === directory

      return $.evolve({
        unfolded: toggled(model.unfolded, directory),
        selected: folded ? directory : model.selected
      })
    },
    ShowedAllWorktrees: ($, { directory }) =>
      $.evolve({ showAll: new Set([...$.model.showAll, directory]) }),
    ClickedPhoneNewSession: $ => {
      const model = $.model
      const current = phoneCurrent($.props.list, model)

      return current === undefined || model.starting !== null
        ? model
        : $.evolve({ starting: current.key }).run(startSession(current))
    },
    PressedSearchEnter: $ =>
      $.set($.model).run(HtmlCommand.blur(PhoneSearch, () => undefined).pipe(Command.asNoop))
  },
  subscriptions: ({ model }) => {
    const form = formOf(model)

    if (model.repo === null || !form.suggesting) return []

    // Create skips the debounce but keeps an in-flight suggestion for the same task.
    return [
      model.paused || model.pending
        ? Subscription.make('suggest', form.wanted, suggestionFor)
        : Subscription.make('pause', form.wanted, waitForPause)
    ]
  },
  view: (h, model) => {
    const { list, now, phone } = h.props
    const repo = reposOf(list).find(item => item.directory === model.repo)

    return Dialog(h, {
      props: { open: true },
      onEmit: {
        RequestedOpen: () => undefined,
        RequestedClose: ({ reason }) => LauncherDialogMessage.RequestedCloseDialog({ reason }),
        Settled: () => undefined
      },
      view: dialog =>
        h.div.class('contents').children(
          dialog.portal(h.div)?.children(
            dialog.backdrop(h.div)?.class(backdropClass),
            phone
              ? dialog
                  .popup(h.div)
                  .attr('aria-label', 'Launcher')
                  .class(phonePopupClass)
                  .children(
                    // The list stays under the form (hidden), as it was left.
                    PhoneList(h, dialog, {
                      list,
                      now,
                      query: model.query,
                      selected: model.selected,
                      folds: foldsOf(model),
                      starting: model.starting,
                      hidden: repo !== undefined
                    }),
                    repo !== undefined && PhoneForm(h, dialog, repo, phoneFormOf(model))
                  )
              : dialog
                  .popup(h.div)
                  .attr('aria-label', 'Launcher')
                  .class(popupClass)
                  .on(
                    'keydown',
                    ({ key, shift, editable, composing }) => {
                      if (model.repo !== null) {
                        return key === 'Enter' && !shift && !composing
                          ? LauncherDialogMessage.SubmittedWorktree()
                          : undefined
                      }

                      return key === 'ArrowDown' ||
                        key === 'ArrowUp' ||
                        key === 'Enter' ||
                        (!editable && (key === 'j' || key === 'k'))
                        ? LauncherDialogMessage.PressedKey({ key, shift, editable })
                        : undefined
                    },
                    { preventDefault: true }
                  )
                  .children(
                    model.repo === null
                      ? PickStep(h, dialog, model, list, now)
                      : NewStep(
                          h,
                          dialog,
                          model,
                          reposOf(list).find(repo => repo.directory === model.repo)
                        )
                  )
          )
        )
    })
  }
})

type Parts = Parameters<Parameters<typeof Dialog>[1]['view']>[0]

type H = Html.H<LauncherDialogMessage>

/** The phone form's fields. */
const phoneFormOf = (model: LauncherDialogModel) => {
  const form = formOf(model)

  return {
    task: model.task,
    branch: form.branch,
    valid: form.valid,
    suggesting: form.suggesting,
    suggested: form.suggested !== null,
    ready: form.ready,
    pending: model.pending,
    error: model.error
  }
}

/** Back cancels a pending suggestion, never a launch already sent. */
const backToList = (model: LauncherDialogModel) => ({
  repo: null,
  error: null,
  pending: model.pending && !formOf(model).suggesting
})

/** The first step: pick a repository, worktree or plain folder. */
const PickStep = (
  h: H,
  dialog: Parts,
  model: LauncherDialogModel,
  list: LauncherList | null,
  now: number
) => {
  const items = itemsOf(list, model.query)
  const index = highlightedOf(items, model.cursor)
  const current = items[index]
  const entries = list?.entries ?? []
  const repo = current?.entry.kind === 'repo' ? current.entry : undefined

  return h.div.class('flex min-h-0 flex-1 flex-col').children(
    dialog.title(h.h2).class('sr-only').children('Start a session or a worktree'),
    h.div.class('flex items-center gap-2 border-b px-3 py-2').children(
      dialog
        .initialFocus(h.input)
        .attrs({
          placeholder: 'Find a repo or worktree…',
          'aria-label': 'Filter repositories and worktrees',
          'aria-controls': 'launcher-list',
          'aria-activedescendant': current === undefined ? undefined : `launcher-row-${index}`
        })
        .value(model.query)
        .class(cn(inputClass, 'border-0 px-0 shadow-none focus-visible:ring-0'))
        .on('input', ({ value }) => LauncherDialogMessage.TypedQuery({ text: value })),
      dialog
        .close(h.button)
        .class(buttonClass({ variant: 'ghost', size: 'sm', className: 'lg:hidden' }))
        .children('Close')
    ),
    list === null
      ? h.p
          .class('text-muted-foreground px-3 py-6 text-center text-xs')
          .children('Loading repositories…')
      : entries.length === 0
        ? h.p
            .class('text-muted-foreground px-3 py-6 text-center text-xs')
            .children('Nothing under the launcher roots.')
        : items.length === 0
          ? h.p.class('text-muted-foreground px-3 py-6 text-center text-xs').children('No matches.')
          : h.ul
              .attrs({
                id: 'launcher-list',
                role: 'listbox',
                'aria-label': 'Repositories and worktrees',
                tabindex: '0'
              })
              .class('min-h-0 flex-1 overflow-y-auto py-1 outline-none')
              .children(
                items.map((item, position) => {
                  const row = h.li
                    .key(item.key)
                    .attrs({
                      id: `launcher-row-${position}`,
                      role: 'option',
                      'aria-selected': position === index ? 'true' : 'false',
                      'data-kind': item.kind
                    })
                    .class(
                      'aria-selected:bg-accent flex cursor-pointer flex-wrap items-baseline gap-x-3 gap-y-0.5 px-3 py-1.5'
                    )
                    .on('click', LauncherDialogMessage.ClickedRow({ index: position }))

                  return (position === index ? row.onMount(ScrollIntoView({})) : row).children(
                    Row(h, item, now, model.query.trim() === '')
                  )
                })
              ),
    current !== undefined &&
      h.div
        .class(
          'text-muted-foreground flex shrink-0 flex-wrap items-baseline gap-x-5 gap-y-1 border-t px-3 py-1.5 text-xs max-lg:flex-col max-lg:items-stretch'
        )
        .children(
          h.button
            .attrs({ type: 'button', tabindex: '-1', 'aria-keyshortcuts': 'Enter' })
            .disabled(model.starting === current.key)
            .class(cn(actionClass, 'text-attention'))
            .on('click', LauncherDialogMessage.ClickedNewSession())
            .children(
              h.kbd
                .attr('aria-hidden', 'true')
                .class('text-foreground font-mono max-lg:hidden')
                .children('↵'),
              h.span
                .class('truncate')
                .children(
                  model.starting === current.key
                    ? 'Starting…'
                    : `New session in ${placeName(current)}`
                )
            ),
          repo !== undefined &&
            h.button
              .attrs({ type: 'button', tabindex: '-1', 'aria-keyshortcuts': 'Shift+Enter' })
              .disabled(model.starting === current.key)
              .class(actionClass)
              .on('click', LauncherDialogMessage.ClickedNewWorktree({ repo: repo.directory }))
              .children(
                h.kbd
                  .attr('aria-hidden', 'true')
                  .class('text-foreground font-mono max-lg:hidden')
                  .children('⇧↵'),
                h.span.class('truncate').children(`New worktree in ${repo.name}…`)
              ),
          h.span
            .class('ml-auto shrink-0 max-lg:hidden')
            .children(
              h.kbd.class('text-foreground').children('↑ ↓'),
              ' move · ',
              h.kbd.class('text-foreground').children('esc'),
              ' close'
            )
        )
  )
}

/** The second step: describe the task, take (or edit) the suggested branch, create. */
const NewStep = (
  h: H,
  dialog: Parts,
  model: LauncherDialogModel,
  entry: LauncherRepo | undefined
) => {
  const form = formOf(model)

  const hint = form.suggesting
    ? 'suggesting…'
    : form.suggested !== null
      ? form.suggested.source === 'model'
        ? 'suggested'
        : 'suggested (from the task)'
      : undefined

  return h.form
    .class('flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3')
    .on('submit', LauncherDialogMessage.SubmittedWorktree())
    .children(
      h.div.class('flex items-baseline justify-between gap-3').children(
        dialog
          .title(h.h2)
          .class('text-sm font-semibold')
          .children(`New worktree in ${entry?.name ?? model.repo ?? ''}`),
        h.button
          .attr('type', 'button')
          .class(buttonClass({ variant: 'ghost', size: 'sm' }))
          .on('click', LauncherDialogMessage.ClickedBack())
          .children('← Repos')
      ),
      h.label.class('flex flex-col gap-1').children(
        h.span.class('text-muted-foreground text-xs').children('Task'),
        dialog
          .initialFocus(h.textarea)
          .attrs({ placeholder: 'What should the agent do?', rows: '5', 'aria-label': 'Task' })
          .value(model.task)
          .disabled(model.pending)
          .class(textareaClass)
          .onMount(FocusOnMount({}))
          .on('input', ({ value }) => LauncherDialogMessage.TypedTask({ text: value }))
      ),
      h.label.class('flex flex-col gap-1').children(
        h.span
          .class('text-muted-foreground flex items-baseline justify-between text-xs')
          .children(
            h.span.children('Branch'),
            hint !== undefined && h.span.attr('aria-live', 'polite').children(hint)
          ),
        h.input
          .attrs({
            placeholder: 'feat/short-name',
            'aria-label': 'Branch',
            'aria-invalid': form.branch !== '' && !form.valid ? 'true' : undefined,
            spellcheck: 'false',
            autocapitalize: 'off',
            autocorrect: 'off'
          })
          .value(form.branch)
          .disabled(model.pending)
          .class(inputClass)
          .on('input', ({ value }) => LauncherDialogMessage.TypedBranch({ text: value })),
        form.branch !== '' &&
          !form.valid &&
          h.span
            .class('text-destructive text-xs')
            .children('type/short-name: letters, digits, . _ - (no -- or spaces)')
      ),
      model.error !== null &&
        h.p
          .attr('role', 'alert')
          .class('text-destructive text-xs break-words')
          .children(model.error),
      h.div.class('flex items-center justify-between gap-3').children(
        h.span
          .class('text-muted-foreground text-xs max-lg:hidden')
          .children(
            h.kbd.class('text-foreground').children('↵'),
            ' create · ',
            h.kbd.class('text-foreground').children('⇧↵'),
            ' new line'
          ),
        h.button
          .attr('type', 'submit')
          .disabled(model.pending || !form.ready)
          .class(buttonClass({}))
          .children(model.pending ? 'Creating…' : 'Create')
      )
    )
}
