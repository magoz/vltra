import { cardBodyOf, skeletonCards } from '#domain/StatsCards'
import type { CardBody } from '#domain/StatsCards'
import type { View } from 'effect/ui'
import type { Html } from 'effect/ui/html'
import { cardGrid, Skeleton, StatsCard, tileGrid, wide } from './StatsFrames.ts'

// The Stats tab before its numbers arrive (the Next app's `stats-skeleton.tsx`): the same tiles and
// cards (titles, order, sizes) as the loaded page, so nothing moves when they fill in. No chart and
// no heatmap in here: the shell draws it while the tab's own code loads (its heatmaps as pulsing
// boxes), and the page draws it with the empty heatmaps once loaded (`HeatmapBodies`).

/** What the year calendar and the weekday × hour cards show before their counts. */
export type HeatmapBodies<M> = {
  readonly calendar: () => View.Input<M>
  readonly heatmap: () => View.Input<M>
}

/** The shell's: pulsing boxes about the empty heatmaps' size. */
export const pulsingHeatmaps = <M>(h: Html.H<M>): HeatmapBodies<M> => ({
  calendar: () => Skeleton(h, 'aspect-[53/8] w-full'),
  heatmap: () => Skeleton(h, 'h-[170px]')
})

/** A bar chart's box: the plot, then legend lines. */
export const BarsPlaceholder = <M>(h: Html.H<M>, legendLines: 0 | 1 | 2 = 0) =>
  h.div
    .class('flex flex-col gap-2')
    .children(
      Skeleton(h, 'h-44'),
      legendLines !== 0 &&
        h.div
          .class('flex flex-col gap-1')
          .children(Skeleton(h, 'h-4 w-2/3'), legendLines === 2 && Skeleton(h, 'h-4 w-1/3'))
    )

export const CardPlaceholder = <M>(h: Html.H<M>, body: CardBody, heatmaps: HeatmapBodies<M>) => {
  switch (body.kind) {
    case 'bars':
      return BarsPlaceholder(h, body.legendLines)
    case 'calendar':
      return heatmaps.calendar()
    case 'heatmap':
      return heatmaps.heatmap()
    case 'scatter':
      return Skeleton(h, 'h-56')
    case 'table':
      return h.div.class('flex flex-col gap-[7px]').children(
        Skeleton(h, 'h-4'),
        Array.from({ length: body.rows }, (_, index) => Skeleton(h, 'h-6').key(String(index)))
      )
  }
}

/** The skeleton's body for the card `title`, while the card waits to be drawn. */
export const CardBodyPlaceholder = <M>(h: Html.H<M>, title: string, heatmaps: HeatmapBodies<M>) =>
  h.div.attr('aria-hidden', 'true').children(CardPlaceholder(h, cardBodyOf(title), heatmaps))

/** A tile's lines at their text heights: label, value, detail, sparkline. */
const TilePlaceholder = <M>(h: Html.H<M>, index: number) =>
  h.div
    .key(String(index))
    .class('flex min-w-0 flex-col gap-0.5 border px-3 py-2')
    .children(
      Skeleton(h, 'h-4 w-16'),
      Skeleton(h, 'h-7 w-20'),
      Skeleton(h, 'h-4 w-24'),
      Skeleton(h, 'mt-1 h-6')
    )

/** The eight tiles and every card, empty. */
export const StatsSkeleton = <M>(h: Html.H<M>, heatmaps: HeatmapBodies<M>) =>
  h.div
    .attrs({ role: 'status', 'aria-label': 'Loading stats' })
    .class('flex flex-col gap-3')
    .children(
      // Placeholders only: the status names it; the frames stay out of the accessibility tree.
      h.div
        .attr('aria-hidden', 'true')
        .class('contents')
        .children(
          h.div
            .class(tileGrid)
            .children(Array.from({ length: 8 }, (_, index) => TilePlaceholder(h, index))),
          h.div.class(cardGrid).children(
            skeletonCards.map(card =>
              StatsCard(h, {
                title: card.title,
                detail: card.detail,
                className: card.wide === true ? wide : '',
                body: CardPlaceholder(h, card.body, heatmaps)
              })
            )
          )
        )
    )

/** The tab's column: it scrolls on the desktop, the page does on the phone. */
export const statsColumnClass = '@container min-h-0 min-w-0 flex-1 lg:overflow-y-auto'

/**
 * The whole tab while its code loads (the shell draws it): the controls' row as placeholders,
 * then `StatsSkeleton`, in the page's own frame.
 */
export const StatsPageSkeleton = <M>(h: Html.H<M>) =>
  h.div
    .attr('data-lazy-fallback', '')
    .class(statsColumnClass)
    .children(
      h.div
        .class('flex flex-col gap-3 p-3 lg:p-4')
        .children(
          h.div
            .class('flex flex-wrap items-center gap-x-5 gap-y-2')
            .children(Skeleton(h, 'h-7 w-60'), Skeleton(h, 'h-7 w-52'), Skeleton(h, 'h-3 w-40')),
          StatsSkeleton(h, pulsingHeatmaps(h))
        )
    )
