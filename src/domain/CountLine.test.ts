import { describe, expect, it } from 'vitest'
import { countLineText } from './CountLine.ts'
import type { VltraCounts } from './Vltra.ts'

const counts = (fields: Partial<VltraCounts>): VltraCounts => ({
  blocked: 0,
  finished: 0,
  snoozed: 0,
  working: 0,
  stuck: 0,
  waiting: 0,
  subagents: 0,
  handled: 0,
  ...fields
})

describe('countLineText', () => {
  it('says the whole count line, each part only when any', () => {
    expect(
      countLineText(
        counts({ blocked: 1, finished: 3, working: 17, waiting: 5, subagents: 7, stuck: 2 })
      )
    ).toBe('4 need you · 17 working (5 waiting, 7 subagents) · 2 stuck')
    expect(countLineText(counts({ finished: 1, subagents: 1 }))).toBe(
      '1 needs you · 0 working (1 subagent)'
    )
    expect(countLineText(counts({}))).toBe('')
  })
})
