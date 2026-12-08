import { worktreeAt } from '#domain/Checkouts'
import { sessionTitle } from '#domain/VltraFormat'
import { SnoozeDialogLazy } from '../Pages.ts'
import { SessionPanel } from '../sessions/components/SessionPanel.ts'
import { ShellDef } from './ShellDef.ts'
import { ShellMessage } from './ShellModel.ts'
import type { ShellModel } from './ShellModel.ts'
import { doneOtherThan } from './ShellState.ts'
import type { ShellState } from './ShellState.ts'

/**
 * The open session's panel (`?session=`), as every tab shows it: its chat, its toolbar's (or the
 * phone's bar's) actions going through the shell. Kept at one place in the tree across sessions,
 * so a new session moves the one chat frame.
 */
export const OpenSessionPanel = ShellDef.fragment(
  (h, model: ShellModel, state: ShellState, sessionID: string, now: number) => {
    const item = state.selectedItem

    return SessionPanel(h, {
      props: {
        sessionID,
        item: item ?? null,
        pr:
          item?.worktree === undefined
            ? null
            : (worktreeAt(state.launcherList, item.row.directory)?.pr ?? null),
        listed: state.view === undefined ? [] : Array.from(state.view.rows.keys()),
        done: state.view === undefined ? [] : doneOtherThan(state.view, sessionID),
        keys: {
          keymap: state.keymap,
          installed: model.appWindow.standalone || model.appWindow.overlay,
          mac: h.props.mac,
          leader: model.leaderAt !== null
        },
        phone: model.phone,
        now
      },
      onEmit: {
        RequestedClose: () => ShellMessage.RequestedCloseSessionPanel(),
        Followed: ({ sessionID: followed }) =>
          ShellMessage.FollowedSessionPanel({ sessionID: followed }),
        RequestedDone: ({ sessionID: done }) => ShellMessage.ClickedDone({ sessionID: done }),
        RequestedSnooze: ({ sessionID: snoozed }) =>
          ShellMessage.ClickedSnooze({ sessionID: snoozed }),
        RequestedReopen: ({ sessionID: reopened }) =>
          ShellMessage.ClickedReopen({ sessionID: reopened }),
        RequestedCopyLink: ({ sessionID: linked }) =>
          ShellMessage.RequestedCopyLink({ sessionID: linked })
      }
    })
  }
)

/**
 * The open session docked beside a page (Projects, Stats; the Next app's `SessionSplit`): its chat
 * on the right from `lg`, `min(52rem, 42vw)` wide, while the page narrows beside it and stays
 * clickable; full screen below `lg`. Nothing when no session is open.
 */
export const SessionSplit = ShellDef.fragment(
  (h, model: ShellModel, state: ShellState, now: number) => {
    const selected = state.selected

    return (
      selected !== undefined &&
      h.section
        .attr('aria-label', 'Session')
        .class(
          'bg-background flex min-h-0 min-w-0 flex-col max-lg:fixed max-lg:inset-0 max-lg:z-30 max-lg:pb-[env(safe-area-inset-bottom)] lg:w-[min(52rem,42vw)] lg:shrink-0 lg:border-l'
        )
        .children(OpenSessionPanel(h, model, state, selected, now))
    )
  }
)

/** The snooze picker, while open for a session (a row's Snooze, `s`, the chat bar's menu). */
export const SnoozePicker = ShellDef.fragment(
  (h, model: ShellModel, state: ShellState, now: number) => {
    const snoozing = model.snoozing === null ? undefined : state.view?.rows.get(model.snoozing)

    return (
      model.snoozing !== null &&
      SnoozeDialogLazy(h, {
        key: model.snoozing,
        props: {
          title: snoozing === undefined ? model.snoozing : sessionTitle(snoozing),
          now,
          wakeTime: state.wakeTime,
          phone: model.phone
        },
        onEmit: {
          Chose: ({ until }) => ShellMessage.ChoseSnoozeDialog({ until }),
          RequestedClose: () => ShellMessage.RequestedCloseSnoozeDialog()
        },
        fallback: () => h.span.attr('hidden', '')
      })
    )
  }
)
