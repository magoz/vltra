import { compactNumber, durationText, percentValue } from '#domain/StatsFormat'
import { restKey } from '#domain/StatsView'
import { Schema } from 'effect'
import { Mount, UiSchema } from 'effect/ui'
import type { View } from 'effect/ui'
import { Html } from 'effect/ui/html'
import { cn } from '../kit/ClassNames.ts'
import {
  bandAt,
  bands,
  barFrame,
  everyNthLabel,
  fittedLabels,
  fixedTicks,
  logScale,
  logTicks,
  niceTicks,
  plotOf,
  scatterFrame,
  stackedSegments,
  tipPlace,
  tipSize,
  unmeasuredWidth,
  valueY
} from './ChartGeometry.ts'
import type { AxisLabel, Plot } from './ChartGeometry.ts'
import { ChartPointer, ChartPointerEvent } from './StatsMounts.ts'

// The Stats tab's charts (the Next app's `stats-charts.tsx`, Recharts there): bars over time,
// distributions and the hours as bars, the tokens × length scatter, drawn in SVG at the width the
// page gives them (`ChartGeometry.ts`), with a tooltip per bar or dot; share tables and legends in
// HTML. Ink colours only; red for failures.

const inks = [
  'var(--chart-1)',
  'var(--chart-2)',
  'var(--chart-3)',
  'var(--chart-4)',
  'var(--chart-5)'
]

/** A series' colour: ink by rank, the rest faint. */
export const seriesColor = (key: string, index: number): string =>
  key === restKey ? 'var(--chart-rest)' : (inks[index % inks.length] ?? 'currentColor')

const tipClass =
  'border-border bg-popover text-popover-foreground pointer-events-none absolute top-0 left-0 z-10 border px-2.5 py-1.5 font-mono text-xs whitespace-nowrap tabular-nums'

const tickColor = 'var(--muted-foreground)'

/** Half a value label's line (11px at 1.5): the least a label's middle sits from the top. */
const labelHalfHeight = 8.25

const at = (value: number) => String(Math.round(value * 100) / 100)

/** The value axis' labels (right-aligned against the plot) and the time axis' (under it). */
const axisLabels = <M>(
  h: Html.H<M>,
  plot: Plot,
  yTicks: ReadonlyArray<{ readonly y: number; readonly text: string }>,
  xLabels: ReadonlyArray<AxisLabel>
) => [
  h.g.key('y-ticks').children(
    yTicks.map(tick =>
      h.svgText
        .key(`y-${tick.text}-${at(tick.y)}`)
        .attrs({
          x: at(plot.left - 8),
          // The top one kept inside the chart (Recharts moves it down to its half height).
          y: at(Math.max(tick.y, labelHalfHeight)),
          dy: '0.355em',
          'text-anchor': 'end',
          fill: tickColor,
          'font-size': '11'
        })
        .children(tick.text)
    )
  ),
  h.g.key('x-ticks').children(
    xLabels.map(label =>
      h.svgText
        .key(`x-${label.index}`)
        .attrs({
          x: at(label.x),
          y: at(plot.bottom + 12),
          dy: '0.71em',
          'text-anchor': 'middle',
          fill: tickColor,
          'font-size': '11'
        })
        .children(label.text)
    )
  )
]

/** Horizontal hairlines at the value ticks. */
const horizontalGrid = <M>(h: Html.H<M>, plot: Plot, ys: ReadonlyArray<number>) =>
  h.g.key('grid').children(
    ys.map((y, index) =>
      h.line.key(String(index)).attrs({
        x1: at(plot.left),
        x2: at(plot.right),
        y1: at(y),
        y2: at(y),
        stroke: 'var(--hairline)'
      })
    )
  )

const axisLine = <M>(h: Html.H<M>, plot: Plot) =>
  h.line.key('axis').attrs({
    x1: at(plot.left),
    x2: at(plot.right),
    y1: at(plot.bottom),
    y2: at(plot.bottom),
    stroke: 'var(--border)'
  })

// --- bars ---------------------------------------------------------------------------------------

export const BarSeries = Schema.Struct({
  key: Schema.String,
  name: Schema.String,
  color: Schema.String
})

export type BarSeries = typeof BarSeries.Type

/** One bar: its axis label, its tooltip's title, a value per series. */
export const BarRow = Schema.Struct({
  label: Schema.String,
  title: Schema.String,
  values: Schema.Array(Schema.Number)
})

export type BarRow = typeof BarRow.Type

/** How the bars' values read (axis and tooltip): `806`, `15.7K`; or `12%`. */
export const ValueFormat = Schema.Literals(['compact', 'percent'])

export type ValueFormat = typeof ValueFormat.Type

const formatted = (format: ValueFormat, value: number) =>
  format === 'percent' ? percentValue(value) : compactNumber(value)

export const BarsProps = Schema.Struct({
  rows: Schema.Array(BarRow),
  series: Schema.Array(BarSeries),
  format: ValueFormat,
  /** The value axis' top when the values have one (100 for shares); else it fits the data. */
  max: Schema.NullOr(Schema.Number),
  /** Every `labelStep`th axis label (the hours); else those that fit, `labelGap` apart. */
  labelStep: Schema.NullOr(Schema.Number),
  labelGap: Schema.Number,
  /**
   * What one bar counts (`sessions`): its tooltip says `3 sessions`; none: the tooltip lists the
   * series that bar has, with a total when stacked.
   */
  noun: Schema.NullOr(Schema.String),
  /** A legend under the plot (stacked bars). */
  legend: Schema.Boolean
})

export type BarsProps = typeof BarsProps.Type

const PointerSchema = Schema.Struct({ x: Schema.Number, y: Schema.Number })

const ChartModel = Schema.Struct({
  width: Schema.Number,
  pointer: Schema.NullOr(PointerSchema)
})

type ChartModel = typeof ChartModel.Type

const BarsMessage = UiSchema.TaggedEnum({ Pointed: { event: ChartPointerEvent } })

const ScatterMessage = UiSchema.TaggedEnum({
  Pointed: { event: ChartPointerEvent },
  EnteredDot: { id: Schema.String },
  LeftDot: {}
})

const pointed = (model: ChartModel, event: ChartPointerEvent): ChartModel =>
  ChartPointerEvent.match(event, {
    Resized: ({ width }) => (width > 0 ? { ...model, width } : model),
    Moved: ({ x, y }) => ({ ...model, pointer: { x, y } }),
    Left: () => ({ ...model, pointer: null })
  })

/** The series a bar has, top of the stack first; the total when more than one. */
const seriesTip = (props: BarsProps, row: BarRow) => {
  const values = props.series.flatMap((series, index) => {
    const value = row.values[index] ?? 0

    return value > 0 ? [{ series, value }] : []
  })

  const total = values.reduce((sum, item) => sum + item.value, 0)
  const showTotal = props.series.length > 1 && values.length > 1

  return { values: values.toReversed(), total, showTotal }
}

const barsTipSize = (props: BarsProps, row: BarRow) => {
  if (props.noun !== null) {
    const line = `${formatted(props.format, row.values[0] ?? 0)} ${props.noun}`

    return tipSize(
      [
        { characters: row.title.length, extra: 0 },
        { characters: line.length, extra: 0 }
      ],
      4
    )
  }

  const tip = seriesTip(props, row)

  return tipSize(
    [
      { characters: row.title.length, extra: 0 },
      ...(tip.values.length === 0 ? [{ characters: 4, extra: 0 }] : []),
      ...tip.values.map(item => ({
        characters:
          Math.min(item.series.name.length, 35) + formatted(props.format, item.value).length,
        extra: 36
      })),
      ...(tip.showTotal
        ? [{ characters: 5 + formatted(props.format, tip.total).length, extra: 12 }]
        : [])
    ],
    4 + (tip.showTotal ? 9 : 0)
  )
}

/**
 * Bars (one per row), stacked by series, on a value axis from zero, each with its tooltip on hover
 * (hover, a tap): the bar's title and its series' values, or what it counts. A legend under it when
 * stacked.
 */
export const Bars = Html.component({
  name: 'StatsBars',
  props: BarsProps,
  model: ChartModel,
  message: BarsMessage
}).make({
  init: () => ({ width: unmeasuredWidth, pointer: null }),
  update: {
    Pointed: ($, { event }) => pointed($.model, event)
  },
  view: (h, model) => {
    const props = h.props
    const plot = plotOf(barFrame, model.width)
    const totals = props.rows.map(row => row.values.reduce((sum, value) => sum + value, 0))
    // Bars over time with nothing in them drew no value labels in the Next app (Recharts), its
    // distributions 0–4: kept as they were.
    const empty = props.noun === null && totals.every(total => total === 0)
    const ticks = props.max === null ? niceTicks(Math.max(0, ...totals)) : fixedTicks(props.max)
    const columns = bands(plot, props.rows.length)

    const placed = columns.map((band, index) => ({
      x: band.center,
      text: props.rows[index]?.label ?? ''
    }))

    const xLabels =
      props.labelStep === null
        ? fittedLabels(plot, placed, props.labelGap)
        : everyNthLabel(placed, props.labelStep)

    const pointer = model.pointer

    const active =
      pointer === null || pointer.y < plot.top || pointer.y > plot.bottom
        ? undefined
        : bandAt(plot, props.rows.length, pointer.x)

    const activeRow = active === undefined ? undefined : props.rows[active]
    const activeBand = active === undefined ? undefined : columns[active]

    const tip =
      activeRow === undefined || activeBand === undefined || pointer === null
        ? undefined
        : tipPlace({ x: activeBand.center, y: pointer.y }, barsTipSize(props, activeRow), plot)

    return h.div.class('flex min-w-0 flex-col gap-2').children(
      h.div
        .attr('data-slot', 'chart')
        .class('relative h-44 w-full min-w-0 text-xs')
        .onMount(ChartPointer({}).pipe(Mount.map(event => BarsMessage.Pointed({ event }))))
        .children(
          h.svg
            .attrs({
              width: String(model.width),
              height: String(barFrame.height),
              viewBox: `0 0 ${model.width} ${barFrame.height}`
            })
            .class('block overflow-visible')
            .children(
              // Nothing over time: no value labels, one hairline on top (as Recharts drew it).
              horizontalGrid(
                h,
                plot,
                empty ? [plot.top] : ticks.map(tick => valueY(plot, ticks, tick))
              ),
              activeBand !== undefined &&
                h.rect.key('cursor').attrs({
                  x: at(activeBand.start),
                  y: at(plot.top),
                  width: at(activeBand.size),
                  height: at(plot.height),
                  fill: 'var(--accent)'
                }),
              h.g.key('bars').children(
                props.rows.map((row, index) => {
                  const band = columns[index]

                  return h.g.key(String(index)).children(
                    band === undefined
                      ? []
                      : stackedSegments(plot, ticks, row.values).map(segment =>
                          h.rect.key(String(segment.series)).attrs({
                            x: at(band.barX),
                            y: at(segment.y),
                            width: at(band.barWidth),
                            height: at(segment.height),
                            fill: props.series[segment.series]?.color ?? 'var(--chart-1)'
                          })
                        )
                  )
                })
              ),
              axisLine(h, plot),
              axisLabels(
                h,
                plot,
                empty
                  ? []
                  : ticks.map(tick => ({
                      y: valueY(plot, ticks, tick),
                      text: formatted(props.format, tick)
                    })),
                xLabels
              )
            ),
          activeRow !== undefined &&
            tip !== undefined &&
            h.div
              .attr('role', 'tooltip')
              .class(tipClass)
              .style({ transform: `translate(${at(tip.left)}px, ${at(tip.top)}px)` })
              .children(
                h.p.class('text-muted-foreground mb-1').children(activeRow.title),
                props.noun === null
                  ? seriesTipRows(h, props, activeRow)
                  : h.p.children(
                      `${formatted(props.format, activeRow.values[0] ?? 0)} ${props.noun}`
                    )
              )
        ),
      props.legend && Legend(h, props.series)
    )
  }
})

const seriesTipRows = <M>(h: Html.H<M>, props: BarsProps, row: BarRow) => {
  const tip = seriesTip(props, row)

  return [
    tip.values.length === 0 && h.p.key('none').children('none'),
    ...tip.values.map(item =>
      h.p
        .key(item.series.key)
        .class('flex items-center gap-2 tabular-nums')
        .children(
          h.span
            .attr('aria-hidden', 'true')
            .class('size-2 shrink-0')
            .style({ background: item.series.color }),
          h.span.class('max-w-64 truncate').children(item.series.name),
          h.span.class('ml-auto pl-3').children(formatted(props.format, item.value))
        )
    ),
    tip.showTotal &&
      h.p
        .key('total')
        .class('mt-1 flex border-t pt-1 tabular-nums')
        .children(
          h.span.children('total'),
          h.span.class('ml-auto pl-3').children(formatted(props.format, tip.total))
        )
  ]
}

/** A stacked chart's series, named beside their colour. */
export const Legend = <M>(h: Html.H<M>, series: ReadonlyArray<BarSeries>) =>
  h.ul
    .attr('aria-label', 'Legend')
    .class('flex flex-wrap gap-x-3 gap-y-1 text-xs')
    .children(
      series.map(item =>
        h.li
          .key(item.key)
          .class('text-muted-foreground flex min-w-0 items-center gap-1.5')
          .children(
            h.span
              .attr('aria-hidden', 'true')
              .class('size-2 shrink-0')
              .style({ background: item.color }),
            h.span.class('max-w-56 truncate').children(item.name)
          )
      )
    )

// --- the scatter --------------------------------------------------------------------------------

export const ScatterPoint = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  project: Schema.String,
  length: Schema.Number,
  tokens: Schema.Number
})

export type ScatterPoint = typeof ScatterPoint.Type

/** A dot's radius: Recharts' default symbol, 64 square pixels. */
const dotRadius = Math.sqrt(64 / Math.PI)

const extent = (values: ReadonlyArray<number>) =>
  values.length === 0
    ? { low: 1, high: 10 }
    : { low: Math.min(...values), high: Math.max(...values) }

const ScatterModel = Schema.Struct({
  width: Schema.Number,
  hovered: Schema.NullOr(Schema.String)
})

/**
 * Sessions as dots: open time across, tokens up, both on log scales (they span orders of
 * magnitude). Big-and-long sit top right; long but small ones (stuck or idle) bottom right. Each
 * dot's session on hover.
 */
export const Scatter = Html.component({
  name: 'StatsScatter',
  props: Schema.Struct({ points: Schema.Array(ScatterPoint) }),
  model: ScatterModel,
  message: ScatterMessage
}).make({
  init: () => ({ width: unmeasuredWidth, hovered: null }),
  update: {
    Pointed: ($, { event }) =>
      ChartPointerEvent.match(event, {
        Resized: ({ width }) => (width > 0 ? $.evolve({ width }) : $.model),
        Moved: () => $.model,
        Left: () => $.evolve({ hovered: null })
      }),
    EnteredDot: ($, { id }) => $.evolve({ hovered: id }),
    LeftDot: $ => $.evolve({ hovered: null })
  },
  view: (h, model) => {
    const { points } = h.props
    const plot = plotOf(scatterFrame, model.width)
    const lengths = extent(points.map(point => point.length))
    const tokens = extent(points.map(point => point.tokens))
    const x = logScale(lengths.low, lengths.high, plot.left, plot.right)
    const y = logScale(tokens.low, tokens.high, plot.bottom, plot.top)
    const xTicks = points.length === 0 ? [] : logTicks(lengths.low, lengths.high)
    const yTicks = points.length === 0 ? [] : logTicks(tokens.low, tokens.high)

    const xLabels = fittedLabels(
      plot,
      xTicks.map(tick => ({ x: x(tick), text: durationText(tick) })),
      5
    )

    const hovered = points.find(point => point.id === model.hovered)

    const tip =
      hovered === undefined
        ? undefined
        : tipPlace(
            { x: x(hovered.length), y: y(hovered.tokens) },
            {
              width: Math.min(
                288,
                tipSize([
                  { characters: hovered.title.length, extra: 0 },
                  {
                    characters:
                      `${hovered.project} · ${durationText(hovered.length)} · ${compactNumber(hovered.tokens)} tokens`
                        .length,
                    extra: 0
                  }
                ]).width
              ),
              height: tipSize([
                { characters: 0, extra: 0 },
                { characters: 0, extra: 0 }
              ]).height
            },
            plot
          )

    return h.div
      .attr('data-slot', 'chart')
      .class('relative h-56 w-full min-w-0 text-xs')
      .onMount(ChartPointer({}).pipe(Mount.map(event => ScatterMessage.Pointed({ event }))))
      .children(
        h.svg
          .attrs({
            width: String(model.width),
            height: String(scatterFrame.height),
            viewBox: `0 0 ${model.width} ${scatterFrame.height}`
          })
          .class('block overflow-visible')
          .children(
            horizontalGrid(
              h,
              plot,
              yTicks.map(tick => y(tick))
            ),
            h.g.key('vertical-grid').children(
              xTicks.map((tick, index) =>
                h.line.key(String(index)).attrs({
                  x1: at(x(tick)),
                  x2: at(x(tick)),
                  y1: at(plot.top),
                  y2: at(plot.bottom),
                  stroke: 'var(--hairline)'
                })
              )
            ),
            hovered !== undefined &&
              h.g.key('cursor').children(
                h.line.attrs({
                  x1: at(x(hovered.length)),
                  x2: at(x(hovered.length)),
                  y1: at(plot.top),
                  y2: at(plot.bottom),
                  stroke: 'var(--border)'
                }),
                h.line.attrs({
                  x1: at(plot.left),
                  x2: at(plot.right),
                  y1: at(y(hovered.tokens)),
                  y2: at(y(hovered.tokens)),
                  stroke: 'var(--border)'
                })
              ),
            h.g.key('dots').children(
              points.map(point =>
                h.circle
                  .key(point.id)
                  .attrs({
                    cx: at(x(point.length)),
                    cy: at(y(point.tokens)),
                    r: at(dotRadius),
                    fill: 'var(--foreground)',
                    'fill-opacity': '0.55'
                  })
                  .on('pointerenter', ScatterMessage.EnteredDot({ id: point.id }))
                  .on('pointerleave', ScatterMessage.LeftDot())
              )
            ),
            axisLine(h, plot),
            axisLabels(
              h,
              plot,
              yTicks.map(tick => ({ y: y(tick), text: compactNumber(tick) })),
              xLabels
            )
          ),
        hovered !== undefined &&
          tip !== undefined &&
          h.div
            .attr('role', 'tooltip')
            .class(cn(tipClass, 'max-w-72'))
            .style({ transform: `translate(${at(tip.left)}px, ${at(tip.top)}px)` })
            .children(
              h.p.class('truncate').children(hovered.title),
              h.p
                .class('text-muted-foreground')
                .children(
                  `${hovered.project} · ${durationText(hovered.length)} · ${compactNumber(hovered.tokens)} tokens`
                )
            )
      )
  }
})

// --- share tables -------------------------------------------------------------------------------

/** One row of a share table: a label, a bar of its share of the largest, then figures. */
export type ShareRow<M> = {
  readonly key: string
  readonly label: string
  /** What the bar measures. */
  readonly value: number
  readonly cells: ReadonlyArray<View.Input<M>>
  /** Hover text. */
  readonly title?: string
  /** Bar in red (a failure share). */
  readonly alarm?: boolean
}

/** A table of shares: label, bar (to the largest value), then one cell per column. */
export const ShareTable = <M>(
  h: Html.H<M>,
  options: {
    readonly label: string
    readonly columns: ReadonlyArray<string>
    readonly rows: ReadonlyArray<ShareRow<M>>
    readonly empty: string
  }
) => {
  const { label, columns, rows, empty } = options
  const largest = Math.max(0, ...rows.map(row => row.value))

  if (rows.length === 0) return h.p.class('text-muted-foreground text-xs').children(empty)

  return h.table
    .attr('aria-label', label)
    .class('w-full table-fixed text-xs')
    .children(
      h.thead.class('text-muted-foreground').children(
        h.tr.children(
          h.th
            .class(cn('pb-1 text-left font-normal', columns.length > 2 ? 'w-[45%]' : 'w-[60%]'))
            .children(label),
          columns.map(column =>
            h.th.key(column).class('pb-1 text-right font-normal').children(column)
          )
        )
      ),
      h.tbody.children(
        rows.map(row =>
          h.tr
            .key(row.key)
            .attr('title', row.title)
            .class('border-hairline border-t')
            .children(
              h.td.class('py-1 pr-2').children(
                h.span.class('block truncate').children(row.label),
                h.span
                  .attr('aria-hidden', 'true')
                  .class(
                    cn(
                      'mt-0.5 block h-1',
                      row.alarm === true ? 'bg-destructive' : 'bg-foreground/70'
                    )
                  )
                  .style({ width: largest === 0 ? '0' : `${(row.value / largest) * 100}%` })
              ),
              row.cells.map((cell, index) =>
                h.td
                  .key(columns[index] ?? String(index))
                  .class('py-1 text-right tabular-nums')
                  .children(cell)
              )
            )
        )
      )
    )
}
