'use client'

import { Option, Predicate } from 'effect'
import { useCallback, useEffect, useRef, useState, useTransition } from 'react'
import { toast } from 'sonner'
import { settled, useVltraActions } from '@/app/vltra-actions'
import { useVltra } from '@/app/vltra-context'
import { branchToName, fallbackBranch } from '@/lib/data/vltra/branch'
import { placeDirectory, placeName } from '@/lib/data/vltra/palette'
import type { PaletteItem } from '@/lib/data/vltra/palette'
import type { BranchSuggestion, LauncherRepo } from '@/lib/data/vltra/types'

// What the launcher's two steps do, shared by the desktop palette and the phone's screen: a new
// session in a checkout, and the new-worktree form (task, suggested branch, Create).

/** Quiet time after typing the task before a branch is suggested. */
export const suggestDelay = 600

/**
 * A new empty session in a row's checkout: the launcher closes, the session opens in Agents, a
 * toast says where; a refusal toasts and keeps the launcher. `starting` is the row's key while it
 * runs (one at a time).
 */
export function useNewSession(onClose: () => void) {
  const actions = useVltraActions()
  const { nav } = useVltra()
  const [starting, setStarting] = useState<string>()
  const [, startTransition] = useTransition()

  const start = (item: PaletteItem) => {
    if (starting !== undefined) return

    setStarting(item.key)

    startTransition(async () => {
      const result = await settled(actions.newSession({ directory: placeDirectory(item) }))

      setStarting(undefined)

      if (Predicate.isTagged(result, 'Error')) {
        toast.error(`Could not start a session: ${result.message}`)

        return
      }

      onClose()
      nav.openSession(result.value.sessionID)
      toast(`New session in ${placeName(item)}`)
    })
  }

  return { starting, start }
}

/** A branch suggestion and the task it was made for. */
type Suggestion = BranchSuggestion & { readonly task: string }

/**
 * The new-worktree form's branch and Create for `task` in `entry`: the branch is suggested
 * (`suggestBranch`) `suggestDelay` after the task stops changing, until edited by hand
 * (`setBranch`). Create waits for the suggestion without an edited branch (asking at once if
 * needed), launches, then reports the launch and closes; a refusal stays as `error`.
 */
export function useWorktreeForm({
  entry,
  task,
  onLaunched,
  onClose
}: {
  readonly entry: LauncherRepo
  readonly task: string
  readonly onLaunched: (launchID: string, branch: string) => void
  readonly onClose: () => void
}) {
  const actions = useVltraActions()
  const [typed, setTyped] = useState<string>()
  const [suggestion, setSuggestion] = useState<Suggestion>()
  const [error, setError] = useState<string>()
  const [pending, startTransition] = useTransition()
  const branch = typed ?? suggestion?.branch ?? ''
  const valid = Option.isSome(branchToName(branch))
  const wanted = task.trim()
  const suggesting = typed === undefined && wanted !== '' && suggestion?.task !== wanted
  // Without a hand-edited branch, Create waits for the suggestion (asking at once if needed).
  const ready = wanted !== '' && (typed === undefined || valid)

  const asked = useRef<{ readonly task: string; readonly answer: Promise<BranchSuggestion> }>(
    undefined
  )

  /** One suggestion request per task, shared by the debounce and an early Create. */
  const suggestFor = useCallback(
    (task: string): Promise<BranchSuggestion> => {
      if (asked.current?.task === task) return asked.current.answer

      const answer = settled(actions.suggestBranch({ task })).then((result): BranchSuggestion =>
        Predicate.isTagged(result, 'Success')
          ? result.value
          : { branch: fallbackBranch(task), source: 'fallback' }
      )

      asked.current = { task, answer }

      return answer
    },
    [actions]
  )

  // Suggest once typing pauses, unless the branch was edited by hand. Late answers for an older
  // task are dropped.
  useEffect(() => {
    if (typed !== undefined || wanted === '') return

    let current = true

    const timer = setTimeout(() => {
      suggestFor(wanted)
        .then(answer => {
          if (current) setSuggestion({ ...answer, task: wanted })
        })
        .catch(() => undefined)
    }, suggestDelay)

    return () => {
      current = false
      clearTimeout(timer)
    }
  }, [suggestFor, typed, wanted])

  const create = () => {
    if (pending || !ready) return

    setError(undefined)

    startTransition(async () => {
      const chosen =
        typed !== undefined
          ? typed
          : suggestion?.task === wanted
            ? suggestion.branch
            : (await suggestFor(wanted)).branch

      if (Option.isNone(branchToName(chosen))) {
        setError(`Not a valid branch name: ${chosen}`)

        return
      }

      const result = await settled(
        actions.launch({ repoDir: entry.directory, branch: chosen, task: wanted })
      )

      if (Predicate.isTagged(result, 'Error')) {
        setError(result.message)

        return
      }

      onLaunched(result.value.launchID, chosen)
      onClose()
    })
  }

  return {
    branch,
    setBranch: setTyped,
    valid,
    ready,
    pending,
    error,
    suggesting,
    /** The suggestion the branch field shows, while it is not edited by hand. */
    suggested: typed === undefined ? suggestion : undefined,
    create
  }
}
