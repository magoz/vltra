import { describe, expect, it } from '@effect/vitest'
import {
  bandAt,
  bands,
  barFrame,
  everyNthLabel,
  fittedLabels,
  fixedTicks,
  heatTipLeft,
  labelWidth,
  linearTicks,
  logScale,
  logTicks,
  niceTicks,
  plotOf,
  sparkPoints,
  sparkSpan,
  stackedSegments,
  tipPlace,
  tipSize,
  valueY
} from './ChartGeometry.ts'

// The Stats charts' geometry, as Recharts laid out the Next app's: the plot, value ticks, bands,
// stacked bars, which labels fit, log ticks, tooltips, sparklines and heatmap tips.

const plot = plotOf(barFrame, 600)

describe('the plot', () => {
  it('leaves the value axis 44px, 4px on the right and top, the time axis 30px', () => {
    expect(plot).toEqual({ left: 44, right: 596, top: 4, bottom: 146, width: 552, height: 142 })
  })
})

describe('value ticks', () => {
  it('reads as Recharts read them: five, from zero, on an easy step', () => {
    expect(niceTicks(7)).toEqual([0, 2, 4, 6, 8])
    expect(niceTicks(806)).toEqual([0, 250, 500, 750, 1000])
    expect(niceTicks(100)).toEqual([0, 25, 50, 75, 100])
    expect(niceTicks(280)).toEqual([0, 70, 140, 210, 280])
    expect(niceTicks(15_661)).toEqual([0, 4000, 8000, 12_000, 16_000])
  })

  it('keeps whole numbers for fractions, and 0–4 with nothing to show', () => {
    expect(niceTicks(3.4)).toEqual([0, 1, 2, 3, 4])
    expect(niceTicks(0)).toEqual([0, 1, 2, 3, 4])
  })

  it('cuts a fixed top in quarters (shares)', () => {
    expect(fixedTicks(100)).toEqual([0, 25, 50, 75, 100])
  })

  it('places a value by the last tick', () => {
    const ticks = [0, 2, 4, 6, 8]

    expect(valueY(plot, ticks, 0)).toBe(146)
    expect(valueY(plot, ticks, 8)).toBe(4)
    expect(valueY(plot, ticks, 4)).toBe(75)
  })
})

describe('bands and bars', () => {
  it('splits the plot in bands, each bar 12% clear of its edges, whole pixels', () => {
    const [first, second] = bands(plot, 4)

    expect(first).toEqual({ start: 44, size: 138, center: 113, barX: 44 + 16.56, barWidth: 104 })
    expect(second?.start).toBe(182)
  })

  it('finds the band under the pointer, none outside the plot', () => {
    expect(bandAt(plot, 4, 44)).toBe(0)
    expect(bandAt(plot, 4, 300)).toBe(1)
    expect(bandAt(plot, 4, 596)).toBe(3)
    expect(bandAt(plot, 4, 20)).toBeUndefined()
    expect(bandAt(plot, 0, 300)).toBeUndefined()
  })

  it('stacks the series bottom up, skipping empty ones', () => {
    const ticks = [0, 2, 4, 6, 8]

    expect(stackedSegments(plot, ticks, [2, 0, 4])).toEqual([
      { series: 0, y: valueY(plot, ticks, 2), height: 146 - valueY(plot, ticks, 2) },
      {
        series: 2,
        y: valueY(plot, ticks, 6),
        height: valueY(plot, ticks, 2) - valueY(plot, ticks, 6)
      }
    ])
  })
})

describe('axis labels', () => {
  const labels = (count: number, step: number, text: string) =>
    Array.from({ length: count }, (_, index) => ({ x: 70 + index * step, text }))

  it('shows them all when they fit', () => {
    expect(fittedLabels(plot, labels(7, 80, 'Tue 6'), 12).map(label => label.index)).toEqual([
      0, 1, 2, 3, 4, 5, 6
    ])
  })

  it('keeps the last and every one that clears the next shown by the gap', () => {
    // 33px labels 30px apart: every other one.
    const shown = fittedLabels(plot, labels(9, 30, 'Tue 6'), 12)

    expect(shown.map(label => label.index)).toEqual([0, 2, 4, 6, 8])
  })

  it('drops a first label that would start left of the plot', () => {
    expect(fittedLabels(plot, [{ x: 50, text: 'Tue 6' }], 12)).toEqual([])
  })

  it('moves the last inside the plot when it would overflow', () => {
    const [last] = fittedLabels(plot, [{ x: 590, text: 'Tue 16' }], 12)

    expect(last?.x).toBe(596 - labelWidth('Tue 16') / 2)
  })

  it('names every nth (the hours)', () => {
    expect(everyNthLabel(labels(7, 20, '00'), 3).map(label => label.index)).toEqual([0, 3, 6])
  })
})

describe('log scales', () => {
  it('ticks each power of ten over a wide range, its multiples over a narrow one', () => {
    expect(logTicks(1, 1e8)).toEqual([1, 100, 10_000, 1_000_000, 100_000_000])
    expect(logTicks(1000, 5000)).toEqual([1000, 2000, 3000, 4000, 5000])
    expect(linearTicks(0, 10, 5)).toEqual([0, 2, 4, 6, 8, 10])
  })

  it('places values by their logarithm; a single value in the middle', () => {
    const x = logScale(10, 1000, 0, 100)

    expect(x(100)).toBe(50)
    expect(logScale(5, 5, 0, 100)(5)).toBe(50)
  })
})

describe('tooltips', () => {
  it('measures a tip by its widest line and its lines', () => {
    expect(tipSize([{ characters: 10, extra: 0 }])).toEqual({ width: 22 + 72, height: 30 })
  })

  it('sits right of and below the point, flipped where it would leave the plot', () => {
    const size = { width: 100, height: 40 }

    expect(tipPlace({ x: 100, y: 20 }, size, plot)).toEqual({ left: 110, top: 30 })
    expect(tipPlace({ x: 550, y: 120 }, size, plot)).toEqual({ left: 440, top: 70 })
  })
})

describe('sparklines', () => {
  it('scales the values to the largest, none without two values or any', () => {
    expect(sparkPoints([0, 2, 4])).toEqual([
      { x: 0, y: 23 },
      { x: 50, y: 12 },
      { x: 100, y: 1 }
    ])
    expect(sparkPoints([4])).toEqual([])
    expect(sparkPoints([0, 0])).toEqual([])
  })

  it('gives each value the stretch halfway to its neighbours', () => {
    expect(sparkSpan(0, 3)).toEqual({ left: 0, width: 25 })
    expect(sparkSpan(1, 3)).toEqual({ left: 25, width: 50 })
    expect(sparkSpan(2, 3)).toEqual({ left: 75, width: 25 })
  })
})

describe('heatmap tips', () => {
  it("keeps the tip's centre inside the heatmap, in the hovered cell's own units", () => {
    expect(heatTipLeft({ lead: '2.5rem + 2px', gap: 2, index: 3, count: 24, half: 130 })).toBe(
      'calc(clamp(130px, (2.5rem + 2px + 3 * (100% + 2px)) + 50%, (2.5rem + 2px + 24 * (100% + 2px) - 2px) - 130px) - (2.5rem + 2px + 3 * (100% + 2px)))'
    )
  })
})
