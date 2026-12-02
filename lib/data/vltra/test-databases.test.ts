import { describe, expect, it } from 'vitest'
import { checkoutContainers } from '@/lib/data/vltra/test-databases'

const container = (value: string) => ({ id: 'a'.repeat(64), name: value, value })

describe('checkoutContainers', () => {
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

    expect(checkoutContainers(containers, ['/r/o-o-x']).map(item => item.name)).toEqual([
      '/r/o-o-x',
      '/r/o-o-x/',
      '/r/o-o-x/packages/../db'
    ])
    expect(checkoutContainers(containers, ['/elsewhere', '/r/o-o']).map(item => item.name)).toEqual(
      ['/r/o-o']
    )
  })
})
