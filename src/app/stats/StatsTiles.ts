import { changeText, compactNumber } from '#domain/StatsFormat'
import { Schema } from 'effect'
import { UiSchema } from 'effect/ui'
import type { View } from 'effect/ui'
import { Html } from 'effect/ui/html'
import { sparkHeight, sparkPoints, sparkSpan } from './ChartGeometry.ts'

// The Stats tab's tiles (the Next app's `Tile` and `Sparkline` in `stats-card.tsx`): a headline
// number with its change and a sparkline of the range.

const SparklineMessage = UiSchema.TaggedEnum({
  EnteredBar: { index: Schema.Number },
  LeftLine: {}
})

/**
 * A word-sized line of a tile's values over the range (Tufte's sparkline), no axes. Hovering picks
 * the nearest bar: a guide, a dot, and its name and value above.
 */
export const Sparkline = Html.component({
  name: 'StatsSparkline',
  props: Schema.Struct({
    values: Schema.Array(Schema.Number),
    /** Each value's bar (`Tue, Oct 6`). */
    labels: Schema.Array(Schema.String)
  }),
  model: Schema.Struct({ hovered: Schema.NullOr(Schema.Number) }),
  message: SparklineMessage
}).make({
  init: () => ({ hovered: null }),
  update: {
    EnteredBar: ($, { index }) => $.evolve({ hovered: index }),
    LeftLine: $ => $.evolve({ hovered: null })
  },
  view: (h, model) => {
    const { values, labels } = h.props
    const points = sparkPoints(values)

    // Nothing to draw: an empty block, no height (the Next app's `null`).
    if (points.length === 0) return h.div

    const hovered = model.hovered === null ? undefined : points[model.hovered]
    const value = model.hovered === null ? undefined : values[model.hovered]

    return h.div
      .class('relative')
      .on('pointerleave', SparklineMessage.LeftLine())
      .children(
        h.svg
          .attrs({
            'aria-hidden': 'true',
            viewBox: `0 0 100 ${sparkHeight}`,
            preserveAspectRatio: 'none'
          })
          .class('text-foreground/70 block h-6 w-full')
          .children(
            hovered !== undefined &&
              h.line.key('guide').attrs({
                x1: String(hovered.x),
                x2: String(hovered.x),
                y1: '0',
                y2: String(sparkHeight),
                stroke: 'var(--border)',
                'vector-effect': 'non-scaling-stroke'
              }),
            h.polyline.key('line').attrs({
              points: points.map(point => `${point.x.toFixed(2)},${point.y.toFixed(2)}`).join(' '),
              fill: 'none',
              stroke: 'currentColor',
              'stroke-width': '1.5',
              'vector-effect': 'non-scaling-stroke'
            })
          ),
        // A stretch per value, halfway to its neighbours: the pointer picks the nearest.
        h.div.class('absolute inset-0').children(
          values.map((_, index) => {
            const span = sparkSpan(index, values.length)

            return h.span
              .key(String(index))
              .attr('data-bar', String(index))
              .class('absolute inset-y-0')
              .style({ left: `${span.left}%`, width: `${span.width}%` })
              .on('pointerenter', SparklineMessage.EnteredBar({ index }))
          })
        ),
        hovered !== undefined &&
          value !== undefined &&
          model.hovered !== null && [
            // Out of the stretched SVG, so the dot stays round.
            h.span
              .key('dot')
              .attr('aria-hidden', 'true')
              .class(
                'bg-foreground pointer-events-none absolute size-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full'
              )
              .style({ left: `${hovered.x}%`, top: `${(100 * hovered.y) / sparkHeight}%` }),
            h.span
              .key('tip')
              .attr('role', 'tooltip')
              .class(
                'border-border bg-popover text-popover-foreground pointer-events-none absolute bottom-full z-10 mb-1 -translate-x-1/2 border px-2 py-1 font-mono text-xs whitespace-nowrap tabular-nums'
              )
              .style({ left: `clamp(4.5rem, ${hovered.x}%, calc(100% - 4.5rem))` })
              .children(`${labels[model.hovered] ?? ''} · ${compactNumber(value)}`)
          ]
      )
  }
})

/** A tile's values over the range, each with its bar's name. */
export type TrendLine = {
  readonly values: ReadonlyArray<number>
  readonly labels: ReadonlyArray<string>
}

/**
 * One headline number, with what it counts under it, its change against the period before
 * (`+12%`, neither good nor bad, so in plain ink) and a sparkline of the range.
 */
export const Tile = <M>(
  h: Html.H<M>,
  options: {
    readonly label: string
    readonly value: string
    readonly detail?: View.Input<M>
    /** Exact numbers on hover. */
    readonly title?: string
    /** Percent against the previous range. */
    readonly change?: number | undefined
    readonly trend?: TrendLine
  }
) =>
  h.div
    .key(options.label)
    .attrs({ 'data-tile': options.label, title: options.title })
    .class('flex min-w-0 flex-col gap-0.5 border px-3 py-2')
    .children(
      h.dt.class('text-muted-foreground truncate text-xs').children(options.label),
      h.dd
        .class('flex items-baseline gap-2')
        .children(
          h.span.class('text-lg font-semibold tabular-nums').children(options.value),
          options.change !== undefined &&
            h.span
              .attr('title', 'vs the range before')
              .class('text-muted-foreground text-xs tabular-nums')
              .children(changeText(options.change))
        ),
      options.detail !== undefined &&
        h.dd.class('text-muted-foreground truncate text-xs').children(options.detail),
      options.trend !== undefined &&
        h.dd.class('mt-1').children(
          Sparkline(h, {
            key: options.label,
            props: { values: options.trend.values, labels: options.trend.labels }
          })
        )
    )
