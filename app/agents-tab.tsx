'use client'

import { PlusIcon } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { Ref } from 'react'
import { AgentCard } from '@/app/agent-card'
import { AgentsPhone } from '@/app/agents-phone'
import { AgentsDock, sectionKey, shownSections } from '@/app/agents-sections'
import { useLauncher } from '@/app/launcher-context'
import { PendingLaunches } from '@/app/pending-launches'
import { ProjectFilter } from '@/app/project-filter'
import type { ProjectFilterHandle } from '@/app/project-filter'
import { SessionPanel } from '@/app/session-panel'
import { SnoozeProvider, useSnoozePicker } from '@/app/snooze-dialog'
import { HandledProvider, useHandled } from '@/app/use-handled'
import type { HandledFlow } from '@/app/use-handled'
import { useKeys } from '@/app/use-keys'
import { useOpenSection } from '@/app/use-open-section'
import { usePhoneLayout } from '@/app/use-phone-layout'
import { useKeymap } from '@/app/use-settings'
import { useVltra } from '@/app/vltra-context'
import { Button } from '@/components/ui/button'
import { boardRow, buildAgentsList, nextNeedsMe, pendingLaunches } from '@/lib/data/vltra/board'
import { shortcutLabel } from '@/lib/data/vltra/keymap'
import type { AgentsList, AgentsSection, BoardRow } from '@/lib/data/vltra/board'
import { canMarkDone } from '@/lib/data/vltra/state'
import { cn } from '@/lib/utils'

/** What `j` / `k` step through: the needs-me rows, then each docked header and the open one's rows. */
type Entry =
  | { readonly kind: 'row'; readonly key: string; readonly item: BoardRow }
  | { readonly kind: 'section'; readonly key: string; readonly section: AgentsSection }

const rowEntry = (item: BoardRow): Entry => ({ kind: 'row', key: item.row.id, item })

const entriesOf = (list: AgentsList, open: AgentsSection | undefined): ReadonlyArray<Entry> => [
  ...list.needsYou.map(rowEntry),
  ...shownSections(list).flatMap((section): ReadonlyArray<Entry> => [
    { kind: 'section', key: sectionKey(section), section },
    ...(section === open ? list.sections[section].map(rowEntry) : [])
  ])
]

/**
 * `j` / `k` on a docked header (a row opens instead): the entry's key, where it was in case it
 * leaves, and the open session it was moved under. Opening another session spends it.
 */
type Cursor = { readonly key: string; readonly index: number; readonly under: string | undefined }

/** The cursor's entry: its own, or the one now in its place when it left; none without a cursor. */
const resolve = (entries: ReadonlyArray<Entry>, cursor: Cursor | undefined): number => {
  if (cursor === undefined || entries.length === 0) return -1

  const found = entries.findIndex(entry => entry.key === cursor.key)

  return found >= 0 ? found : Math.min(cursor.index, entries.length - 1)
}

/** The right side with nothing open: a quiet line, desktop only. */
function EmptyPane({ empty }: { readonly empty: boolean }) {
  const keymap = useKeymap()

  return (
    <div className="text-muted-foreground flex flex-1 flex-col items-center justify-center gap-1 p-8 text-center">
      <p className="text-foreground">
        {empty ? 'Nothing needs you' : 'Pick a session on the left'}
      </p>
      <p className="text-xs">
        <kbd className="text-foreground">
          {shortcutLabel(keymap, 'down')} {shortcutLabel(keymap, 'up')}
        </kbd>{' '}
        move · <kbd className="text-foreground">↵</kbd> open
      </p>
    </div>
  )
}

/**
 * The sidebar's first row: the project filter, which takes the width, and the launcher's
 * `+ New session` (desktop; the phone's tab bar has its +).
 */
function TopRow({ filterRef }: { readonly filterRef: Ref<ProjectFilterHandle> }) {
  const launcher = useLauncher()
  const keymap = useKeymap()

  return (
    <div className="flex items-center gap-2 px-3 pt-3 pb-2">
      <ProjectFilter filterRef={filterRef} variant="bare" className="min-w-0 flex-1" />
      <Button
        variant="outline"
        onClick={() => launcher.open()}
        title={`New session: in a repo, or a new worktree (${shortcutLabel(keymap, 'launcher')}, ${shortcutLabel(keymap, 'new')})`}
        className="shrink-0 max-lg:hidden"
      >
        <PlusIcon aria-hidden="true" />
        New session
        <kbd aria-hidden="true" className="text-muted-foreground font-mono">
          {shortcutLabel(keymap, 'launcher')}
        </kbd>
      </Button>
    </div>
  )
}

/** The `s` key: the cursor's finished session, else the open one, to the snooze picker. */
function SnoozeKey({ rows }: { readonly rows: ReadonlyArray<BoardRow['row'] | undefined> }) {
  const { pick } = useSnoozePicker()
  const target = rows.find(row => row?.state === 'finished')

  useKeys({ snooze: target === undefined ? undefined : () => pick(target.id) })

  return null
}

/**
 * The session `j` / `k` opened last, until the URL shows it: Next applies a history write in a
 * transition, so `selected` lags a quick run of keys, which would step from a stale row (and hide
 * a header's cursor). `passed`: the sessions open before it in the run, `selected` still one of
 * them while the URL catches up; anything else (it arrived, a click) ends it.
 */
type Keyed = { readonly id: string; readonly passed: ReadonlyArray<string | undefined> }

function Agents() {
  const { view, now, nav, selection } = useVltra()
  const flow = useHandled()
  const list = useMemo(() => buildAgentsList(view, now, nav.project), [view, now, nav.project])
  const launches = useMemo(() => pendingLaunches(view.launches), [view.launches])
  const [open, toggle] = useOpenSection()
  const entries = useMemo(() => entriesOf(list, open), [list, open])
  const [moved, setMoved] = useState<Cursor>()
  const [keyed, setKeyed] = useState<Keyed>()
  const filterRef = useRef<ProjectFilterHandle>(null)
  const phone = usePhoneLayout()
  const { selected } = selection

  // Arrived: the run is over (React's state adjusted while rendering, no effect).
  if (keyed !== undefined && keyed.id === selected) setKeyed(undefined)

  const keyedID = keyed !== undefined && keyed.passed.includes(selected) ? keyed.id : undefined
  const current = keyedID ?? selected
  const cursor = moved?.under === current ? moved : undefined
  const index = resolve(entries, cursor)
  const focused = entries[index]
  const focusedRow = focused?.kind === 'row' ? focused.item.row : undefined
  const selectedRow = selected === undefined ? undefined : view.rows.get(selected)
  const selectedItem = selectedRow === undefined ? undefined : boardRow(view, selectedRow)

  /**
   * Done or Snooze on `id` (`act`); when it is the open session (or `always`, the `e` key on a
   * needs-me row), the next needs-me session opens, or nothing (the empty state) once none is left.
   */
  const advance = (id: string, act: () => void, always: boolean) => {
    const next = nextNeedsMe(list.needsYou, id)
    const isOpen = id === selected

    act()

    if (!isOpen && !always) return

    if (next !== undefined) {
      selection.select(next.row.id)
    } else if (isOpen) {
      selection.close()
    }
  }

  const advanceRef = useRef(advance)

  useEffect(() => {
    advanceRef.current = advance
  })

  // Done from a row's or the panel's button, or a swipe, and every snooze: the same advance as `e`.
  const advancing: HandledFlow = useMemo(
    () => ({
      ...flow,
      markHandled: id => advanceRef.current(id, () => flow.markHandled(id), false),
      snooze: (id, until) => advanceRef.current(id, () => flow.snooze(id, until), false)
    }),
    [flow]
  )

  /**
   * The keys onto the `to`th entry, as the sidebar shows them: a row opens (its chat on the right;
   * from the keyboard, the focus stays here); a header takes the cursor, `Enter` folds it.
   */
  const goTo = (to: number) => {
    const entry = entries[to]

    if (entry?.kind === 'row') {
      const id = entry.item.row.id

      setKeyed({
        id,
        passed: keyedID === undefined ? [selected] : [...(keyed?.passed ?? []), current]
      })
      setMoved(undefined)
      selection.select(id)
    } else if (entry !== undefined) {
      setMoved({ key: entry.key, index: to, under: current })
    }
  }

  /** `j` / `k`: from the cursor (a header), else from the open session's row, else the first. */
  const move = (delta: 1 | -1) => {
    const from = index >= 0 ? index : entries.findIndex(entry => entry.key === current)

    goTo(from < 0 ? 0 : Math.max(0, Math.min(from + delta, entries.length - 1)))
  }

  const handledKey = () => {
    const target = [focusedRow, selectedRow].find(row => row !== undefined && canMarkDone(row))

    if (target === undefined) return

    const needsYou = list.needsYou.some(item => item.row.id === target.id)

    advance(target.id, () => flow.markHandled(target.id), needsYou)
  }

  useKeys({
    down: () => move(1),
    ArrowDown: () => move(1),
    up: () => move(-1),
    ArrowUp: () => move(-1),
    Enter: () => {
      if (focused?.kind === 'row') selection.select(focused.item.row.id)
      else if (focused?.kind === 'section') toggle(focused.section)
    },
    // `1`–`9`: the Nth entry as the sidebar shows it, headers and the open section's rows too.
    session: goTo,
    done: handledKey,
    filter: () => filterRef.current?.open()
  })

  return (
    <HandledProvider flow={advancing}>
      <SnoozeProvider>
        <SnoozeKey rows={[focusedRow, selectedRow]} />
        <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
          {phone ? (
            <AgentsPhone
              list={list}
              launches={launches}
              open={open}
              onToggle={toggle}
              filterRef={filterRef}
            />
          ) : (
            <div className="flex flex-col lg:min-h-0 lg:w-[26rem] lg:shrink-0 lg:border-r">
              <TopRow filterRef={filterRef} />
              <div className="flex flex-col lg:min-h-0 lg:flex-1 lg:overflow-y-auto lg:overscroll-contain">
                {launches.length === 0 ? null : (
                  <section aria-label="Provisioning" className="pt-1">
                    <h2 className="text-muted-foreground flex items-baseline justify-between px-3 pb-1.5 text-xs tracking-widest uppercase">
                      <span>Provisioning</span>
                      <span className="tabular-nums">{launches.length}</span>
                    </h2>
                    <PendingLaunches launches={launches} className="border-t" />
                  </section>
                )}
                <section
                  aria-label="Need you"
                  className={cn(launches.length > 0 && list.needsYou.length > 0 && 'mt-3')}
                >
                  {list.needsYou.length === 0 ? (
                    <p className="text-muted-foreground px-3 py-10 text-center lg:hidden">
                      Nothing needs you.
                    </p>
                  ) : (
                    <ul aria-label="Sessions" className="border-t">
                      {list.needsYou.map(item => (
                        <AgentCard
                          key={item.row.id}
                          item={item}
                          cursor={item.row.id === focused?.key}
                        />
                      ))}
                    </ul>
                  )}
                </section>
              </div>
              <AgentsDock list={list} open={open} cursor={focused?.key} onToggle={toggle} />
            </div>
          )}
          <section
            aria-label="Session"
            className={cn(
              'bg-background flex min-h-0 min-w-0 flex-1 flex-col',
              selected === undefined
                ? 'max-lg:hidden'
                : 'max-lg:fixed max-lg:inset-0 max-lg:z-30 max-lg:pb-[env(safe-area-inset-bottom)]'
            )}
          >
            {selected === undefined ? (
              <EmptyPane empty={list.needsYou.length === 0} />
            ) : (
              <SessionPanel sessionID={selected} item={selectedItem} onClose={selection.close} />
            )}
          </section>
        </div>
      </SnoozeProvider>
    </HandledProvider>
  )
}

/**
 * Agents (the default tab, DESIGN.md "Clients" → Web): a sidebar with every session and, in the
 * rest of the page, the open one (`?session=`, also one opened from elsewhere): its chat. The
 * sidebar: the project filter (`?project=`, `/`) and `+ New session`; the launcher's launches
 * ("Provisioning"); the sessions that need me, without a heading (blocked, newest first, badged;
 * then finished, newest first, with Done; asks are answered in the chat); then, docked at its foot,
 * Working, Snoozed and Done (`agents-sections.tsx`), one open at a time. Handling the open session
 * opens the next one that needs me. The list marks the open session; `j` / `k` open the next or
 * previous one (through the rows, the docked headers, where a cursor stops, and the open
 * section's rows). Phone (`usePhoneLayout`): its own home instead of the sidebar (`AgentsPhone`:
 * the state, usage, cards, Working, the Snoozed and Done tiles); a session opens full screen. Keys (while typing, after the
 * leader): `j`/`k` (`↓`/`↑`) move, `Enter` opens (on a header: folds it), `e` done (the open
 * session; the next opens),
 * `s` snooze (the same session: the picker, then the next opens), `/` the filter (the shell adds
 * the tabs and `Escape` closes).
 */
export function AgentsTab() {
  return <Agents />
}
