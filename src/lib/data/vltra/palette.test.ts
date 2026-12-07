import { describe, expect, it } from '@effect/vitest'
import {
  foldedWorktrees,
  fuzzyScore,
  matchedCharacters,
  paletteItems,
  placeTarget,
  worktreeName
} from '@/lib/data/vltra/palette'
import type { LauncherEntry, LauncherWorktree } from '@/lib/data/vltra/types'

const tally = { blocked: 0, working: 0, finished: 0, handled: 0 }

const worktree = (directory: string, branch: string | undefined): LauncherWorktree => ({
  directory,
  branch,
  owner: 'dotfiles',
  pr: { state: 'none' },
  sessions: tally
})

const entry = (name: string, worktrees: ReadonlyArray<LauncherWorktree> = []): LauncherEntry => ({
  kind: 'repo',
  name,
  directory: `/r/${name}`,
  sessions: tally,
  worktrees
})

const entries = [
  entry('float', [worktree('/r/float-feat-x', 'feat/x'), worktree('/r/float-d', undefined)]),
  entry('afloat'),
  entry('box', [worktree('/r/box-fix-tls', 'fix/tls')])
]

const keys = (query: string) => paletteItems(entries, query).map(item => item.key)

describe('fuzzyScore', () => {
  it('matches subsequences case-insensitively, else nothing', () => {
    expect(fuzzyScore('FLT', 'float')).toBeDefined()
    expect(fuzzyScore('tlf', 'float')).toBeUndefined()
    expect(fuzzyScore('', 'anything')).toBe(0)
  })

  it('prefers consecutive characters and word starts', () => {
    expect(fuzzyScore('fl', 'float')).toBeGreaterThan(fuzzyScore('fl', 'afloat') ?? 0)
    expect(fuzzyScore('fx', 'float feat/x')).toBeGreaterThan(fuzzyScore('fx', 'floatfix') ?? 0)
  })

  it('ranks the query spelled in one run above a scattered match', () => {
    expect(fuzzyScore('fig', 'o-o fix/figma-mcp-call-approvals')).toBeGreaterThan(
      fuzzyScore('fig', 'o-o fix/gmail-calendar-robustness') ?? 0
    )
    expect(fuzzyScore('fig', 'config')).toBeGreaterThan(fuzzyScore('fig', 'f i g') ?? 0)
  })
})

describe('paletteItems', () => {
  it('lists every repository followed by its worktrees, in launcher order', () => {
    expect(keys('')).toEqual([
      '/r/float',
      '/r/float-feat-x',
      '/r/float-d',
      '/r/afloat',
      '/r/box',
      '/r/box-fix-tls'
    ])
  })

  it('keeps only matches, best first; worktrees match by repo, branch and folder', () => {
    expect(keys('tls')).toEqual(['/r/box-fix-tls'])
    expect(keys('fl')[0]).toBe('/r/float')
    expect(keys('float x')).toContain('/r/float-feat-x')
    expect(keys('float-d')).toEqual(['/r/float-d'])
    expect(keys('zzz')).toEqual([])
  })

  it('names a detached worktree by its folder', () => {
    expect(worktreeName(worktree('/r/float-d', undefined))).toBe('float-d')
    expect(worktreeName(worktree('/r/float-feat-x', 'feat/x'))).toBe('feat/x')
  })
})

describe('foldedWorktrees', () => {
  it('puts worktrees with sessions working or needing you first, each part in launcher order', () => {
    const busy = (directory: string, sessions: Partial<typeof tally>) => ({
      ...worktree(directory, directory),
      sessions: { ...tally, ...sessions }
    })

    const folded = foldedWorktrees([
      worktree('/r/a', 'a'),
      busy('/r/b', { working: 1 }),
      busy('/r/c', { handled: 3 }),
      busy('/r/d', { finished: 1 }),
      busy('/r/e', { blocked: 1 })
    ])

    expect(folded.map(item => item.directory)).toEqual(['/r/b', '/r/d', '/r/e', '/r/a', '/r/c'])
  })
})

describe('matchedCharacters', () => {
  it('marks the run spelling the query, preferring one that starts a word', () => {
    expect(matchedCharacters('fig', 'fix/figma-call')).toEqual([4, 5, 6])
    expect(matchedCharacters('fig', 'config')).toEqual([3, 4, 5])
    expect(matchedCharacters('a b', 'xab')).toEqual([1, 2])
  })

  it('falls back to the fuzzy characters, else nothing', () => {
    expect(matchedCharacters('fx', 'feat/x')).toEqual([0, 5])
    expect(matchedCharacters('zz', 'feat/x')).toBeUndefined()
    expect(matchedCharacters(' ', 'feat/x')).toEqual([])
  })
})

describe('placeTarget', () => {
  it("names a repository's primary branch, a worktree's branch, a folder alone", () => {
    const [float, , box] = paletteItems(
      [
        { ...entry('float'), kind: 'repo', branch: 'main' },
        entry('box', [worktree('/r/box-fix-tls', 'fix/tls')])
      ],
      ''
    )

    expect(float === undefined ? undefined : placeTarget(float)).toBe('float · main')
    expect(box === undefined ? undefined : placeTarget(box)).toBe('box · fix/tls')

    const [folder] = paletteItems(
      [{ kind: 'folder', name: 'subs', directory: '/subs', sessions: tally, worktrees: [] }],
      ''
    )

    expect(folder === undefined ? undefined : placeTarget(folder)).toBe('subs')
  })
})
