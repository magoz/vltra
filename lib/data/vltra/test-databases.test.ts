import { describe, expect, it } from 'vitest'
import { checkoutLabelled, checkoutLabelledExactly } from '@/lib/data/vltra/test-databases'

const container = (value: string) => ({ id: 'a'.repeat(64), name: value, value })

describe('checkoutLabelled', () => {
  it('takes the checkout and folders inside it, never a sibling, a parent or a relative path', () => {
    const containers = [
      '/r/o-o-x',
      '/r/o-o-x/',
      '/r/o-o-x/packages/../db',
      '/r/o-o-x-2',
      '/r/o-o',
      '/r',
      'o-o-x',
      ''
    ].map(container)

    expect(checkoutLabelled(containers, ['/r/o-o-x']).map(item => item.name)).toEqual([
      '/r/o-o-x',
      '/r/o-o-x/',
      '/r/o-o-x/packages/../db'
    ])
    expect(checkoutLabelled(containers, ['/elsewhere', '/r/o-o']).map(item => item.name)).toEqual([
      '/r/o-o'
    ])
  })
})

describe('checkoutLabelledExactly', () => {
  it('takes only the checkout itself, never a checkout nested in it', () => {
    const labelled = ['/r/o-o-x', '/r/o-o-x/', '/r/o-o-x/nested', '/r/o-o-x-2', 'o-o-x'].map(
      container
    )

    expect(checkoutLabelledExactly(labelled, ['/r/o-o-x']).map(item => item.name)).toEqual([
      '/r/o-o-x',
      '/r/o-o-x/'
    ])
  })

  it('takes the checkout as asked too, however it was spelled', () => {
    const labelled = ['/alias/o-o-x', '/real/o-o-x'].map(container)

    expect(
      checkoutLabelledExactly(labelled, ['/real/o-o-x', '/alias/o-o-x/']).map(item => item.name)
    ).toEqual(['/alias/o-o-x', '/real/o-o-x'])
  })
})
