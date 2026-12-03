'use client'

import { useState } from 'react'
import { HostFacts, HostPanel, hoverGroups } from '@/app/host-panel'
import { cpuOverloaded, cpuPercent, memoryHeadline } from '@/app/host-view'
import { percentText } from '@/app/usage-view'
import { useHostUsage } from '@/app/use-host'
import { useVltra } from '@/app/vltra-context'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import type { HostSummary } from '@/lib/data/vltra/types'
import { cn } from '@/lib/utils'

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
 * stalling alone leaves it RAM; CPU red once the 1-minute load reaches the cores). Hovering (or
 * focusing) opens the panel (`HostPanel`, five busy groups at most), as the usage line's pools do:
 * at most 70% of the window tall, only its middle scrolling; the pointer can move into it (Base UI
 * keeps a tooltip's popup hoverable) to scroll it or follow a link. Unlike the usage line it stays
 * under 84rem: two short figures fit beside the count line at any width.
 */
export function HostLoad({ host }: { readonly host: HostSummary }) {
  const [open, setOpen] = useState(false)
  const usage = useHostUsage(open)
  const memory = memoryHeadline(host)
  const { now } = useVltra()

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
        <TooltipContent className="flex max-h-[min(70vh,var(--available-height))] w-[29rem] flex-col overflow-y-auto px-4 pt-3 pb-3 leading-[1.4]">
          <p className="border-hairline flex shrink-0 items-baseline justify-between gap-4 border-b pb-2 leading-none">
            <span className="text-[13px] font-semibold">{host.hostname}</span>
            <span className="text-muted-foreground truncate text-[11px]">
              <HostFacts host={host} />
            </span>
          </p>
          <HostPanel host={host} usage={usage} now={now} limit={hoverGroups} className="pt-2" />
        </TooltipContent>
      </Tooltip>
    </p>
  )
}
