'use client'

import { Option, Schema } from 'effect'
import { useEffect, useState } from 'react'
import { SessionSummary } from '@/lib/data/vltra/types'

// The latest answer of a finished run, for the phone's needs-you cards: the run summary the
// terminal plugin's page reads (`GET /api/vltra/sessions/:id/summary?idle=`).

const decodeSummary = Schema.decodeUnknownOption(Schema.fromJsonString(SessionSummary))

/**
 * An answer as one line of plain text: markdown's marks (headings, emphasis, code ticks, list
 * bullets) and line breaks dropped, so two clamped lines show words, not syntax.
 */
export const excerptText = (answer: string): string =>
  answer
    .replace(/```[^\n]*\n?/g, ' ')
    .replace(/^\s{0,3}(?:#{1,6}\s+|[-*+]\s+|>\s?|\d+\.\s+)/gm, '')
    .replace(/[`*_]+/g, '')
    .replace(/\s+/g, ' ')
    .trim()

/**
 * Answers by run (`id@idle`), kept for the page's life: a run's answer never changes, so a card
 * scrolled back or remounted shows it at once. A run without an answer is kept as `''`.
 */
const answers = new Map<string, string>()

const runKey = (sessionID: string, idle: number) => `${sessionID}@${idle}`

const loadAnswer = (sessionID: string, idle: number): Promise<string | undefined> =>
  fetch(`/api/vltra/sessions/${encodeURIComponent(sessionID)}/summary?idle=${idle}`)
    .then(response => (response.ok ? response.text() : undefined))
    .then(text => {
      const decoded = text === undefined ? Option.none() : decodeSummary(text)

      return Option.isSome(decoded) ? excerptText(decoded.value.answer ?? '') : undefined
    })
    .catch(() => undefined)

/**
 * The latest answer of `sessionID`'s run that went idle at `idle`, as an excerpt; undefined while
 * loading, after a failure (the next mount tries again), without an answer, or without a run
 * (`idle` undefined: blocked rows ask instead).
 */
export function useRunSummary(sessionID: string, idle: number | undefined): string | undefined {
  const key = idle === undefined ? undefined : runKey(sessionID, idle)
  const [loaded, setLoaded] = useState<{ readonly key: string; readonly answer: string }>()

  useEffect(() => {
    if (key === undefined || idle === undefined || answers.has(key)) return

    let live = true

    void loadAnswer(sessionID, idle).then(answer => {
      if (answer === undefined) return

      answers.set(key, answer)

      if (live) setLoaded({ key, answer })
    })

    return () => {
      live = false
    }
  }, [key, sessionID, idle])

  if (key === undefined) return undefined

  const answer = answers.get(key) ?? (loaded?.key === key ? loaded.answer : undefined)

  return answer === '' ? undefined : answer
}
