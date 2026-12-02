'use client'

import { Option, Schema } from 'effect'
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import { LauncherList } from '@/lib/data/vltra/types'

const decodeList = Schema.decodeUnknownOption(Schema.fromJsonString(LauncherList))

/** PR lookups still running come back `unknown`: look again this often, a few times. */
const pendingDelay = 5000

const pendingRetries = 2

/** Branches get PRs, PRs get merged: refresh the list now and then. */
const refreshEvery = 5 * 60_000

/** The last list loaded, so an app just opened shows the launcher at once (then the new one). */
const storageKey = 'vltra.launcher'

/** The stored text and its list, decoded once per text so `useSyncExternalStore` sees one value. */
type Stored = { readonly text: string | null; readonly list: LauncherList | undefined }

let stored: Stored = { text: null, list: undefined }

const readStored = () => {
  try {
    const text = window.localStorage.getItem(storageKey)

    if (text !== stored.text) {
      stored = { text, list: text === null ? undefined : Option.getOrUndefined(decodeList(text)) }
    }

    return stored.list
  } catch {
    return undefined
  }
}

// Only this hook writes it, and the fetched list then wins anyway: nothing to listen to.
const subscribeStored = () => () => {}

const store = (text: string) => {
  try {
    window.localStorage.setItem(storageKey, text)
  } catch {
    // Storage refused or full: the next app open waits for the network.
  }
}

/** PR lookups, or a repository's PR heads (its leftover branches), still running. */
const hasPendingLookups = (list: LauncherList) =>
  list.entries.some(
    entry =>
      entry.worktrees.some(worktree => worktree.pr.state === 'unknown') ||
      (entry.kind === 'repo' &&
        (entry.branches ?? []).some(branch => branch.onGitHub === 'unknown'))
  )

export type LauncherData = {
  /** `GET /api/vltra/launcher`, once loaded. */
  readonly list: LauncherList | undefined
  /** Load it again (opening the launcher, after a launch or a retirement). */
  readonly reload: () => void
}

/**
 * The launcher's repositories and worktrees for the whole dashboard (the palette and the Projects
 * cards): the one this browser last loaded at once (after hydration, which renders none),
 * then loaded on mount and on `reload`, again shortly after while PR lookups are still running,
 * and every few minutes. A failed load keeps the last list.
 */
export function useLauncherList(): LauncherData {
  const [list, setList] = useState<LauncherList>()
  const [version, setVersion] = useState(0)
  const reload = useCallback(() => setVersion(current => current + 1), [])
  const last = useSyncExternalStore(subscribeStored, readStored, () => undefined)

  useEffect(() => {
    let disposed = false
    let retry: ReturnType<typeof setTimeout> | undefined

    const load = (retries: number) => {
      fetch('/api/vltra/launcher', { cache: 'no-store' })
        .then(response => (response.ok ? response.text() : undefined))
        .then(text => {
          if (disposed || text === undefined) return

          const decoded = decodeList(text)

          if (Option.isNone(decoded)) return

          setList(decoded.value)
          store(text)

          if (retries > 0 && hasPendingLookups(decoded.value)) {
            retry = setTimeout(() => load(retries - 1), pendingDelay)
          }
        })
        .catch(() => {
          // Vltra unreachable: keep the last list; the next reload tries again.
        })
    }

    load(pendingRetries)

    const timer = setInterval(() => load(0), refreshEvery)

    return () => {
      disposed = true
      clearTimeout(retry)
      clearInterval(timer)
    }
  }, [version])

  return { list: list ?? last, reload }
}
