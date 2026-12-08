import type { View } from 'effect/ui'
import type { Html } from 'effect/ui/html'
import { cn } from '../kit/ClassNames.ts'

// The Stats tab's frames (the Next app's `stats-card.tsx`): bordered cards, the grids they and the
// tiles sit in, the skeleton's pulsing boxes. Nothing else, so the shell draws the tab's skeleton
// with them while the tab's own code loads, without pulling the charts into its chunk.

/** The tiles' grid: two, four, then all eight in a row (by the page's own width). */
export const tileGrid = 'grid grid-cols-2 gap-2 @lg:grid-cols-4 @5xl:grid-cols-8'

/**
 * The cards' grid by the page's own width: one column, two from 56rem, three from 80rem (two
 * columns are too wide on a big screen). `wide` cards take two of three: the tools table (its row
 * filled by the outcomes table).
 */
export const cardGrid = 'grid gap-3 @4xl:grid-cols-2 @7xl:grid-cols-3'

export const wide = '@7xl:col-span-2'

/** A pulsing box where something will be (the Next app's `Skeleton`). */
export const Skeleton = <M>(h: Html.H<M>, className: string) =>
  h.div
    .attr('data-slot', 'skeleton')
    .class(cn('bg-muted animate-pulse rounded-md motion-reduce:animate-none', className))

/** A titled card, like the Projects cards: hairline border, title row, content. */
export const StatsCard = <M>(
  h: Html.H<M>,
  options: {
    readonly title: string
    /** Muted text after the title: what is counted. */
    readonly detail?: string | undefined
    /** Controls at the title row's end (the year calendar's layers). */
    readonly actions?: View.Input<M> | undefined
    readonly className?: string | undefined
    readonly body: View.Input<M>
  }
) =>
  h.section
    .key(options.title)
    .attr('aria-label', options.title)
    .class(cn('bg-background min-w-0 border', options.className))
    .children(
      h.div.class('flex items-center gap-2 border-b px-3 py-2').children(
        // The title stays on one line; the detail gives way (in full on hover).
        h.h3
          .class('flex min-w-0 flex-1 items-baseline gap-2')
          .children(
            h.span.class('shrink-0 font-semibold whitespace-nowrap').children(options.title),
            options.detail !== undefined &&
              h.span
                .attr('title', options.detail)
                .class('text-muted-foreground min-w-0 truncate text-xs')
                .children(options.detail)
          ),
        options.actions
      ),
      h.div.class('p-3').children(options.body)
    )
