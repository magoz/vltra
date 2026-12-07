import { sectionEmptyText, sectionKey, sectionNames, shownSections } from '#domain/AgentsCursor'
import { pendingLaunches } from '#domain/Board'
import type { AgentsList, AgentsSection, BoardRow, LiveVltra } from '#domain/Board'
import { worktreeAt } from '#domain/Checkouts'
import { shortcutLabel } from '#domain/Keymap'
import { isStuck } from '#domain/SessionState'
import { sessionTitle } from '#domain/VltraFormat'
import { ProjectFilter } from '../components/ProjectFilter.ts'
import { ScrollIntoView } from '../components/ScrollIntoView.ts'
import { TabLink } from '../components/VltraHeader.ts'
import { buttonClass } from '../kit/Button.ts'
import { cn } from '../kit/ClassNames.ts'
import { Icon } from '../kit/Icon.ts'
import { SnoozeDialogLazy } from '../Pages.ts'
import { projectOf } from '../routes.ts'
import { SessionPanel } from '../sessions/components/SessionPanel.ts'
import { ShellDef } from '../shell/ShellDef.ts'
import { ShellMessage } from '../shell/ShellModel.ts'
import type { ShellModel } from '../shell/ShellModel.ts'
import { doneOtherThan, filterOptions } from '../shell/ShellState.ts'
import type { ShellState } from '../shell/ShellState.ts'
import { AgentCard, cursorOutline, LaunchCard, SnoozedRow } from './AgentRows.ts'
import { AgentsPhone } from './AgentsPhone.ts'
import type { PhoneMeters } from './AgentsPhone.ts'
import type { RowContext } from './AgentRows.ts'

// The Agents tab on the desktop (DESIGN.md "Clients" → Web, the Next app's `agents-tab.tsx` and
// `agents-sections.tsx`): a sidebar with every session, the open one's chat beside it.

/** The cursor's key: a session id, or a docked header's `sectionKey`. */
const cursorKey = (state: ShellState) => state.focused?.key

const sectionHeaderClass =
  'text-muted-foreground hover:text-foreground focus-visible:ring-ring/50 flex w-full shrink-0 items-baseline justify-between px-3 py-2 text-xs tracking-widest uppercase outline-none focus-visible:ring-[3px] focus-visible:ring-inset'

/** A header's right side: the count; Working also its stuck ones. */
const HeaderCount = ShellDef.fragment(
  (h, section: AgentsSection, rows: ReadonlyArray<BoardRow>, now: number) => {
    const stuck = section === 'working' ? rows.filter(item => isStuck(item.row, now)).length : 0

    return h.span
      .class('flex items-baseline gap-3 normal-case tabular-nums')
      .children(
        stuck > 0 && h.span.class('text-destructive').children(`${stuck} stuck`),
        h.span.children(section === 'handled' ? `last 24h · ${rows.length}` : String(rows.length))
      )
  }
)

/**
 * An open section's rows: snoozed ones with their wake time, Snooze and Wake; the others as cards;
 * Done then "N more → Projects".
 */
export const SectionRows = ShellDef.fragment(
  (
    h,
    context: RowContext,
    section: AgentsSection,
    list: AgentsList,
    cursor: string | undefined
  ) => {
    const rows = list.sections[section]

    return h.div
      .class('flex flex-col border-t lg:min-h-0 lg:overflow-y-auto lg:overscroll-contain')
      .children(
        rows.length === 0
          ? h.p
              .class('text-muted-foreground px-3 py-4 text-center text-xs')
              .children(sectionEmptyText[section])
          : h.ul
              .attr('aria-label', `${sectionNames[section]} sessions`)
              .children(
                rows.map(item =>
                  section === 'snoozed'
                    ? SnoozedRow(h, context, item, item.row.id === cursor)
                    : AgentCard(h, context, item, item.row.id === cursor)
                )
              ),
        section === 'handled' &&
          list.olderHandled > 0 &&
          TabLink(h, context.route, 'projects')
            .class(
              'text-muted-foreground hover:text-foreground focus-visible:ring-ring/50 px-3 py-2 text-xs outline-none focus-visible:ring-[3px]'
            )
            .children(`${list.olderHandled} more → Projects`)
      )
  }
)

/**
 * The sections under the needs-me list, docked at the foot of the sidebar: Working (its stuck ones
 * counted in red), Snoozed (only while any) and Done (the last 24h). At most one is open, its rows
 * under its header, scrolling within 60% of the sidebar.
 */
const AgentsDock = ShellDef.fragment(
  (
    h,
    context: RowContext,
    list: AgentsList,
    open: AgentsSection | undefined,
    cursor: string | undefined
  ) =>
    h.div.class('flex shrink-0 flex-col lg:max-h-[60%] lg:min-h-0').children(
      shownSections(list).map(section => {
        const isOpen = section === open
        const onHeader = cursor === sectionKey(section)

        const header = h.button
          .attrs({
            type: 'button',
            'aria-expanded': isOpen ? 'true' : 'false',
            'data-cursor': String(onHeader)
          })
          .class(cn(sectionHeaderClass, cursorOutline))
          .on('click', ShellMessage.ClickedSection({ section }))

        return h.section
          .key(section)
          .attrs({ 'aria-label': sectionNames[section], 'data-section': section })
          .class(cn('flex flex-col border-t', isOpen && 'lg:min-h-0'))
          .children(
            (onHeader ? header.onMount(ScrollIntoView({})) : header).children(
              h.span.children(
                h.span.attr('aria-hidden', 'true').children(isOpen ? '▾' : '▸'),
                ` ${sectionNames[section]}`
              ),
              HeaderCount(h, section, list.sections[section], context.now)
            ),
            isOpen && SectionRows(h, context, section, list, cursor)
          )
      })
    )
)

/** The right side with nothing open: a quiet line. */
const EmptyPane = ShellDef.fragment((h, empty: boolean, state: ShellState) =>
  h.div
    .class(
      'text-muted-foreground flex flex-1 flex-col items-center justify-center gap-1 p-8 text-center'
    )
    .children(
      h.p
        .class('text-foreground')
        .children(empty ? 'Nothing needs you' : 'Pick a session on the left'),
      h.p
        .class('text-xs')
        .children(
          h.kbd
            .class('text-foreground')
            .children(
              `${shortcutLabel(state.keymap, 'down')} ${shortcutLabel(state.keymap, 'up')}`
            ),
          ' move · ',
          h.kbd.class('text-foreground').children('↵'),
          ' open'
        )
    )
)

/** The sidebar's first row: the project filter, which takes the width, and `+ New session`. */
const TopRow = ShellDef.fragment((h, model: ShellModel, view: LiveVltra, state: ShellState) => {
  const project = projectOf(model.route)

  return h.div.class('flex items-center gap-2 px-3 pt-3 pb-2').children(
    ProjectFilter(h, {
      props: {
        value: project ?? null,
        options: filterOptions(view, project),
        open: model.filterOpen
      },
      onEmit: {
        Picked: ({ project: picked }) => ShellMessage.PickedProjectFilter({ project: picked }),
        RequestedOpen: () => ShellMessage.RequestedOpenProjectFilter(),
        RequestedClose: () => ShellMessage.RequestedCloseProjectFilter()
      }
    }),
    h.button
      .attrs({
        type: 'button',
        title: `New session: in a repo, or a new worktree (${shortcutLabel(state.keymap, 'launcher')}, ${shortcutLabel(state.keymap, 'new')})`
      })
      .class(buttonClass({ variant: 'outline', className: 'shrink-0 max-lg:hidden' }))
      .on('click', ShellMessage.ClickedNewSession())
      .children(
        Icon(h, 'plus'),
        'New session',
        h.kbd
          .attr('aria-hidden', 'true')
          .class('text-muted-foreground font-mono')
          .children(shortcutLabel(state.keymap, 'launcher'))
      )
  )
})

/**
 * The Agents tab: a sidebar (the filter and `+ New session`; Provisioning; the sessions that need
 * me, without a heading; the docked Working, Snoozed and Done) and, beside it, the open session's
 * panel or a quiet line. The snooze picker, when open, over it.
 */
export const AgentsTab = ShellDef.fragment(
  (h, model: ShellModel, state: ShellState, meters: PhoneMeters) => {
    const { view, list, now } = state

    if (view === undefined || list === undefined || now === undefined) {
      return h.div.attr('aria-busy', 'true').class('flex min-h-0 flex-1 flex-col lg:flex-row')
    }

    const context: RowContext = {
      route: model.route,
      now,
      selected: state.selected,
      launcherList: state.launcherList,
      doneKey: shortcutLabel(state.keymap, 'done'),
      snoozeKey: shortcutLabel(state.keymap, 'snooze')
    }

    const launches = pendingLaunches(view.launches)
    const launchesNow = Math.max(now, model.launchesNow ?? now)
    const cursor = cursorKey(state)
    const selected = state.selected
    const item = state.selectedItem
    const snoozing = model.snoozing === null ? undefined : view.rows.get(model.snoozing)

    return h.div.class('flex min-h-0 flex-1 flex-col lg:flex-row').children(
      // The phone's home instead of the sidebar (one tree per layout).
      model.phone
        ? AgentsPhone(h, model, state, meters)
        : h.div.class('flex flex-col lg:min-h-0 lg:w-[26rem] lg:shrink-0 lg:border-r').children(
            TopRow(h, model, view, state),
            h.div
              .class('flex flex-col lg:min-h-0 lg:flex-1 lg:overflow-y-auto lg:overscroll-contain')
              .children(
                launches.length > 0 &&
                  h.section
                    .attr('aria-label', 'Provisioning')
                    .class('pt-1')
                    .children(
                      h.h2
                        .class(
                          'text-muted-foreground flex items-baseline justify-between px-3 pb-1.5 text-xs tracking-widest uppercase'
                        )
                        .children(
                          h.span.children('Provisioning'),
                          h.span.class('tabular-nums').children(String(launches.length))
                        ),
                      h.ul
                        .attr('aria-label', 'Launches')
                        .class('flex flex-col border-t')
                        .children(
                          launches.map(launch =>
                            LaunchCard(h, launch, launchesNow, model.dismissing.has(launch.id))
                          )
                        )
                    ),
                h.section
                  .attr('aria-label', 'Need you')
                  .class(cn(launches.length > 0 && list.needsYou.length > 0 && 'mt-3'))
                  .children(
                    list.needsYou.length === 0
                      ? h.p
                          .class('text-muted-foreground px-3 py-10 text-center lg:hidden')
                          .children('Nothing needs you.')
                      : h.ul
                          .attr('aria-label', 'Sessions')
                          .class('border-t')
                          .children(
                            list.needsYou.map(row =>
                              AgentCard(h, context, row, row.row.id === cursor)
                            )
                          )
                  )
              ),
            AgentsDock(h, context, list, model.openSection ?? undefined, cursor)
          ),
      h.section
        .attr('aria-label', 'Session')
        .class(
          cn(
            'bg-background flex min-h-0 min-w-0 flex-1 flex-col',
            selected === undefined
              ? 'max-lg:hidden'
              : 'max-lg:fixed max-lg:inset-0 max-lg:z-30 max-lg:pb-[env(safe-area-inset-bottom)]'
          )
        )
        .children(
          selected === undefined
            ? !model.phone && EmptyPane(h, list.needsYou.length === 0, state)
            : SessionPanel(h, {
                props: {
                  sessionID: selected,
                  item: item ?? null,
                  pr:
                    item?.worktree === undefined
                      ? null
                      : (worktreeAt(state.launcherList, item.row.directory)?.pr ?? null),
                  listed: Array.from(view.rows.keys()),
                  done: doneOtherThan(view, selected),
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
                  Followed: ({ sessionID }) => ShellMessage.FollowedSessionPanel({ sessionID }),
                  RequestedDone: ({ sessionID }) => ShellMessage.ClickedDone({ sessionID }),
                  RequestedSnooze: ({ sessionID }) => ShellMessage.ClickedSnooze({ sessionID }),
                  RequestedReopen: ({ sessionID }) => ShellMessage.ClickedReopen({ sessionID }),
                  RequestedCopyLink: ({ sessionID }) =>
                    ShellMessage.RequestedCopyLink({ sessionID })
                }
              })
        ),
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
