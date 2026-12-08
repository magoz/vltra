// The Stats tab's chart geometry, hand-drawn as the Next app's Recharts charts were laid out (its
// `BarChart` and `ScatterChart` with the props `stats-charts.tsx` gave them): the plot's box, nice
// value ticks, bands and bars, which axis labels fit, log scales and where a tooltip goes. Pure, in
// pixels of a chart `width` wide, so the views only draw what these say.

/** A bar chart's frame: 176px tall (`h-44`), the value axis 44px wide, the time axis 30px. */
export const barFrame = { height: 176, top: 4, right: 4, axisWidth: 44, axisHeight: 30 } as const

/** The scatter's frame: 224px tall (`h-56`), 8px clear on the right. */
export const scatterFrame = {
  height: 224,
  top: 4,
  right: 8,
  axisWidth: 44,
  axisHeight: 30
} as const

export type Frame = {
  readonly height: number
  readonly top: number
  readonly right: number
  readonly axisWidth: number
  readonly axisHeight: number
}

/** The plot's box inside a chart `width` wide. */
export type Plot = {
  readonly left: number
  readonly right: number
  readonly top: number
  readonly bottom: number
  readonly width: number
  readonly height: number
}

export const plotOf = (frame: Frame, width: number): Plot => {
  const left = frame.axisWidth
  const right = Math.max(left, width - frame.right)
  const bottom = frame.height - frame.axisHeight

  return {
    left,
    right,
    top: frame.top,
    bottom,
    width: right - left,
    height: bottom - frame.top
  }
}

/** The width a chart is drawn at before it is measured (Recharts' first guess). */
export const unmeasuredWidth = 320

/** Ticks on a value axis: 5 of them. */
const tickCount = 5

const digitCount = (value: number) =>
  value === 0 ? 1 : Math.floor(Math.log10(Math.abs(value))) + 1

/** A step people read easily (10, 20, 25…) near `rough`; whole numbers unless `decimals`. */
const adaptiveStep = (rough: number, decimals: boolean, correction: number): number => {
  if (rough <= 0) return 0

  const digits = digitCount(rough)
  const scale = 10 ** digits
  const ratioStep = digits === 1 ? 0.1 : 0.05
  const ratio = (Math.ceil(rough / scale / ratioStep) + correction) * ratioStep
  const step = Number((ratio * scale).toPrecision(12))

  return decimals ? step : Math.ceil(step)
}

/** A tick step and the ticks it puts around the values. */
type NiceStep = { readonly step: number; readonly low: number; readonly high: number }

const niceStep = (min: number, max: number, decimals: boolean, correction: number): NiceStep => {
  const step = adaptiveStep((max - min) / (tickCount - 1), decimals, correction)

  if (step === 0) return { step: 0, low: 0, high: 0 }

  const middle = min <= 0 && max >= 0 ? 0 : (min + max) / 2 - (((min + max) / 2) % step)
  let below = Math.ceil((middle - min) / step)
  let above = Math.ceil((max - middle) / step)
  const count = below + above + 1

  if (count > tickCount) return niceStep(min, max, decimals, correction + 1)

  if (count < tickCount) {
    if (max > 0) above += tickCount - count
    else below += tickCount - count
  }

  return { step, low: middle - below * step, high: middle + above * step }
}

/**
 * The value axis' ticks from 0 to past `max` (Recharts' nice ticks: 5, a readable step, whole
 * numbers unless `decimals`); nothing to show gives 0–4.
 */
export const niceTicks = (max: number, decimals = false): ReadonlyArray<number> => {
  if (max <= 0) return [0, 1, 2, 3, 4]

  const { step, low } = niceStep(0, max, decimals, 0)

  return Array.from({ length: tickCount }, (_, index) =>
    Number((low + index * step).toPrecision(12))
  )
}

/** A value axis with a top the values cannot pass (shares, `max` 100): quarters of it. */
export const fixedTicks = (max: number): ReadonlyArray<number> => [
  0,
  max / 4,
  max / 2,
  (3 * max) / 4,
  max
]

/** A value's height in the plot (0 at its bottom), by the axis' last tick. */
export const valueY = (plot: Plot, ticks: ReadonlyArray<number>, value: number): number => {
  const top = ticks.at(-1) ?? 0

  return top <= 0 ? plot.bottom : plot.bottom - (value / top) * plot.height
}

/** Each category's band across the plot, and its bar: 12% of the band clear on either side. */
export type Band = {
  readonly start: number
  readonly size: number
  readonly center: number
  readonly barX: number
  readonly barWidth: number
}

export const bands = (plot: Plot, count: number): ReadonlyArray<Band> => {
  const size = count === 0 ? 0 : plot.width / count
  const offset = size * 0.12
  const raw = size - 2 * offset
  const barWidth = raw > 1 ? Math.floor(raw) : raw

  return Array.from({ length: count }, (_, index) => {
    const start = plot.left + index * size

    return { start, size, center: start + size / 2, barX: start + offset, barWidth }
  })
}

/** The band under `x` (a pointer in the chart), if any. */
export const bandAt = (plot: Plot, count: number, x: number): number | undefined => {
  if (count === 0 || x < plot.left || x > plot.right) return undefined

  return Math.min(count - 1, Math.floor(((x - plot.left) / plot.width) * count))
}

/** One stacked segment of a bar: its value's place, bottom up. */
export type Segment = {
  readonly series: number
  readonly y: number
  readonly height: number
}

export const stackedSegments = (
  plot: Plot,
  ticks: ReadonlyArray<number>,
  values: ReadonlyArray<number>
): ReadonlyArray<Segment> => {
  let below = 0

  return values.flatMap((value, series) => {
    if (value <= 0) return []

    const bottom = valueY(plot, ticks, below)
    const top = valueY(plot, ticks, below + value)

    below += value

    return [{ series, y: top, height: bottom - top }]
  })
}

/** The axis labels' font size. */
export const tickFontSize = 11

/**
 * Character widths (em) of the page's sans-serif (Noto Sans here): Recharts measured each label in
 * a span on the body, whose font is the sans-serif stack, though the labels draw in mono. Others
 * count 0.6em.
 */
const sansWidths: ReadonlyMap<string, number> = new Map([
  ['0', 0.572],
  ['1', 0.572],
  ['2', 0.572],
  ['3', 0.572],
  ['4', 0.572],
  ['5', 0.572],
  ['6', 0.572],
  ['7', 0.572],
  ['8', 0.572],
  ['9', 0.572],
  [' ', 0.26],
  ['A', 0.6391],
  ['B', 0.65],
  ['C', 0.613],
  ['D', 0.73],
  ['E', 0.556],
  ['F', 0.519],
  ['G', 0.7281],
  ['H', 0.7411],
  ['I', 0.3391],
  ['J', 0.273],
  ['K', 0.619],
  ['L', 0.524],
  ['M', 0.907],
  ['N', 0.76],
  ['O', 0.781],
  ['P', 0.605],
  ['Q', 0.781],
  ['R', 0.622],
  ['S', 0.549],
  ['T', 0.575],
  ['U', 0.731],
  ['V', 0.6],
  ['W', 0.93],
  ['X', 0.586],
  ['Y', 0.5661],
  ['Z', 0.572],
  ['a', 0.561],
  ['b', 0.6151],
  ['c', 0.48],
  ['d', 0.6151],
  ['e', 0.5641],
  ['f', 0.344],
  ['g', 0.6151],
  ['h', 0.618],
  ['i', 0.258],
  ['j', 0.258],
  ['k', 0.534],
  ['l', 0.258],
  ['m', 0.935],
  ['n', 0.618],
  ['o', 0.605],
  ['p', 0.6151],
  ['q', 0.6151],
  ['r', 0.413],
  ['s', 0.479],
  ['t', 0.361],
  ['u', 0.618],
  ['v', 0.508],
  ['w', 0.786],
  ['x', 0.529],
  ['y', 0.51],
  ['z', 0.47],
  [':', 0.268],
  ['.', 0.268],
  ['%', 0.831],
  ['<', 0.572],
  ['>', 0.572],
  ['\u2013', 0.5],
  ['-', 0.322],
  ['/', 0.372]
])

/** A label's width as Recharts measured it, to decide which labels fit. */
export const labelWidth = (text: string, fontSize = tickFontSize): number =>
  Array.from(text).reduce((sum, character) => sum + (sansWidths.get(character) ?? 0.6), 0) *
  fontSize

/** An axis label: what it says and where its middle sits. */
export type AxisLabel = { readonly index: number; readonly x: number; readonly text: string }

/**
 * The time axis' labels that fit (Recharts' `preserveEnd`): from the last one back, each shown
 * when it clears the next shown one by `gap`; the last moved inside the plot when it overflows.
 */
export const fittedLabels = (
  plot: Plot,
  labels: ReadonlyArray<{ readonly x: number; readonly text: string }>,
  gap: number
): ReadonlyArray<AxisLabel> => {
  const shown: Array<AxisLabel> = []
  let end = plot.right

  for (let index = labels.length - 1; index >= 0; index--) {
    const label = labels[index]

    if (label === undefined) continue

    const size = labelWidth(label.text)
    const overflow = label.x + size / 2 - end
    const x = index === labels.length - 1 && overflow > 0 ? label.x - overflow : label.x

    if (x - size / 2 >= plot.left && x + size / 2 <= end) {
      shown.unshift({ index, x, text: label.text })
      end = x - (size / 2 + gap)
    }
  }

  return shown
}

/** Every `step`th label, from the first (Recharts' numeric `interval`). */
export const everyNthLabel = (
  labels: ReadonlyArray<{ readonly x: number; readonly text: string }>,
  step: number
): ReadonlyArray<AxisLabel> =>
  labels.flatMap((label, index) => (index % step === 0 ? [{ index, ...label }] : []))

const e10 = Math.sqrt(50)

const e5 = Math.sqrt(10)

const e2 = Math.sqrt(2)

/** d3's linear tick spec: the first and last tick as multiples of an increment. */
const tickSpec = (
  start: number,
  stop: number,
  count: number
): readonly [number, number, number] => {
  const step = (stop - start) / Math.max(0, count)
  const power = Math.floor(Math.log10(step))
  const error = step / 10 ** power
  const factor = error >= e10 ? 10 : error >= e5 ? 5 : error >= e2 ? 2 : 1

  if (power < 0) {
    const increment = 10 ** -power / factor
    let first = Math.round(start * increment)
    let last = Math.round(stop * increment)

    if (first / increment < start) first += 1

    if (last / increment > stop) last -= 1

    return [first, last, -increment]
  }

  const increment = 10 ** power * factor
  let first = Math.round(start / increment)
  let last = Math.round(stop / increment)

  if (first * increment < start) first += 1

  if (last * increment > stop) last -= 1

  if (last < first && count >= 0.5 && count < 2) return tickSpec(start, stop, count * 2)

  return [first, last, increment]
}

/** d3's linear ticks from `start` to `stop`, about `count` of them. */
export const linearTicks = (start: number, stop: number, count: number): ReadonlyArray<number> => {
  if (!(count > 0)) return []

  if (start === stop) return [start]

  const [first, last, increment] = tickSpec(start, stop, count)

  if (!(last >= first)) return []

  return Array.from({ length: last - first + 1 }, (_, index) =>
    increment < 0 ? (first + index) / -increment : (first + index) * increment
  )
}

/** d3's log ticks (base 10) over `[low, high]`, about `count` of them. */
export const logTicks = (low: number, high: number, count = tickCount): ReadonlyArray<number> => {
  if (!(low > 0) || !(high >= low)) return []

  const first = Math.log10(low)
  const last = Math.log10(high)

  if (last - first < count) {
    const ticks: Array<number> = []

    for (let power = Math.floor(first); power <= Math.ceil(last); power++) {
      for (let multiple = 1; multiple < 10; multiple++) {
        const tick = power < 0 ? multiple / 10 ** -power : multiple * 10 ** power

        if (tick < low) continue

        if (tick > high) break

        ticks.push(tick)
      }
    }

    return ticks.length * 2 < count ? linearTicks(low, high, count) : ticks
  }

  return linearTicks(first, last, Math.min(last - first, count)).map(power => 10 ** power)
}

/** A log scale from `[low, high]` onto `[from, to]` pixels (a single value sits in the middle). */
export const logScale =
  (low: number, high: number, from: number, to: number) =>
  (value: number): number =>
    high <= low
      ? (from + to) / 2
      : from +
        ((Math.log10(value) - Math.log10(low)) / (Math.log10(high) - Math.log10(low))) * (to - from)

/** A tooltip's text, for its size: its lines and each line's characters. */
export type TipSize = { readonly width: number; readonly height: number }

/** The tooltips' text: 12px monospaced, a 16px line; padding 10 × 6 and a border. */
const tipCharWidth = 12 * 0.6

export const tipLineHeight = 16

/**
 * A tooltip's estimated box: its widest line (`characters`, plus `extra` pixels for swatches and
 * gaps) and its `lines`, plus `spacing` pixels between them.
 */
export const tipSize = (
  rows: ReadonlyArray<{ readonly characters: number; readonly extra: number }>,
  spacing = 0
): TipSize => ({
  width: 22 + Math.max(0, ...rows.map(row => row.characters * tipCharWidth + row.extra)),
  height: 14 + rows.length * tipLineHeight + spacing
})

/**
 * Where a tooltip goes (Recharts' placement): 10px right of and below the point, flipped to its
 * left or above when it would leave `plot`, never past the plot's left or top.
 */
export const tipPlace = (
  point: { readonly x: number; readonly y: number },
  size: TipSize,
  plot: Plot
) => {
  const offset = 10

  const left =
    point.x + offset + size.width > plot.right
      ? Math.max(point.x - size.width - offset, plot.left)
      : Math.max(point.x + offset, plot.left)

  const top =
    point.y + offset + size.height > plot.bottom
      ? Math.max(point.y - size.height - offset, plot.top)
      : Math.max(point.y + offset, plot.top)

  return { left, top }
}

/** The sparkline's height in its own units (it stretches to the tile's width). */
export const sparkHeight = 24

/** A sparkline's points (`x` in percent of the width), scaled to its largest value. */
export const sparkPoints = (
  values: ReadonlyArray<number>
): ReadonlyArray<{ readonly x: number; readonly y: number }> => {
  const largest = Math.max(0, ...values)

  if (values.length < 2 || largest === 0) return []

  const step = 100 / (values.length - 1)

  return values.map((value, index) => ({
    x: index * step,
    y: sparkHeight - 1 - ((sparkHeight - 2) * value) / largest
  }))
}

/**
 * The stretch of a sparkline (in percent) that picks its `index`th value: halfway to each
 * neighbour, so the pointer picks the nearest bar.
 */
export const sparkSpan = (index: number, count: number) => {
  const step = count < 2 ? 100 : 100 / (count - 1)
  const left = Math.max(0, (index - 0.5) * step)
  const right = Math.min(100, (index + 0.5) * step)

  return { left, width: right - left }
}

/**
 * A heatmap tip's centre, kept `half` pixels inside the heatmap: a CSS `left` for an element
 * inside the hovered cell, whose own width is `100%`. `lead` is what comes before the first column
 * (labels, gaps), `gap` the gap between columns, `index` the cell's column of `count`.
 */
export const heatTipLeft = (options: {
  readonly lead: string
  readonly gap: number
  readonly index: number
  readonly count: number
  readonly half: number
}): string => {
  const { lead, gap, index, count, half } = options
  const cellLeft = `(${lead} + ${index} * (100% + ${gap}px))`
  const whole = `(${lead} + ${count} * (100% + ${gap}px) - ${gap}px)`

  return `calc(clamp(${half}px, ${cellLeft} + 50%, ${whole} - ${half}px) - ${cellLeft})`
}
