import type { VltraCounts } from './Vltra.ts'

// The words of the count line (the desktop header's `4 need you · 17 working (5 waiting,
// 7 subagents) · 2 stuck`) and of the phone's state block, from the rolled-up counts. Pure, so
// both clients say the same thing.

/** How many sessions need me: blocked ones and finished ones not yet done (or snoozed). */
export const needYouCount = (counts: VltraCounts) => counts.blocked + counts.finished

/** `need you`, or `needs you` for one. */
export const needYouText = (count: number) => (count === 1 ? 'needs you' : 'need you')

/**
 * What working sessions are doing beyond running, each only when any: how many only wait, and the
 * subagents running now (`5 waiting`, `7 subagents`). The desktop brackets them after
 * `N working`; the phone's state block lists them after it.
 */
export const workingDetail = (counts: VltraCounts): ReadonlyArray<string> =>
  [
    counts.waiting > 0 ? `${counts.waiting} waiting` : undefined,
    counts.subagents > 0
      ? `${counts.subagents} ${counts.subagents === 1 ? 'subagent' : 'subagents'}`
      : undefined
  ].filter(part => part !== undefined)

/**
 * Whether `N working` shows: any working, or (a blocked row's running subagents count too) any
 * detail, so `0 working (2 subagents)` can show.
 */
export const showsWorking = (counts: VltraCounts) =>
  counts.working > 0 || workingDetail(counts).length > 0

/**
 * The count line as one string, its parts joined as the header draws them (`4 need you · 17
 * working (5 waiting, 7 subagents) · 2 stuck`; empty with nothing going on): the full line's
 * title, for when the header cuts it short.
 */
export const countLineText = (counts: VltraCounts) => {
  const needMe = needYouCount(counts)
  const detail = workingDetail(counts)

  return [
    needMe > 0 ? `${needMe} ${needYouText(needMe)}` : undefined,
    showsWorking(counts)
      ? `${counts.working} working${detail.length > 0 ? ` (${detail.join(', ')})` : ''}`
      : undefined,
    counts.stuck > 0 ? `${counts.stuck} stuck` : undefined
  ]
    .filter(part => part !== undefined)
    .join(' · ')
}
