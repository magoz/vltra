'use client'

import { useState } from 'react'
import type { MouseEvent, ReactNode } from 'react'
import {
  coresText,
  consumerName,
  cpuNote,
  cpuOverloaded,
  cpuPercent,
  memoryHeadline,
  memoryStalled,
  memoryText,
  placeText,
  spacePercent,
  spaceText,
  stallNote,
  uptimeText
} from '@/app/host-view'
import { Cells, labelClass } from '@/app/meter-cells'
import { isPlainClick } from '@/app/session-row'
import { filledCells, percentText } from '@/app/usage-view'
import { useHeaviest } from '@/app/use-host'
import type { Heaviest } from '@/app/use-host'
import { useVltra } from '@/app/vltra-context'
import { vltraHref } from '@/app/vltra-href'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import type { HostConsumer, HostSummary } from '@/lib/data/vltra/types'
import { cn } from '@/lib/utils'

/** `up 32 days · 32 cores`: beside the host's name in the panel and the sheet. */
export const hostFacts = (host: HostSummary) => `${uptimeText(host.uptime)} · ${host.cores} cores`

/**
 * One resource: its name, ten cells of what is used, `93%` and the absolute `30 / 32`. Its three
 * parts sit in the resources' grid (`contents`), so every row's cells line up.
 */
function ResourceRow({
  label,
  percent,
  detail,
  bad
}: {
  readonly label: string
  readonly percent: number
  readonly detail: string
  readonly bad: boolean
}) {
  return (
    <div className="contents">
      <span className="text-muted-foreground py-[5px] text-[10.5px] leading-none font-medium tracking-[0.12em] uppercase">
        {label}
      </span>
      <Cells
        filled={filledCells(percent, 100, 10)}
        total={10}
        low={bad}
        label={label}
        value={percent}
      />
      <span className="py-[5px] text-right whitespace-nowrap tabular-nums">
        <span className={cn(bad && 'text-destructive')}>{percentText(percent)}%</span>{' '}
        <small className="text-muted-foreground text-[11px]">{detail}</small>
      </span>
    </div>
  )
}

/** A line under a row, aligned with its cells. */
function Note({ bad = false, children }: { readonly bad?: boolean; readonly children: ReactNode }) {
  return (
    <p
      className={cn(
        'col-span-2 col-start-2 pt-0.5 pb-2 text-[11.5px]',
        bad ? 'text-destructive' : 'text-muted-foreground'
      )}
    >
      {children}
    </p>
  )
}

/**
 * CPU (load over cores, red once every core is busy; the load averages and CPU stall under it),
 * RAM, swap (red while OpenCode or Vltra stall on memory; who waits on memory under it, red or
 * muted, `stallNote`) and the launcher roots' disk.
 */
export function HostResources({ host }: { readonly host: HostSummary }) {
  const stalled = memoryStalled(host)
  const stall = stallNote(host)

  return (
    <div
      aria-label="Resources"
      role="group"
      className="grid grid-cols-[52px_1fr_auto] items-center gap-x-2.5"
    >
      <ResourceRow
        label="CPU"
        percent={cpuPercent(host)}
        detail={`${Math.round(host.load.one)} / ${host.cores}`}
        bad={cpuOverloaded(host)}
      />
      <Note>{cpuNote(host)}</Note>
      {host.memory === undefined ? null : (
        <>
          <ResourceRow
            label="RAM"
            percent={spacePercent(host.memory)}
            detail={spaceText(host.memory)}
            bad={stalled && host.swap === undefined}
          />
          {host.swap === undefined && stall !== undefined ? (
            <Note bad={stall.bad}>{stall.text}</Note>
          ) : null}
        </>
      )}
      {host.swap === undefined ? null : (
        <>
          <ResourceRow
            label="Swap"
            percent={spacePercent(host.swap)}
            detail={spaceText(host.swap)}
            bad={stalled}
          />
          {stall === undefined ? null : <Note bad={stall.bad}>{stall.text}</Note>}
        </>
      )}
      {host.disk === undefined ? null : (
        <ResourceRow
          label="Disk"
          percent={spacePercent(host.disk)}
          detail={spaceText(host.disk)}
          bad={false}
        />
      )}
    </div>
  )
}

/** A group's second line, a link to its session when one lives there. */
function ConsumerPlace({
  consumer,
  onOpened
}: {
  readonly consumer: HostConsumer
  readonly onOpened?: (() => void) | undefined
}) {
  const { nav } = useVltra()
  const { place } = consumer
  const text = placeText(consumer)
  const className = 'text-muted-foreground col-span-3 truncate text-[11px]'

  if (place.kind !== 'checkout' || place.session === undefined) {
    return (
      <span title={text} className={className}>
        {text}
      </span>
    )
  }

  const id = place.session.id

  return (
    <a
      href={vltraHref('agents', { session: id })}
      title={text}
      onClick={(event: MouseEvent) => {
        if (!isPlainClick(event)) return

        event.preventDefault()
        nav.openSession(id)
        onOpened?.()
      }}
      className={cn(
        className,
        'hover:text-foreground focus-visible:ring-ring/50 underline-offset-2 outline-none hover:underline focus-visible:ring-[3px]'
      )}
    >
      {text}
    </a>
  )
}

/**
 * The five process groups taking most of the host (`GET /api/vltra/host/heaviest`): name (`workerd
 * ×2`), cores and memory, then where it runs (`repo · branch · session`, linked to the session).
 */
export function HeaviestList({
  heaviest,
  onOpened,
  className
}: {
  readonly heaviest: Heaviest
  /** After a session link opened its session (the phone's sheet closes). */
  readonly onOpened?: () => void
  readonly className?: string
}) {
  return (
    <section
      aria-label="Heaviest"
      className={cn('border-hairline mt-1.5 border-t pt-2', className)}
    >
      <h3 className={cn(labelClass, 'mb-1 leading-none')}>Heaviest</h3>
      {heaviest === undefined || heaviest === 'unavailable' ? (
        <p className="text-muted-foreground py-[5px]">
          {heaviest === undefined ? 'Reading processes…' : 'Processes unavailable'}
        </p>
      ) : (
        <ul>
          {heaviest.consumers.map(consumer => (
            <li
              key={`${consumer.name}:${placeText(consumer)}`}
              className="border-hairline grid grid-cols-[1fr_auto_auto] gap-x-3 gap-y-0.5 border-b py-[5px] last:border-b-0"
            >
              <span className="truncate">{consumerName(consumer)}</span>
              <span className="text-muted-foreground text-right tabular-nums">
                {coresText(consumer.cores)}
              </span>
              <span className="text-muted-foreground text-right tabular-nums">
                {memoryText(consumer.memory)}
              </span>
              <ConsumerPlace consumer={consumer} onOpened={onOpened} />
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

/** `CPU 93%`, red once every core is busy. */
function CpuFigure({ host }: { readonly host: HostSummary }) {
  const bad = cpuOverloaded(host)

  return (
    <span className={cn(bad && 'text-destructive')}>
      CPU <span className={cn(!bad && 'text-foreground')}>{percentText(cpuPercent(host))}%</span>
    </span>
  )
}

/**
 * The host's load at the right of the desktop header, after the usage line: `CPU 41% · RAM 38%`,
 * or `CPU 93% · swap 79%` while OpenCode or Vltra stall on memory (swap in red; another job
 * stalling alone leaves it RAM; CPU red once the 1-minute load reaches the cores). Hovering (or focusing) opens the panel, as the usage line's pools do: the
 * resources as cells, then the heaviest processes, read while it is open. Unlike the usage line it
 * stays under 84rem: two short figures fit beside the count line at any desktop width.
 */
export function HostLoad({ host }: { readonly host: HostSummary }) {
  const [open, setOpen] = useState(false)
  const heaviest = useHeaviest(open)
  const memory = memoryHeadline(host)

  return (
    <p aria-label="Host load" className="text-muted-foreground shrink-0 text-xs">
      <Tooltip open={open} onOpenChange={setOpen}>
        <TooltipTrigger
          delay={100}
          className="hover:text-foreground focus-visible:outline-ring cursor-default focus-visible:outline-1"
        >
          <CpuFigure host={host} />
          {memory === undefined ? null : (
            <>
              {' · '}
              <span className={cn(memory.bad && 'text-destructive')}>
                {memory.label}{' '}
                <span className={cn(!memory.bad && 'text-foreground')}>
                  {percentText(memory.percent)}%
                </span>
              </span>
            </>
          )}
        </TooltipTrigger>
        <TooltipContent className="w-[25rem] px-4 pt-3.5 pb-2.5 leading-[1.4]">
          <p className="mb-2.5 flex justify-between gap-4 text-[13px] leading-none font-semibold">
            <span>{host.hostname}</span>
            <span className="text-muted-foreground font-normal">{hostFacts(host)}</span>
          </p>
          <HostResources host={host} />
          <HeaviestList heaviest={heaviest} />
        </TooltipContent>
      </Tooltip>
    </p>
  )
}
