import { cn } from '@/lib/utils'

// The phone's meters and the host's rows draw their figures in the state markers' squares.

/** The uppercase, tracked label of the phone's sections and meters. */
export const labelClass =
  'text-muted-foreground text-[10.5px] font-medium tracking-[0.16em] uppercase'

/**
 * A meter drawn in the state markers' squares: `total` cells, 2px apart, the first `filled` in ink
 * (red when `low`: a quota about to run out,
 * a resource overloaded), the rest in the accent grey.
 */
export function Cells({
  filled,
  total,
  low,
  label,
  value,
  className
}: {
  readonly filled: number
  readonly total: number
  readonly low: boolean
  /** The meter's name for screen readers. */
  readonly label: string
  /** The figure (% left of a quota, % used of a resource), for screen readers. */
  readonly value: number
  readonly className?: string
}) {
  return (
    <span
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(value)}
      data-low={low}
      className={cn('flex gap-0.5', className)}
    >
      {Array.from({ length: total }, (_, index) => (
        <span
          key={index}
          data-filled={index < filled}
          className={cn(
            'bg-accent h-1.5 flex-1',
            index < filled && (low ? 'bg-destructive' : 'bg-foreground')
          )}
        />
      ))}
    </span>
  )
}
