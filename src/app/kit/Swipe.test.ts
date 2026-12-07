import { describe, expect, it } from 'vitest'
import { swipeDistance, swipeOutcome, swipeTravel } from './Swipe.ts'

// The Next app's `use-swipe.test.tsx` intent: a side without its action does not move, and only
// a swipe past `swipeDistance` acts.

describe('swipes', () => {
  it('follow the finger only toward a side with an action', () => {
    expect(swipeTravel(-120, { left: true, right: false })).toBe(-120)
    expect(swipeTravel(120, { left: true, right: false })).toBe(0)
    expect(swipeTravel(-120, { left: false, right: true })).toBe(0)
    expect(swipeTravel(40, { left: true, right: true })).toBe(40)
  })

  it('act past the distance, either way; shorter ones snap back', () => {
    expect(swipeOutcome(-swipeDistance)).toBe('left')
    expect(swipeOutcome(swipeDistance + 1)).toBe('right')
    expect(swipeOutcome(-(swipeDistance - 1))).toBeUndefined()
    expect(swipeOutcome(0)).toBeUndefined()
  })
})
