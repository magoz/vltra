'use client'

import { BrushCleaningIcon } from 'lucide-react'
import type { MouseEvent, ReactNode } from 'react'
import {
  ageText,
  clockText,
  commandName,
  commandPlace,
  coresFigure,
  cpuCaption,
  cpuLabel,
  cpuParts,
  diskText,
  gigabytes,
  graphEnd,
  graphScale,
  groupMeta,
  groupTitle,
  historySlots,
  kindTag,
  leftoverText,
  loadText,
  memoryCaption,
  memoryLabel,
  memoryParts,
  memoryText,
  memoryWaitText,
  placeName,
  servicesText,
  servicesTotals,
  slotOf,
  spikeText,
  stallNote
} from '@/app/host-view'
import type { BarPart } from '@/app/host-view'
import { labelClass } from '@/app/meter-cells'
import { isPlainClick } from '@/app/session-row'
import type { HostUsageState } from '@/app/use-host'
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
// who uses the machine (each root session's track with its commands, places without a session),
// the services, the leftovers, and the last hour. The desktop header's hover and the phone's CPU
// sheet show it; `use-host.ts` reads it.

/** The header's hover shows this many groups, then `N more`; the phone's sheet all. */
export const hoverGroups = 5

/** A group worth a line in the hover: a twentieth of a core, or a tenth of a GB. */
const isNoticeable = (group: HostGroup) => group.cores >= 0.05 || group.memory >= 2 ** 30 / 10

/** A command worth a row: the rest (a `grep`, a `tail`) only counts in its group's totals. */
const isNoticeableCommand = (command: HostGroup['commands'][number]) =>
  command.cores >= 0.05 || command.memory >= 2 ** 30 / 10 || memoryWaitText(command) !== undefined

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

  return (
    <section aria-label="Resources">
      <h3 className={cn(labelClass, 'text-[10px] leading-none tracking-[0.14em]')}>
        {cpuLabel(host, used)}
      </h3>
      <StackBar label="CPU by kind" parts={cpuParts(host, kinds, used)} />
      <Caption
        left={cpuCaption(kinds)}
        right={<span className={cn(load.bad && 'text-destructive')}>{load.text}</span>}
      />
      {host.memory === undefined ? null : (
        <>
          <h3 className={cn(labelClass, 'mt-2 text-[10px] leading-none tracking-[0.14em]')}>
            {memoryLabel(host)}
          </h3>
          <StackBar label="Memory by kind" parts={memoryParts(host, kinds)} />
          <Caption
            left={memoryCaption(kinds)}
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

/** An uppercase hairline tag: a command's kind, or in red its memory wait. */
function Tag({ bad = false, children }: { readonly bad?: boolean; readonly children: ReactNode }) {
  return (
    <span
      className={cn(
        'mr-1.5 inline-block rounded-[3px] border px-1 py-0.5 align-[1px] text-[9.5px] leading-none font-medium tracking-[0.1em] uppercase',
        bad ? 'border-destructive text-destructive' : 'text-muted-foreground'
      )}
    >
      {children}
    </span>
  )
}

/** A session's title, linked: opens it in Agents (the phone's sheet closes). */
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
      className="focus-visible:ring-ring/50 truncate underline-offset-2 outline-none hover:underline focus-visible:ring-[3px]"
    >
      {children}
    </a>
  )
}

/**
 * A command under its group: kind tag, command (and the subagent that ran it), cores, memory and
 * age; under it, in red when it waits on memory, then where it runs.
 */
function CommandRow({ command }: { readonly command: HostCommand }) {
  const wait = memoryWaitText(command)
  const place = commandPlace(command)
  const name = commandName(command)

  return (
    <li className="grid grid-cols-[1fr_auto_auto] gap-x-3 gap-y-0.5 py-1 pl-3">
      <span
        className="truncate"
        title={command.agent === undefined ? name : `${name} · ${command.agent}`}
      >
        <Tag>{kindTag(command)}</Tag>
        <code className="text-foreground font-medium">{name}</code>
        {command.agent === undefined ? null : ` · ${command.agent}`}
      </span>
      <span className="text-right font-medium tabular-nums">{coresFigure(command.cores)}</span>
      <span className="text-muted-foreground text-right whitespace-nowrap tabular-nums">
        {[memoryText(command.memory), command.age === undefined ? undefined : ageText(command.age)]
          .filter(part => part !== undefined)
          .join(' · ')}
      </span>
      {wait === undefined && place === undefined ? null : (
        <span className="text-muted-foreground col-span-3 truncate text-[11px]">
          {wait === undefined ? null : <Tag bad>{wait}</Tag>}
          {place}
        </span>
      )}
    </li>
  )
}

/** Totals right of a group's title: `26.3 cores` and `11.7 GB`. */
function Totals({ cores, memory }: { readonly cores: number; readonly memory: number }) {
  return (
    <>
      <span className="text-right font-medium whitespace-nowrap tabular-nums">
        {coresFigure(cores)} cores
      </span>
      <span className="text-muted-foreground text-right font-medium whitespace-nowrap tabular-nums">
        {gigabytes(memory)} GB
      </span>
    </>
  )
}

/**
 * One group: a root session's track (its title linked) or a place without a session, its totals,
 * `o-o · 3 sessions working · 2 commands`, then its commands. A group of one command says it on
 * its second line instead (`o-o · fix/lost-send-ack · pnpm models:chart 1m`).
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
  const wait = only === undefined ? undefined : memoryWaitText(only)

  return (
    <li aria-label={title} className="border-hairline mt-2.5 border-t pt-2">
      <p className="grid grid-cols-[1fr_auto_auto] gap-x-3 text-[12.5px] leading-[1.3] font-semibold">
        {group.session === undefined ? (
          <span className="truncate">{title}</span>
        ) : (
          <SessionLink id={group.session.id} onOpened={onOpened}>
            {title}
          </SessionLink>
        )}
        <Totals cores={group.cores} memory={group.memory} />
      </p>
      {single ? (
        <p className="text-muted-foreground truncate text-[11px]">
          {wait === undefined ? null : <Tag bad>{wait}</Tag>}
          {`${group.session === undefined ? 'no session' : placeName(only)} · `}
          <code className="text-[10.5px]">{commandName(only)}</code>
          {only.agent === undefined ? '' : ` · ${only.agent}`}
          {only.age === undefined ? '' : ` ${ageText(only.age)}`}
        </p>
      ) : (
        <>
          <p className="text-muted-foreground mb-1 truncate text-[11px]">{groupMeta(group)}</p>
          <ul>
            {group.commands.filter(isNoticeableCommand).map(command => (
              <CommandRow
                key={`${command.kind}:${command.command}:${command.directory ?? ''}:${command.agent ?? ''}`}
                command={command}
              />
            ))}
          </ul>
          {group.commands.some(command => !isNoticeableCommand(command)) ? (
            <p className="text-muted-foreground text-[11px]">
              {`${group.commands.filter(command => !isNoticeableCommand(command)).length} small`}
            </p>
          ) : null}
        </>
      )}
    </li>
  )
}

/** OpenCode, Vltra, the idle test databases and the other services: muted, one line. */
function ServicesBlock({ services }: { readonly services: HostServices }) {
  const totals = servicesTotals(services)

  return (
    <section
      aria-label="Services"
      className="border-hairline text-muted-foreground mt-2.5 border-t pt-2"
    >
      <p className="grid grid-cols-[1fr_auto_auto] gap-x-3 text-[12.5px] leading-[1.3] font-semibold">
        <span>Services</span>
        <span className="text-right font-medium tabular-nums">
          {coresFigure(totals.cores)} cores
        </span>
        <span className="text-right font-medium tabular-nums">{gigabytes(totals.memory)} GB</span>
      </p>
      <p className="text-[11px]">{servicesText(services)}</p>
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
      <BrushCleaningIcon aria-hidden className="size-3.5 shrink-0" />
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

const memoryHeight = 12

/**
 * The last hour by minute: CPU as 60 bars of cores in use on the cores' scale (the dashed line at
 * the cores; a bar red when the load reached them: tasks queued for a core), up to two spikes named; under it memory (RAM + swap in use) as a thin row, red
 * where OpenCode or Vltra waited on memory; times under both. Fewer minutes (after a restart) sit
 * right, `since 13:40` above.
 */
export function HistoryGraph({
  history,
  cores,
  now: clock
}: {
  readonly history: HostHistory
  readonly cores: number
  readonly now: number
}) {
  const end = graphEnd(history, clock)
  const slots = historySlots(history, end)
  const scale = graphScale(history, cores)
  const start = end - (slots.length - 1) * 60_000
  const partial = history.since > start

  return (
    <section aria-label="Last hour" className="border-hairline mt-2.5 border-t pt-2">
      <p className="flex justify-between gap-3">
        <span className={cn(labelClass, 'text-[10px] leading-none tracking-[0.14em]')}>
          Last hour
        </span>
        {partial ? (
          <span className="text-muted-foreground text-[10.5px] leading-none">
            since {clockText(history.since)}
          </span>
        ) : null}
      </p>
      <div
        role="img"
        aria-label="CPU by minute"
        style={{ height: graphHeight }}
        className="border-border relative mt-1.5 flex items-end gap-px border-b"
      >
        {slots.map((slot, index) => (
          <i
            key={index}
            data-over={slot !== undefined && slot.load >= cores}
            style={{
              height:
                slot === undefined ? 0 : `${Math.max(1, (slot.cores / scale) * graphHeight)}px`
            }}
            className={cn(
              'block flex-1',
              slot !== undefined && slot.load >= cores ? 'bg-destructive' : 'bg-foreground'
            )}
          />
        ))}
        <span
          aria-hidden
          style={{ bottom: (cores / scale) * graphHeight }}
          className="border-muted-foreground absolute inset-x-0 border-t border-dashed opacity-60"
        />
        {history.spikes.map((spike, index) => {
          const slot = slotOf(spike.at, end)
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
              {spikeText(spike)}
            </span>
          )
        })}
      </div>
      <div
        role="img"
        aria-label="Memory by minute"
        style={{ height: memoryHeight }}
        className="mt-0.5 flex items-end gap-px"
      >
        {slots.map((slot, index) => (
          <i
            key={index}
            data-stalled={slot?.stalled === true}
            style={{
              height:
                slot === undefined || history.memoryTotal <= 0
                  ? 0
                  : `${Math.max(1, (slot.memory / history.memoryTotal) * memoryHeight)}px`
            }}
            className={cn(
              'block flex-1',
              slot?.stalled === true ? 'bg-destructive' : 'bg-(--chart-3)'
            )}
          />
        ))}
      </div>
      <p className="text-muted-foreground mt-1 flex justify-between text-[10.5px]">
        <span>{clockText(start)}</span>
        <span>CPU · memory</span>
        <span>{clockText(end)}</span>
      </p>
    </section>
  )
}

/**
 * The panel's body under the host's name: the bars, then who uses the machine from `usage` (while
 * it is read, a note), then the last hour from the summary. `limit` groups at most (`N more`).
 */
export function HostPanel({
  host,
  usage,
  now,
  limit,
  onOpened
}: {
  readonly host: HostSummary
  readonly usage: HostUsageState
  readonly now: number
  readonly limit?: number
  /** After a session link opened its session (the phone's sheet closes). */
  readonly onOpened?: () => void
}) {
  const read = usage === undefined || usage === 'unavailable' ? undefined : usage
  const groups = read?.groups ?? []
  const leftovers = read?.leftovers ?? []

  // The hover is a glance: groups using next to nothing wait behind `N more`.
  const shown = limit === undefined ? groups : groups.filter(isNoticeable).slice(0, limit)

  const more = groups.length - shown.length

  return (
    <>
      <UsageBars host={host} usage={read} />
      {read === undefined ? (
        <p className="text-muted-foreground border-hairline mt-2.5 border-t pt-2">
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
            <p className="text-muted-foreground mt-1.5 text-[11px]">{more} more</p>
          ) : null}
          <ServicesBlock services={read.services} />
        </>
      )}
      {host.history === undefined ? null : (
        <HistoryGraph history={host.history} cores={host.cores} now={now} />
      )}
      {leftovers.length === 0 ? null : <CleanupLine leftovers={leftovers} />}
    </>
  )
}
