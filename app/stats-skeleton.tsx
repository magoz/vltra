'use client'

import { useState } from 'react'
import { useVltra } from '@/app/vltra-context'
import { cardGrid, StatsCard, tileGrid, wide } from '@/app/stats-card'
import { CalendarHeatmap, HourHeatmap } from '@/app/stats-heatmaps'
import { browserTimeZone } from '@/app/use-stats'
import { Skeleton } from '@/components/ui/skeleton'
import { barsBody, skeletonCards } from '@/domain/StatsCards'
import type { CardBody } from '@/domain/StatsCards'
import { hourGrid, yearWeeks } from '@/domain/StatsView'

// The Stats tab before its numbers arrive: the same tiles and cards (titles, order, sizes) as the
// loaded page, so nothing moves when they fill in. No chart library: the tab's lazy chunk shows it
// while it loads too.

/** The year calendar with no steps yet, pulsing, at its final size (no hover tips). */
export function CalendarPlaceholder({ now }: { readonly now: number }) {
  const [timeZone] = useState(browserTimeZone)
  const [weeks] = useState(() => yearWeeks(new Map(), now, timeZone))

  return (
    <div role="status" aria-label="Loading the year" className="pointer-events-none animate-pulse">
      <div aria-hidden="true">
        <CalendarHeatmap weeks={weeks} noun="done" />
      </div>
    </div>
  )
}

/** The weekday × hour grid with nothing in it yet, pulsing, at its final size. */
export function HeatmapPlaceholder() {
  const [grid] = useState(() => hourGrid([], 'UTC'))

  return (
    <div role="status" aria-label="Loading hours" className="pointer-events-none animate-pulse">
      <div aria-hidden="true">
        <HourHeatmap grid={grid} noun="prompts" />
      </div>
    </div>
  )
}

/** A bar chart's box (`TimeBars`, `HourBars`, `CategoryBars`): the plot, then legend lines. */
export function BarsPlaceholder({ legendLines = 0 }: { readonly legendLines?: 0 | 1 | 2 }) {
  return (
    <div className="flex flex-col gap-2">
      <Skeleton className="h-44" />
      {legendLines === 0 ? null : (
        <div className="flex flex-col gap-1">
          <Skeleton className="h-4 w-2/3" />
          {legendLines === 2 ? <Skeleton className="h-4 w-1/3" /> : null}
        </div>
      )}
    </div>
  )
}

function CardPlaceholder({ body, now }: { readonly body: CardBody; readonly now: number }) {
  switch (body.kind) {
    case 'bars':
      return <BarsPlaceholder legendLines={body.legendLines} />
    case 'calendar':
      return <CalendarPlaceholder now={now} />
    case 'heatmap':
      return <HeatmapPlaceholder />
    case 'scatter':
      return <Skeleton className="h-56" />
    case 'table':
      return (
        <div className="flex flex-col gap-[7px]">
          <Skeleton className="h-4" />
          {Array.from({ length: body.rows }, (_, index) => (
            <Skeleton key={index} className="h-6" />
          ))}
        </div>
      )
  }
}

/**
 * The skeleton's body for the loaded page's card `title` (a plain bar box for one it does not
 * list), while the card waits to be drawn (`StatsCard`'s `placeholder`).
 */
export function CardBodyPlaceholder({
  title,
  now
}: {
  readonly title: string
  readonly now: number
}) {
  const card = skeletonCards.find(entry => entry.title === title)

  return (
    <div aria-hidden="true">
      <CardPlaceholder body={card?.body ?? barsBody(0)} now={now} />
    </div>
  )
}

/** A tile's lines at their text heights: label, value, detail, sparkline (`Tile`). */
function TilePlaceholder() {
  return (
    <div className="flex min-w-0 flex-col gap-0.5 border px-3 py-2">
      <Skeleton className="h-4 w-16" />
      <Skeleton className="h-7 w-20" />
      <Skeleton className="h-4 w-24" />
      <Skeleton className="mt-1 h-6" />
    </div>
  )
}

/** The eight tiles and every card, empty. */
export function StatsSkeleton() {
  const { now } = useVltra()

  return (
    <div role="status" aria-label="Loading stats" className="flex flex-col gap-3">
      {/* Placeholders only: the status names it; the frames stay out of the accessibility tree. */}
      <div aria-hidden="true" className="contents">
        <div className={tileGrid}>
          {Array.from({ length: 8 }, (_, index) => (
            <TilePlaceholder key={index} />
          ))}
        </div>
        <div className={cardGrid}>
          {skeletonCards.map(card => (
            <StatsCard
              key={card.title}
              title={card.title}
              detail={card.detail}
              className={card.wide === true ? wide : ''}
            >
              <CardPlaceholder body={card.body} now={now} />
            </StatsCard>
          ))}
        </div>
      </div>
    </div>
  )
}

/**
 * The whole tab while its code loads (`current-tab.tsx`): the controls' row as placeholders, then
 * `StatsSkeleton`, in the page's own frame.
 */
export function StatsPageSkeleton() {
  return (
    <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
      <div className="@container min-h-0 min-w-0 flex-1 lg:overflow-y-auto">
        <div className="flex flex-col gap-3 p-3 lg:p-4">
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
            <Skeleton className="h-7 w-60" />
            <Skeleton className="h-7 w-52" />
            <Skeleton className="h-3 w-40" />
          </div>
          <StatsSkeleton />
        </div>
      </div>
    </div>
  )
}
