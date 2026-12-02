'use client'

import { Fragment, useState } from 'react'
import type { MouseEvent, ReactNode } from 'react'
import {
  ageText,
  axisMiddle,
  clockText,
  commandName,
  commandPlace,
  coresFigure,
  captionCores,
  captionMemory,
  legendEntries,
  cpuLabel,
  cpuParts,
  diskText,
  gigabytes,
  graphEnd,
  graphScale,
  graphStart,
  groupMeta,
  groupTitle,
  historySlots,
  hostRanges,
  idleText,
  idleTitle,
  isIdleGroup,
  isNoticeableCommand,
  isPartial,
  kindTag,
  leftoverText,
  loadText,
  memoryLabel,
  memoryParts,
  memoryText,
  memoryWaitNote,
  placeName,
  rangeText,
  serviceRows,
  servicesTotals,
  slotOf,
  spikeText,
  stallNote
} from '@/app/host-view'
import type { BarPart, LegendEntry, MemoryWaitNote } from '@/app/host-view'
import { labelClass } from '@/app/meter-cells'
import { isPlainClick } from '@/app/session-row'
import type { HostUsageState } from '@/app/use-host'
import { useHostRange } from '@/app/use-host-range'
import { useVltra } from '@/app/vltra-context'
import { vltraHref } from '@/app/vltra-href'
import type {
  HostCommand,
  HostGroup,
  HostHistory,
  HostServices,
  HostSummary,
  HostUsage
} from '@/lib/data/vltra/types'
import { cn } from '@/lib/utils'

// The host panel (design "B · By session"): CPU and memory as one bar each split by kind, then
// who uses the machine in one table of shared columns (each root session's track with a line per
// command, places without a session, the idle ones, the services), then the last 10 min / 30 min /
// hour / 24 hours and the leftovers. Only the middle scrolls. The desktop header's hover and the phone's CPU sheet show it; `use-host.ts`
// reads it.

/** The header's hover shows this many busy groups, then `N more`; the phone's sheet all. */
export const hoverGroups = 5

const toneBackground: Readonly<Record<Exclude<BarPart['tone'], 'empty' | 'over'>, string>> = {
  1: 'var(--chart-1)',
  2: 'var(--chart-2)',
  3: 'var(--chart-3)',
  4: 'var(--chart-4)',
  5: 'var(--chart-5)'
}

/** A stacked bar: its parts side by side, each as wide as its value. */
function StackBar({
  label,
  parts
}: {
  readonly label: string
  readonly parts: ReadonlyArray<BarPart>
}) {
  return (
    <div role="img" aria-label={label} className="mt-1.5 mb-1 flex h-2.5 gap-0.5">
      {parts.map(part => (
        <i
          key={part.key}
          data-tone={part.tone}
          style={{
            flexGrow: part.value,
            flexBasis: 0,
            background:
              part.tone === 'empty' || part.tone === 'over' ? undefined : toneBackground[part.tone]
          }}
          className={cn(
            'block h-2.5 min-w-px',
            part.tone === 'empty' && 'bg-muted',
            part.tone === 'over' && 'bg-destructive'
          )}
        />
      ))}
    </div>
  )
}

/** A caption under a bar: what it holds left, a note right. */
function Caption({ left, right }: { readonly left: ReactNode; readonly right?: ReactNode }) {
  return (
    <p className="text-muted-foreground flex justify-between gap-3 text-[10.5px] leading-[1.35]">
      <span>{left}</span>
      {right === undefined ? null : <span className="shrink-0 text-right">{right}</span>}
    </p>
  )
}

/** A bar's legend: a swatch in its tone, the kind, its figure; one entry after another. */
function Legend({
  entries,
  figure
}: {
  readonly entries: ReadonlyArray<LegendEntry>
  readonly figure: (value: number) => string
}) {
  return (
    <span className="flex flex-wrap gap-x-3 gap-y-0.5">
      {entries.map(entry => (
        <span key={entry.key} className="inline-flex items-center gap-1 whitespace-nowrap">
          <i
            aria-hidden
            style={{ background: toneBackground[entry.tone] }}
            className="block size-2 shrink-0"
          />
          {entry.name} <span className="text-foreground tabular-nums">{figure(entry.value)}</span>
        </span>
      ))}
    </span>
  )
}

/** CPU and memory as one bar each, split by kind (from `usage` once read), and the disk. */
function UsageBars({
  host,
  usage
}: {
  readonly host: HostSummary
  readonly usage: HostUsage | undefined
}) {
  const kinds = usage?.kinds ?? []
  const used = usage?.cores ?? Math.min(host.load.one, host.cores)
  const load = loadText(host)
  const stall = stallNote(host)
  const cpuBar = cpuParts(host, kinds, used)
  const memoryBar = memoryParts(host, kinds)

  return (
    <section aria-label="Resources" className="shrink-0">
      <h3 className={cn(labelClass, 'text-[10px] leading-none tracking-[0.14em]')}>
        {cpuLabel(host, used)}
      </h3>
      <StackBar label="CPU by kind" parts={cpuBar} />
      <Caption
        left={<Legend entries={legendEntries(cpuBar, captionCores)} figure={coresFigure} />}
        right={<span className={cn(load.bad && 'text-destructive')}>{load.text}</span>}
      />
      {host.memory === undefined ? null : (
        <>
          <h3 className={cn(labelClass, 'mt-2 text-[10px] leading-none tracking-[0.14em]')}>
            {memoryLabel(host)}
          </h3>
          <StackBar label="Memory by kind" parts={memoryBar} />
          <Caption
            left={
              <Legend
                entries={legendEntries(memoryBar, captionMemory)}
                figure={value => `${gigabytes(value)} GB`}
              />
            }
            right={
              stall === undefined ? undefined : (
                <span className={cn(stall.bad && 'text-destructive')}>{stall.text}</span>
              )
            }
          />
        </>
      )}
      {host.disk === undefined ? null : <Caption left={diskText(host.disk)} />}
    </section>
  )
}

/** An uppercase hairline tag: a command's kind. */
function Tag({ children }: { readonly children: ReactNode }) {
  return (
    <span className="text-muted-foreground inline-block shrink-0 rounded-[3px] border px-1 py-0.5 text-[9px] leading-none font-medium tracking-[0.1em] uppercase">
      {children}
    </span>
  )
}

/**
 * The middle's columns, shared by every row so the figures line up across groups: the name (it
 * takes what is left, a command row's indent inside it), cores, the memory wait, GB, age. Fixed
 * widths, the figures right-aligned in tabular numbers; the header row names them once.
 */
const columns = 'grid grid-cols-[minmax(0,1fr)_2.5rem_2rem_3.25rem_2rem] items-baseline gap-x-1.5'

const figureCell = 'text-right whitespace-nowrap tabular-nums'

/** The header row over the middle's columns: `CORES`, nothing over the wait, `GB RAM`, `AGE`. */
function ColumnHeads() {
  const head = cn(labelClass, figureCell, '-mr-[0.14em] text-[10px] leading-none tracking-[0.14em]')

  return (
    <p className={columns}>
      <span />
      <span className={head}>Cores</span>
      <span className={head} title="Waits on memory: the share of the last 10 s spent stalled">
        Wait
      </span>
      <span className={head}>GB RAM</span>
      <span className={head}>Age</span>
    </p>
  )
}

/** A command's memory wait in red in its column (`10%`), said in full on hover. */
function WaitFigure({ wait }: { readonly wait: MemoryWaitNote }) {
  return (
    <abbr title={wait.title} className="text-destructive font-medium no-underline">
      {wait.text}
    </abbr>
  )
}

/**
 * A row's figures in the middle's columns, without units (the header names them): cores, the
 * memory wait, GB (the exact figure on hover, `68 MB`), age; a cell stays blank without its figure.
 * Cores take the row's ink, the rest are muted.
 */
function Figures({
  cores,
  wait,
  memory,
  age
}: {
  readonly cores?: number | undefined
  readonly wait?: MemoryWaitNote | undefined
  readonly memory?: number | undefined
  readonly age?: number | undefined
}) {
  return (
    <>
      <span className={cn(figureCell, 'font-medium')}>
        {cores === undefined ? null : coresFigure(cores)}
      </span>
      <span className={cn(figureCell, 'text-[11px]')}>
        {wait === undefined ? null : <WaitFigure wait={wait} />}
      </span>
      <span
        title={memory === undefined ? undefined : memoryText(memory)}
        className={cn(figureCell, 'text-muted-foreground font-normal')}
      >
        {memory === undefined ? null : gigabytes(memory)}
      </span>
      <span className={cn(figureCell, 'text-muted-foreground font-normal')}>
        {age === undefined ? null : ageText(age)}
      </span>
    </>
  )
}

/**
 * A session's title, linked: opens it in Agents (the phone's sheet closes). Never underlined; a
 * hover turns muted text (the idle line's) to ink, the keyboard's focus shows its ring.
 */
function SessionLink({
  id,
  children,
  onOpened
}: {
  readonly id: string
  readonly children: ReactNode
  readonly onOpened: (() => void) | undefined
}) {
  const { nav } = useVltra()

  return (
    <a
      href={vltraHref('agents', { session: id })}
      onClick={(event: MouseEvent) => {
        if (!isPlainClick(event)) return

        event.preventDefault()
        nav.openSession(id)
        onOpened?.()
      }}
      className="focus-visible:ring-ring/50 hover:text-foreground truncate no-underline outline-none focus-visible:ring-[3px]"
    >
      {children}
    </a>
  )
}

/**
 * A command under its group: in the name column, indented, its kind tag, the command (and the
 * subagent that ran it) and where it runs as a muted suffix (the first to give way); then cores,
 * its memory wait in red, GB and age in their columns.
 */
function CommandRow({ command }: { readonly command: HostCommand }) {
  const place = commandPlace(command)
  const name = commandName(command)
  const what = command.agent === undefined ? name : `${name} · ${command.agent}`

  return (
    <li className={cn(columns, 'py-px')}>
      <span
        title={place === undefined ? what : `${what}\n${place}`}
        className="flex min-w-0 items-baseline gap-x-2 pl-3"
      >
        <Tag>{kindTag(command)}</Tag>
        <span className="min-w-0 truncate">
          <code className="text-foreground font-medium">{name}</code>
          {command.agent === undefined ? null : ` · ${command.agent}`}
        </span>
        {place === undefined ? null : (
          <span className="text-muted-foreground min-w-0 flex-1 truncate text-[11px]">{place}</span>
        )}
      </span>
      <Figures
        cores={command.cores}
        wait={memoryWaitNote(command)}
        memory={command.memory}
        age={command.age}
      />
    </li>
  )
}

/**
 * One group: a root session's track (its title linked) or a place without a session with its
 * totals in the columns, `o-o · 3 sessions working · 4 commands (1 small)` under it, then a line
 * per command. A group of one command says it on its second line instead
 * (`o-o · fix/lost-send-ack · pnpm models:chart`), its wait and age in their columns.
 */
function GroupBlock({
  group,
  onOpened
}: {
  readonly group: HostGroup
  readonly onOpened: (() => void) | undefined
}) {
  const title = groupTitle(group)
  const [only, ...others] = group.commands
  const single = only !== undefined && others.length === 0 && only.instances === 1

  return (
    <li aria-label={title} className="border-hairline mt-2 border-t pt-1.5">
      <p className={cn(columns, 'text-[12.5px] leading-[1.3] font-semibold')}>
        {group.session === undefined ? (
          <span className="truncate">{title}</span>
        ) : (
          <SessionLink id={group.session.id} onOpened={onOpened}>
            {title}
          </SessionLink>
        )}
        <Figures cores={group.cores} memory={group.memory} />
      </p>
      {single ? (
        <p className={cn(columns, 'text-muted-foreground text-[11px]')}>
          <span className="min-w-0 truncate">
            {`${group.session === undefined ? 'no session' : placeName(only)} · `}
            <code className="text-[10.5px]">{commandName(only)}</code>
            {only.agent === undefined ? '' : ` · ${only.agent}`}
          </span>
          <Figures wait={memoryWaitNote(only)} age={only.age} />
        </p>
      ) : (
        <>
          <p className="text-muted-foreground mb-0.5 truncate text-[11px]">{groupMeta(group)}</p>
          <ul>
            {group.commands.filter(isNoticeableCommand).map(command => (
              <CommandRow
                key={`${command.kind}:${command.command}:${command.directory ?? ''}:${command.agent ?? ''}`}
                command={command}
              />
            ))}
          </ul>
        </>
      )}
    </li>
  )
}

/**
 * The groups using next to no CPU (`isIdleGroup`), muted after the busy ones under `Idle`: a row
 * each (`invest pnpm dev`, a session's linked), its GB in the column; each in full on hover.
 */
function IdleLine({
  groups,
  onOpened
}: {
  readonly groups: ReadonlyArray<HostGroup>
  readonly onOpened: (() => void) | undefined
}) {
  return (
    <section
      aria-label="Idle"
      className="border-hairline text-muted-foreground mt-2 border-t pt-1.5"
    >
      <p className="text-[12.5px] leading-[1.3] font-semibold">Idle</p>
      <ul className="mt-0.5">
        {groups.map((group, index) => (
          <li
            key={group.session?.id ?? group.directory ?? index}
            title={idleTitle([group])}
            className={cn(columns, 'text-[11px] leading-[1.5]')}
          >
            <span className="truncate pl-3">
              {group.session === undefined ? (
                idleText(group)
              ) : (
                <SessionLink id={group.session.id} onOpened={onOpened}>
                  {idleText(group)}
                </SessionLink>
              )}
            </span>
            <Figures memory={group.memory} />
          </li>
        ))}
      </ul>
    </section>
  )
}

/** OpenCode, Vltra, the idle test databases and the other services: muted, their totals on top. */
function ServicesBlock({ services }: { readonly services: HostServices }) {
  const totals = servicesTotals(services)

  return (
    <section
      aria-label="Services"
      className="border-hairline text-muted-foreground mt-2 border-t pt-1.5"
    >
      <p className={cn(columns, 'text-[12.5px] leading-[1.3] font-semibold')}>
        <span>Services</span>
        <Figures cores={totals.cores} memory={totals.memory} />
      </p>
      <ul className="mt-0.5">
        {serviceRows(services).map(row => (
          <li key={row.name} className={cn(columns, 'text-[11px] leading-[1.5]')}>
            <span className="truncate pl-3">
              <span className="text-foreground">{row.name}</span>
              {row.note === undefined ? '' : ` · ${row.note}`}
            </span>
            <Figures cores={row.cores} memory={row.memory} />
          </li>
        ))}
      </ul>
    </section>
  )
}

/** The cleanup line's cells: one per GB, at most this many. */
const cleanupCells = 20

/** A rough figure: `<1 GB`, `~5 GB`. */
const roughGigabytes = (bytes: number) => {
  const gigabytes = bytes / 2 ** 30

  return gigabytes < 1 ? '<1 GB' : `~${Math.round(gigabytes)} GB`
}

/**
 * What could be freed, as one narrow line after the graph: the leftovers (no session at work where
 * they run, over an hour old) as a rough figure and a cell per GB; the list itself on hover.
 */
function CleanupLine({ leftovers }: { readonly leftovers: ReadonlyArray<HostCommand> }) {
  const memory = leftovers.reduce((total, command) => total + command.memory, 0)
  const cells = Math.min(cleanupCells, Math.max(1, Math.round(memory / 2 ** 30)))

  return (
    <p
      aria-label="Cleanup"
      title={leftovers.map(command => `${commandName(command)}${leftoverText(command)}`).join('\n')}
      className="border-hairline text-muted-foreground mt-2.5 flex items-center gap-2 border-t pt-2 text-[11px]"
    >
      <span className="whitespace-nowrap">
        <b className="text-foreground font-medium">{roughGigabytes(memory)}</b> to clean up
      </span>
      <span aria-hidden className="flex min-w-0 gap-[2px] overflow-hidden">
        {Array.from({ length: cells }, (_, index) => (
          <i key={index} className="bg-muted-foreground/60 block size-[7px] shrink-0" />
        ))}
      </span>
      <span className="ml-auto whitespace-nowrap">
        {leftovers.length} {leftovers.length === 1 ? 'leftover' : 'leftovers'}
      </span>
    </p>
  )
}

const graphHeight = 64

const memoryHeight = 28

/**
 * The graph's range picker on its label row: `10M · 30M · 1H · 24H`, the chosen one in ink. The choice
 * stays in this browser (`useHostRange`); the panel reads the range again at once.
 */
function RangePicker() {
  const [range, pick] = useHostRange()

  return (
    <span
      role="group"
      aria-label="Range"
      className="text-muted-foreground flex items-baseline text-[10.5px] leading-none font-medium tracking-[0.14em] uppercase"
    >
      {hostRanges.map((item, index) => (
        <Fragment key={item}>
          {index === 0 ? null : (
            <span aria-hidden className="px-1">
              ·
            </span>
          )}
          <button
            type="button"
            aria-pressed={item === range}
            onClick={() => pick(item)}
            className={cn(
              'focus-visible:outline-ring cursor-pointer uppercase focus-visible:outline-1',
              item === range ? 'text-foreground' : 'hover:text-foreground'
            )}
          >
            {rangeText[item].choice}
          </button>
        </Fragment>
      ))}
    </span>
  )
}

/**
 * The last 10 minutes, 30 minutes or hour (the picker on its label row) in 60 buckets of 10 s, 30 s
 * or a minute, or the last 24 hours in 48 half-hours: CPU as bars of cores in use on the cores' scale (the dashed line at the cores; a bar
 * red when the load reached them: tasks queued for a core), up to two spikes named; under it memory
 * (RAM + swap in use, a dashed line at RAM), red where OpenCode or Vltra waited on memory; each row
 * titled with its latest figure; times under
 * both (start, now; the day's also its middle). The axis is always the range: buckets with no
 * sample stay empty, and with less than the range sampled (no saved history) the bars sit right,
 * `since 13:40` by the label.
 */
export function HistoryGraph({
  history,
  cores,
  ram,
  now: clock
}: {
  readonly history: HostHistory
  readonly cores: number
  /** RAM in bytes: the memory row's dashed line; swap in use draws past it. */
  readonly ram?: number | undefined
  readonly now: number
}) {
  const end = graphEnd(history, clock)
  const slots = historySlots(history, end)
  const scale = graphScale(history, cores)
  const start = graphStart(history, end)
  const partial = isPartial(history, end)
  const middle = axisMiddle(history, end)
  const text = rangeText[history.range]
  const latest = slots.findLast(slot => slot !== undefined)
  const memoryPeak = Math.max(0, ...slots.map(slot => slot?.memory ?? 0))
  // RAM's line with room above it; swap in use draws past it, never off the row.
  const memoryScale = Math.max((ram ?? history.memoryTotal) * 1.15, memoryPeak * 1.05, 1)

  return (
    <section aria-label={text.label} className="border-hairline mt-2.5 border-t pt-2">
      <p className="flex items-baseline justify-between gap-3">
        <span className="flex items-baseline gap-2">
          <span className={cn(labelClass, 'text-[10px] leading-none tracking-[0.14em]')}>
            {text.label}
          </span>
          {partial ? (
            <span className="text-muted-foreground text-[10.5px] leading-none">
              since {clockText(history.since)}
            </span>
          ) : null}
        </span>
        <RangePicker />
      </p>
      <p className="mt-2.5 flex items-baseline justify-between leading-none">
        <span className={cn(labelClass, 'text-[10px] leading-none tracking-[0.14em]')}>
          CPU · cores in use
        </span>
        <span className="text-foreground text-[11px] tabular-nums">
          {latest === undefined ? '' : `${coresFigure(latest.cores)} of ${cores}`}
        </span>
      </p>
      <div
        role="img"
        aria-label={`CPU by ${text.bar}`}
        style={{ height: graphHeight }}
        className="border-border relative mt-1.5 flex items-end gap-px border-b"
      >
        {slots.map((slot, index) => (
          <i
            key={index}
            data-over={slot?.overloaded === true}
            style={{
              height:
                slot === undefined ? 0 : `${Math.max(1, (slot.cores / scale) * graphHeight)}px`
            }}
            className={cn(
              'block flex-1',
              slot?.overloaded === true ? 'bg-destructive' : 'bg-foreground'
            )}
          />
        ))}
        <span
          aria-hidden
          style={{ bottom: (cores / scale) * graphHeight }}
          className="border-muted-foreground absolute inset-x-0 border-t border-dashed opacity-60"
        />
        {history.spikes.map((spike, index) => {
          const slot = slotOf(spike.at, end, history)
          const right = slot > slots.length / 2

          return (
            <span
              key={spike.at}
              style={{
                top: index * 14,
                ...(right
                  ? { right: `${((slots.length - 1 - slot) / slots.length) * 100}%` }
                  : { left: `${(slot / slots.length) * 100}%` })
              }}
              className="bg-popover text-foreground absolute px-[3px] text-[10.5px] leading-[1.3] whitespace-nowrap"
            >
              {spikeText(spike, history.bucket)}
            </span>
          )
        })}
      </div>
      <p className="border-hairline mt-3 flex items-baseline justify-between border-t pt-2.5 leading-none">
        <span className={cn(labelClass, 'text-[10px] leading-none tracking-[0.14em]')}>
          Memory · RAM + swap in use
        </span>
        <span className="text-foreground text-[11px] tabular-nums">
          {latest === undefined ? '' : `${gigabytes(latest.memory)} GB`}
        </span>
      </p>
      <div
        role="img"
        aria-label={`Memory by ${text.bar}`}
        style={{ height: memoryHeight }}
        className="border-border relative mt-1 flex items-end gap-px border-b"
      >
        {slots.map((slot, index) => (
          <i
            key={index}
            data-stalled={slot?.stalled === true}
            style={{
              height:
                slot === undefined
                  ? 0
                  : `${Math.max(1, (slot.memory / memoryScale) * memoryHeight)}px`
            }}
            className={cn(
              'block flex-1',
              slot?.stalled === true ? 'bg-destructive' : 'bg-(--chart-3)'
            )}
          />
        ))}
        {ram === undefined ? null : (
          <span
            aria-hidden
            style={{ bottom: (ram / memoryScale) * memoryHeight }}
            className="border-muted-foreground absolute inset-x-0 border-t border-dashed opacity-60"
          />
        )}
      </div>
      <p className="text-muted-foreground mt-1 flex justify-between text-[10.5px]">
        <span>{clockText(start)}</span>
        <span>{middle === undefined ? '' : clockText(middle)}</span>
        <span>{clockText(end)}</span>
      </p>
    </section>
  )
}

/**
 * The middle of the panel, the only part that scrolls (thin, kept from scrolling the page), under
 * its column heads (`ColumnHeads`, sticky on top of it; a hairline under them once scrolled). It
 * reaches into the panel's right padding (1rem, the tooltip's and the sheet's) so its scrollbar
 * sits at the edge; the heads scroll with the rows so a scrollbar narrows both alike.
 */
function Middle({ heads, children }: { readonly heads: boolean; readonly children: ReactNode }) {
  const [scrolled, setScrolled] = useState(false)

  return (
    <div
      onScroll={event => setScrolled(event.currentTarget.scrollTop > 0)}
      className="-mr-4 min-h-0 [scrollbar-width:thin] overflow-y-auto overscroll-contain pr-4"
    >
      {heads ? (
        <div
          data-scrolled={scrolled}
          className={cn(
            'bg-popover sticky top-0 z-10 border-b pt-2.5 pb-1',
            scrolled ? 'border-hairline' : 'border-transparent'
          )}
        >
          <ColumnHeads />
        </div>
      ) : null}
      {children}
    </div>
  )
}

/**
 * The panel under the host's name, a column as tall as its parent lets it be: pinned on top the
 * bars; in the middle, scrolling, who uses the machine from `usage` (while it is read, a note) in
 * shared columns under one header row: the busy groups (`limit` at most, then `N more`), the idle
 * ones, the services; pinned
 * at the foot the graph (its range from `usage` too, once read) and the cleanup line. The parent caps the height (the
 * tooltip at 70vh, the sheet its own) and pads it 1rem on the sides.
 */
export function HostPanel({
  host,
  usage,
  now,
  limit,
  onOpened,
  className
}: {
  readonly host: HostSummary
  readonly usage: HostUsageState
  readonly now: number
  readonly limit?: number
  /** After a session link opened its session (the phone's sheet closes). */
  readonly onOpened?: () => void
  readonly className?: string
}) {
  const read = usage === undefined || usage === 'unavailable' ? undefined : usage
  const groups = read?.groups ?? []
  const leftovers = read?.leftovers ?? []
  const busy = groups.filter(group => !isIdleGroup(group))
  const idle = groups.filter(isIdleGroup)

  // The hover is a glance: past `limit` busy groups, `N more`.
  const shown = limit === undefined ? busy : busy.slice(0, limit)

  const more = busy.length - shown.length

  return (
    <div className={cn('flex min-h-0 flex-col', className)}>
      <UsageBars host={host} usage={read} />
      <Middle heads={read !== undefined}>
        {read === undefined ? (
          <p className="text-muted-foreground border-hairline mt-2 border-t pt-1.5">
            {usage === undefined ? 'Reading…' : 'Unavailable'}
          </p>
        ) : (
          <>
            {shown.length === 0 ? null : (
              <ul aria-label="Who">
                {shown.map(group => (
                  <GroupBlock
                    key={group.session?.id ?? group.directory ?? ''}
                    group={group}
                    onOpened={onOpened}
                  />
                ))}
              </ul>
            )}
            {more > 0 ? (
              <p className="text-muted-foreground mt-1 text-[11px]">{more} more</p>
            ) : null}
            {idle.length === 0 ? null : <IdleLine groups={idle} onOpened={onOpened} />}
            <ServicesBlock services={read.services} />
          </>
        )}
      </Middle>
      <div className="shrink-0">
        {read?.history === undefined ? null : (
          <HistoryGraph
            history={read.history}
            cores={host.cores}
            ram={host.memory?.total}
            now={now}
          />
        )}
        {leftovers.length === 0 ? null : <CleanupLine leftovers={leftovers} />}
      </div>
    </div>
  )
}
