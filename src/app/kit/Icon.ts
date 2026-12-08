import type { Html } from 'effect/ui/html'
import { cn } from './ClassNames.ts'

/**
 * The icons the Next app draws with `lucide-react` (ISC licence), copied from its installed version
 * path for path, drawn the way it draws them: an inline 24 × 24 SVG, stroked in `currentColor`,
 * 2 wide, round caps and joins. Inline SVG rather than o-o's CSS masks, so both apps paint the same
 * pixels (parity, plans/effect-ui-port.md). Add one by copying its `__iconData.node`.
 */
const icons = {
  plus: ['M5 12h14', 'M12 5v14'],
  funnel: [
    'M10 20a1 1 0 0 0 .553.895l2 1A1 1 0 0 0 14 21v-7a2 2 0 0 1 .517-1.341L21.74 4.67A1 1 0 0 0 21 3H3a1 1 0 0 0-.742 1.67l7.225 7.989A2 2 0 0 1 10 14z'
  ],
  chevronsUpDown: ['m7 15 5 5 5-5', 'm7 9 5-5 5 5'],
  search: ['m21 21-4.34-4.34'],
  check: ['M20 6 9 17l-5-5'],
  chevronLeft: ['m15 18-6-6 6-6'],
  chevronRight: ['m9 18 6-6-6-6'],
  chevronDown: ['m6 9 6 6 6-6'],
  chevronUp: ['m18 15-6-6-6 6'],
  x: ['M18 6 6 18', 'm6 6 12 12'],
  settings: [
    'M9.671 4.136a2.34 2.34 0 0 1 4.659 0 2.34 2.34 0 0 0 3.319 1.915 2.34 2.34 0 0 1 2.33 4.033 2.34 2.34 0 0 0 0 3.831 2.34 2.34 0 0 1-2.33 4.033 2.34 2.34 0 0 0-3.319 1.915 2.34 2.34 0 0 1-4.659 0 2.34 2.34 0 0 0-3.32-1.915 2.34 2.34 0 0 1-2.33-4.033 2.34 2.34 0 0 0 0-3.831A2.34 2.34 0 0 1 6.35 6.051a2.34 2.34 0 0 0 3.319-1.915'
  ],
  ellipsis: [],
  circleCheck: ['m16 9-5.5 5.5L8 12'],
  octagonX: [
    'm15 9-6 6',
    'M2.586 16.726A2 2 0 0 1 2 15.312V8.688a2 2 0 0 1 .586-1.414l4.688-4.688A2 2 0 0 1 8.688 2h6.624a2 2 0 0 1 1.414.586l4.688 4.688A2 2 0 0 1 22 8.688v6.624a2 2 0 0 1-.586 1.414l-4.688 4.688a2 2 0 0 1-1.414.586H8.688a2 2 0 0 1-1.414-.586z',
    'm9 9 6 6'
  ]
} satisfies Record<string, ReadonlyArray<string>>

/** Circles drawn after the paths (lucide's `circle` nodes). */
const circles: Partial<
  Record<IconName, ReadonlyArray<{ readonly cx: string; readonly cy: string; readonly r: string }>>
> = {
  search: [{ cx: '11', cy: '11', r: '8' }],
  circleCheck: [{ cx: '12', cy: '12', r: '10' }],
  settings: [{ cx: '12', cy: '12', r: '3' }],
  ellipsis: [
    { cx: '12', cy: '12', r: '1' },
    { cx: '19', cy: '12', r: '1' },
    { cx: '5', cy: '12', r: '1' }
  ]
}

export type IconName = keyof typeof icons

/**
 * A decorative icon (`aria-hidden`): name what it stands for in the control's text. `className`
 * sizes it (`size-4` unless given) and colours it (`currentColor`); `strokeWidth` is lucide's
 * prop (2 unless given).
 */
export const Icon = <M>(h: Html.H<M>, name: IconName, className?: string, strokeWidth = 2) => {
  const shown = circles[name] ?? []

  return h.svg
    .attrs({
      xmlns: 'http://www.w3.org/2000/svg',
      width: '24',
      height: '24',
      viewBox: '0 0 24 24',
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': String(strokeWidth),
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
      'aria-hidden': 'true'
    })
    .class(cn('size-4 shrink-0', className))
    .children(
      shown.map(circle => h.circle.key(`${circle.cx}:${circle.cy}`).attrs(circle)),
      icons[name].map(d => h.path.key(d).attr('d', d))
    )
}
