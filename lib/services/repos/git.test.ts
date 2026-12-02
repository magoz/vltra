import { describe, expect, it } from 'vitest'
import { Option } from 'effect'
import {
  ancestryChecks,
  defaultBranchOf,
  gitReason,
  leftoverHeads,
  onGitHub,
  parsePrHeads,
  parseRefs
} from '@/lib/services/repos/git'

const sha = (digit: string) => digit.repeat(40)

const line = (fields: ReadonlyArray<string>) => fields.join('\0')

/** `refsFormat` output: two origin branches, origin/HEAD, three local branches. */
const listing = [
  line(['refs/heads/feat/old', sha('a'), '', '', '1700000000', 'Old: work, with a colon']),
  line(['refs/heads/main', sha('b'), '', '/repo', '1700000100', 'Main']),
  line(['refs/heads/feat/live', sha('c'), '', '/repo-feat-live', '1700000200', 'Live']),
  line([
    'refs/remotes/origin/HEAD',
    sha('b'),
    'refs/remotes/origin/main',
    '',
    '1700000100',
    'Main'
  ]),
  line(['refs/remotes/origin/main', sha('b'), '', '', '1700000100', 'Main']),
  line(['refs/remotes/origin/feat/old', sha('a'), '', '', '1700000000', 'Old']),
  'not a ref line',
  ''
].join('\n')

describe('parseRefs', () => {
  it('reads local branches with where they are checked out, and origin with its HEAD', () => {
    const refs = parseRefs(listing)

    expect(refs.heads).toEqual([
      {
        name: 'feat/old',
        tip: sha('a'),
        subject: 'Old: work, with a colon',
        committedAt: 1_700_000_000_000,
        worktree: undefined
      },
      {
        name: 'main',
        tip: sha('b'),
        subject: 'Main',
        committedAt: 1_700_000_100_000,
        worktree: '/repo'
      },
      {
        name: 'feat/live',
        tip: sha('c'),
        subject: 'Live',
        committedAt: 1_700_000_200_000,
        worktree: '/repo-feat-live'
      }
    ])
    expect(refs.origin).toEqual(['refs/remotes/origin/main', 'refs/remotes/origin/feat/old'])
    expect(refs.originHead).toBe('main')
  })
})

describe('defaultBranchOf and leftoverHeads', () => {
  it("is origin's HEAD, else a local main or master", () => {
    const refs = parseRefs(listing)

    expect(defaultBranchOf(refs)).toBe('main')
    expect(defaultBranchOf({ ...refs, originHead: undefined })).toBe('main')
    expect(
      defaultBranchOf({
        heads: refs.heads.map(head => (head.name === 'main' ? { ...head, name: 'master' } : head)),
        origin: [],
        originHead: undefined
      })
    ).toBe('master')
    expect(defaultBranchOf({ heads: [], origin: [], originHead: undefined })).toBeUndefined()
  })

  it('leaves out branches checked out anywhere and the default one', () => {
    const refs = parseRefs(listing)

    expect(leftoverHeads(refs, 'main').map(head => head.name)).toEqual(['feat/old'])
    // A default branch nobody has checked out still stays.
    expect(leftoverHeads(refs, 'feat/old').map(head => head.name)).toEqual([])
  })
})

describe('parsePrHeads', () => {
  it('groups PR head commits by branch name; unreadable output is none', () => {
    expect(
      parsePrHeads(
        JSON.stringify([
          { headRefName: 'feat/a', headRefOid: sha('1'), number: 3 },
          { headRefName: 'feat/a', headRefOid: sha('2') },
          { headRefName: 'fix/b', headRefOid: sha('3') }
        ])
      )
    ).toEqual(
      Option.some(
        new Map([
          ['feat/a', [sha('1'), sha('2')]],
          ['fix/b', [sha('3')]]
        ])
      )
    )
    expect(parsePrHeads('HTTP 502')).toEqual(Option.none())
    expect(parsePrHeads('[{"headRefName":1}]')).toEqual(Option.none())
  })
})

describe('onGitHub', () => {
  const tip = sha('a')

  it('is true when an origin branch contains the tip, whatever GitHub says', () => {
    expect(onGitHub({ tip, inOrigin: true, prHeads: Option.none(), ancestorOf: [] })).toBe(true)
  })

  it("is true when the tip is a PR's head or its ancestor, any PR state", () => {
    expect(onGitHub({ tip, inOrigin: false, prHeads: Option.some([tip]), ancestorOf: [] })).toBe(
      true
    )
    expect(
      onGitHub({ tip, inOrigin: false, prHeads: Option.some([sha('b')]), ancestorOf: [sha('b')] })
    ).toBe(true)
  })

  it('is false with no PR or a PR elsewhere in history, unknown while PRs are unknown', () => {
    expect(onGitHub({ tip, inOrigin: false, prHeads: Option.some([]), ancestorOf: [] })).toBe(false)
    expect(
      onGitHub({ tip, inOrigin: false, prHeads: Option.some([sha('b')]), ancestorOf: [] })
    ).toBe(false)
    expect(onGitHub({ tip, inOrigin: false, prHeads: Option.none(), ancestorOf: [] })).toBe(
      'unknown'
    )
  })

  it('asks git only about PR heads that are not the tip, once each', () => {
    expect(ancestryChecks(tip, [tip, sha('b'), sha('b'), sha('c')])).toEqual([sha('b'), sha('c')])
  })
})

describe('gitReason', () => {
  it("is git's last line without its prefix, never a URL or odd characters", () => {
    expect(
      gitReason(
        "hint: x\nerror: cannot delete branch 'a' used by worktree at '/r'\n",
        'git refused'
      )
    ).toBe("cannot delete branch 'a' used by worktree at '/r'")
    expect(gitReason("fatal: 'origin' does not appear to be a git repository", 'x')).toBe(
      "'origin' does not appear to be a git repository"
    )
    expect(gitReason('fatal: unable to access https://token@github.com/o/r', 'fetch failed')).toBe(
      'fetch failed'
    )
    expect(gitReason('', 'fetch failed')).toBe('fetch failed')
    expect(gitReason('fatal: \u001b[31mred', 'fetch failed')).toBe('fetch failed')
  })
})
