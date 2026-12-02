import { describe, expect, it } from 'vitest'
import { excerptText } from '@/app/use-run-summary'

describe('excerptText', () => {
  it('reads an answer as one line of words, without markdown marks', () => {
    expect(
      excerptText(
        '## Done\n\nAdded the **count** to `vltra-header.tsx`:\n\n- it hides at zero\n- tests _pass_\n\n```ts\nconst a = 1\n```'
      )
    ).toBe('Done Added the count to vltra-header.tsx: it hides at zero tests pass const a = 1')
    expect(excerptText('  plain   text  ')).toBe('plain text')
  })
})
