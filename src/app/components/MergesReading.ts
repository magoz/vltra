import { isAlarming } from '#domain/MergesView'
import type { MergesReading as Reading } from '#domain/MergesView'
import type { Html } from 'effect/ui/html'
import { cn } from '../kit/ClassNames.ts'

// The reading's form, alone so it changes in one place: the header's button and the phone's meter
// column draw it.

/**
 * `Merges 3·2` as the host load writes `CPU 41%`: the word muted, what runs in ink, what waits
 * muted; the figures red while a merge or `main` failed; the word alone, muted, when nothing runs,
 * waits or failed; nothing in ink after a minute without a fresh read.
 */
export const MergesReading = <M>(h: Html.H<M>, reading: Reading) => {
  if (reading.idle) return ['Merges']

  const failing = isAlarming(reading)

  return [
    'Merges\u00a0',
    h.span
      .class(cn(failing && 'text-destructive'))
      .children(
        h.span
          .class(cn(!failing && !reading.stale && 'text-foreground'))
          .children(String(reading.running)),
        '·',
        String(reading.waiting)
      )
  ]
}

/**
 * The phone's meter column's figure under its label: `3·2` (running · waiting) as the header's,
 * `idle` with nothing running, waiting or failed.
 */
export const MergesFigure = <M>(h: Html.H<M>, reading: Reading) =>
  reading.idle
    ? ['idle']
    : [
        String(reading.running),
        h.span.class('text-muted-foreground font-normal').children('·'),
        String(reading.waiting)
      ]
