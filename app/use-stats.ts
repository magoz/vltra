'use client'

import { Option, Schema } from 'effect'
import { useEffect, useMemo, useState } from 'react'
import { StatsPeriod, statsPeriodParams } from '@/lib/data/vltra/stats-period'
import { MergedPulls, PromptsByProject, StatsHours, StatsReport } from '@/lib/data/vltra/types'

const decodeReport = Schema.decodeUnknownOption(Schema.fromJsonString(StatsReport))

const decodeMerged = Schema.decodeUnknownOption(Schema.fromJsonString(MergedPulls))

const decodeHours = Schema.decodeUnknownOption(Schema.fromJsonString(StatsHours))

const decodeProjects = Schema.decodeUnknownOption(Schema.fromJsonString(PromptsByProject))

const decodeFailure = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ error: Schema.String }))
)

/**
 * Recent buckets keep changing while agents work; settled ones are cached on the server. Every
 * read still costs OpenCode the current bucket or two (seconds under load, stalling it), and the
 * numbers move slowly, so every five minutes.
 */
const refreshEvery = 5 * 60_000

/**
 * One of the Stats tab's reads: loading or failed (each with the last value shown, perhaps for
 * another range, to keep on screen meanwhile), or ready.
 */
export type StatsState<A> =
  | { readonly status: 'loading'; readonly last: A | undefined }
  | { readonly status: 'ready'; readonly value: A }
  | { readonly status: 'failed'; readonly error: string; readonly last: A | undefined }

/** The value to show: the current one, else the last. */
export const shownValue = <A>(state: StatsState<A>): A | undefined =>
  state.status === 'ready' ? state.value : state.last

/** The browser's time zone, which the report's days and hours follow. */
export const browserTimeZone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone

/** The Stats routes' query for a range, an OpenCode project (or all) and a time zone. */
const statsQuery = (period: StatsPeriod, project: string | undefined, timeZone: string) => {
  const params = new URLSearchParams()

  for (const [name, value] of statsPeriodParams(period)) params.set(name, value)

  params.set('tz', timeZone)

  if (project !== undefined) params.set('project', project)

  return params.toString()
}

/** `GET /api/vltra/stats`'s URL. */
export const statsUrl = (period: StatsPeriod, project: string | undefined, timeZone: string) =>
  `/api/vltra/stats?${statsQuery(period, project, timeZone)}`

/** `GET /api/vltra/stats/projects`'s URL (prompts per bar by project; every project). */
export const statsProjectsUrl = (period: StatsPeriod, timeZone: string) =>
  `/api/vltra/stats/projects?${statsQuery(period, undefined, timeZone)}`

/** `GET /api/vltra/stats/github`'s URL (merged pull requests; every project). */
export const statsGitHubUrl = (period: StatsPeriod, timeZone: string) =>
  `/api/vltra/stats/github?${statsQuery(period, undefined, timeZone)}`

/** The same for the days `from` to `to` (`YYYY-MM-DD`), whatever the tab's range. */
export const statsGitHubDaysUrl = (from: string, to: string, timeZone: string) =>
  statsGitHubUrl(StatsPeriod.Days({ from, to }), timeZone)

/** `GET /api/vltra/stats/hours`'s URL (prompts per hour). */
export const statsHoursUrl = (period: StatsPeriod, project: string | undefined, timeZone: string) =>
  `/api/vltra/stats/hours?${statsQuery(period, project, timeZone)}`

type Settled<A> = Exclude<StatsState<A>, { readonly status: 'loading' }>

/** The latest answer and the URL it answered. */
type Fetched<A> = { readonly url: string; readonly state: Settled<A> }

const lastOf = <A>(state: Settled<A>) => (state.status === 'ready' ? state.value : state.last)

/**
 * Loads `url` on mount and whenever it changes, then every five minutes while the page shows and
 * when it shows again; nothing while it is undefined (not wanted yet). Until the URL's first answer
 * it is loading, showing the last value; a failed refresh keeps the last value on screen too. The
 * state is the same object until an answer or the URL changes it (the page samples the live
 * vltra on that change).
 */
function useStatsRead<A>(
  url: string | undefined,
  decode: (text: string) => Option.Option<A>
): StatsState<A> {
  const [fetched, setFetched] = useState<Fetched<A>>()

  useEffect(() => {
    if (url === undefined) return

    let controller = new AbortController()

    const settle = (next: (last: A | undefined) => Settled<A>) =>
      setFetched(previous => ({
        url,
        state: next(previous === undefined ? undefined : lastOf(previous.state))
      }))

    const load = () => {
      if (document.visibilityState !== 'visible') return

      controller.abort()
      controller = new AbortController()

      fetch(url, { cache: 'no-store', signal: controller.signal })
        .then(async response => {
          const text = await response.text()

          if (response.ok) {
            const value = decode(text)

            settle(last =>
              Option.match(value, {
                onNone: () => ({ status: 'failed', error: 'Unexpected stats', last }),
                onSome: decoded => ({ status: 'ready', value: decoded })
              })
            )

            return
          }

          const error = Option.match(decodeFailure(text), {
            onNone: () => `Stats failed (${response.status})`,
            onSome: body => body.error
          })

          settle(last => ({ status: 'failed', error, last }))
        })
        .catch(() => {
          if (controller.signal.aborted) return

          settle(last => ({ status: 'failed', error: 'Vltra is not reachable', last }))
        })
    }

    load()

    const timer = setInterval(load, refreshEvery)

    document.addEventListener('visibilitychange', load)

    return () => {
      controller.abort()
      clearInterval(timer)
      document.removeEventListener('visibilitychange', load)
    }
  }, [url, decode])

  return useMemo((): StatsState<A> => {
    if (fetched === undefined) return { status: 'loading', last: undefined }

    return fetched.url === url ? fetched.state : { status: 'loading', last: lastOf(fetched.state) }
  }, [fetched, url])
}

/** The Stats report (`GET /api/vltra/stats`). */
export const useStats = (url: string): StatsState<StatsReport> => useStatsRead(url, decodeReport)

/**
 * Prompts per hour (`GET /api/vltra/stats/hours`), read apart from the report: up to 31 days of
 * hours can take OpenCode a while the first time.
 */
export const useStatsHours = (url: string): StatsState<StatsHours> => useStatsRead(url, decodeHours)

/**
 * Prompts per bar by project (`GET /api/vltra/stats/projects`), read apart from the report: a
 * call per bar of the top three the first time. None while `url` is undefined (filtered: the
 * chart shows the one project's prompts).
 */
export const useStatsProjects = (url: string | undefined): StatsState<PromptsByProject> =>
  useStatsRead(url, decodeProjects)

/**
 * The user's merged pull requests (`GET /api/vltra/stats/github`), read apart from the report:
 * GitHub's search takes seconds, more the first time for a long range. None while `url` is
 * undefined.
 */
export const useStatsGitHub = (url: string | undefined): StatsState<MergedPulls> =>
  useStatsRead(url, decodeMerged)
