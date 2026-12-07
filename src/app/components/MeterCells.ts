import type { Html } from 'effect/ui/html'
import { cn } from '../kit/ClassNames.ts'

// The phone's meters and the host's rows draw their figures in the state markers' squares (the
// Next app's `meter-cells.tsx`).

/** The uppercase, tracked label of the phone's sections and meters. */
export const labelClass =
  'text-muted-foreground text-[10.5px] font-medium tracking-[0.16em] uppercase'

/**
 * A meter drawn in the state markers' squares: `total` cells, 2px apart, the first `filled` in ink
 * (red when `low`: a quota about to run out, a resource overloaded), the rest in the accent grey.
 * `label` and `value` (% left of a quota, % used of a resource) are for screen readers.
 */
export const Cells = <M>(
  h: Html.H<M>,
  options: {
    readonly filled: number
    readonly total: number
    readonly low: boolean
    readonly label: string
    readonly value: number
    readonly className?: string
  }
) =>
  h.span
    .attrs({
      role: 'meter',
      'aria-label': options.label,
      'aria-valuemin': '0',
      'aria-valuemax': '100',
      'aria-valuenow': String(Math.round(options.value)),
      'data-low': String(options.low)
    })
    .class(cn('flex gap-0.5', options.className))
    .children(
      Array.from({ length: options.total }, (_, index) =>
        h.span
          .key(String(index))
          .attr('data-filled', String(index < options.filled))
          .class(
            cn(
              'bg-accent h-1.5 flex-1',
              index < options.filled && (options.low ? 'bg-destructive' : 'bg-foreground')
            )
          )
      )
    )
