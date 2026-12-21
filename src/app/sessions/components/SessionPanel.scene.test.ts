import { defaultKeymap } from '#domain/Keymap'
import type { VltraRow } from '#domain/Vltra'
import { assert, describe, it } from '@effect/vitest'
import { Effect } from 'effect'
import { Component } from 'effect/ui'
import { HtmlLocator, HtmlScene } from 'effect/ui/html/testing'
import { Locator } from 'effect/ui/testing'
import { now, row } from '../../testing/Fixtures.ts'
import { ChatEvent } from '../ChatFrame.ts'
import { RunRunePane } from '../RunePane.ts'
import {
  CheckPairing,
  PairChat,
  SessionPanel,
  SessionPanelEvents,
  SessionPanelMessage,
  ToggleTerminal
} from './SessionPanel.ts'

// The session panel's toolbar and chat frame (the Next app's `session-panel.test.tsx`).

/** The chat's keys: the default keymap, a browser tab, no leader waiting. */
const keys = { keymap: defaultKeymap, installed: false, mac: false, leaderAt: null }

const item = (fields: Partial<VltraRow> = {}) => ({
  row: row('ses_a', { title: 'Port the header', directory: '/repos/vltra-feat-x', ...fields }),
  project: 'vltra',
  worktree: 'feat-x'
})

const props = (fields: Partial<VltraRow> = {}) => ({
  sessionID: 'ses_a',
  created: false,
  item: item(fields),
  pr: { state: 'open' as const, number: 7, url: 'https://github.com/me/vltra/pull/7' },
  listed: ['ses_a', 'ses_b'],
  keys,
  phone: false,
  now
})

/** The chat frame's mount, as `props()` starts it. */
const chatFrame = RunRunePane({
  sessionID: 'ses_a',
  descendants: [],
  listed: ['ses_a', 'ses_b'],
  keys
})

describe('SessionPanel', () => {
  const connect = HtmlLocator.role('button', { name: 'Connect to OpenCode' })
  const loading = HtmlLocator.role('status', { name: 'Loading session' })

  it.effect('replaces only the signed-out chat and remounts it after a verified pairing', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(SessionPanel, props())

      s.mounted(RunRunePane, ChatEvent.Loaded())
        .mounted(RunRunePane, ChatEvent.SignedOut())
        .expect(Locator.tag('iframe'))
        .toExist()
        .resolve(CheckPairing, SessionPanelMessage.CheckedPairing({ available: true }))
        .expect(Locator.tag('iframe'))
        .toBeAbsent()
        .expect(HtmlLocator.role('heading', { name: 'Port the header' }))
        .toExist()
        .click(connect)
        .expect(HtmlLocator.role('button', { name: 'Connecting…' }))
        .toBeDisabled()
        .resolve(PairChat, SessionPanelMessage.FinishedPairing({ connected: false }))
        .expect(HtmlLocator.role('alert'))
        .toHaveText('Could not connect to OpenCode.')
        .click(HtmlLocator.role('button', { name: 'Try again' }))
        .resolve(PairChat, SessionPanelMessage.FinishedPairing({ connected: true }))
        .expect(connect)
        .toBeAbsent()
        .expectMount(chatFrame)
    })
  )

  it.effect('routes New session to Vltra without replacing the open chat', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(SessionPanel, props())

      s.mounted(RunRunePane, ChatEvent.Loaded())
        .mounted(RunRunePane, ChatEvent.RequestedNewSession())
        .emitted(SessionPanelEvents.RequestedNewSession())
        .expect(Locator.tag('iframe'))
        .toHaveAttribute('title', 'Port the header')
    })
  )

  it.effect('retries Rune in place on a phone after a failed boot', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(SessionPanel, { ...props(), phone: true })

      s.mounted(RunRunePane, ChatEvent.RuneUnavailable())
        .expect(Locator.tag('iframe'))
        .toBeAbsent()
        .expect(HtmlLocator.role('alert'))
        .toHaveText('Could not load Rune.')
        .click(HtmlLocator.role('button', { name: 'Retry' }))
        .expectMount(chatFrame)
        .mounted(RunRunePane, ChatEvent.Loaded())
        .expectExact()
        .expect(Locator.tag('iframe'))
        .toExist()
    })
  )

  it.effect('offers a fresh Rune load if the server cannot confirm sign-out', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(SessionPanel, props())

      s.mounted(RunRunePane, ChatEvent.SignedOut())
        .resolve(CheckPairing, SessionPanelMessage.CheckedPairing({ available: false }))
        .expect(connect)
        .toBeAbsent()
        .click(HtmlLocator.role('button', { name: 'Retry' }))
        .expectMount(chatFrame)
    })
  )

  it.effect('a slim toolbar: state, title, where it runs and its PR, terminal, close', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(SessionPanel, props())

      s.expect(HtmlLocator.role('img', { name: 'Finished' }))
        .toExist()
        .expect(HtmlLocator.role('heading', { name: 'Port the header' }))
        .toExist()
        .expect(Locator.text('vltra · feat-x', { exact: true }))
        .toHaveAttribute('title', '/repos/vltra-feat-x')
        .expect(HtmlLocator.role('link', { name: '#7 open' }))
        .toHaveAttribute('href', 'https://github.com/me/vltra/pull/7')
        .expect(HtmlLocator.role('button', { name: 'Toggle terminal' }))
        .toBeDisabled()
        .expect(HtmlLocator.role('button', { name: 'Reopen' }))
        .toBeAbsent()
        .expect(Locator.tag('iframe'))
        .toHaveAttribute('title', 'Port the header')
        .expect(loading)
        .toExist()
        .expectMount(chatFrame)
        .mounted(RunRunePane, ChatEvent.Loaded())
        .expect(Locator.text('finished 5m', { exact: true }))
        .toExist()
        .expect(HtmlLocator.role('heading', { name: 'Port the header' }))
        .toHaveAttribute('class', 'sr-only')
        .click(HtmlLocator.role('button', { name: 'Toggle terminal' }))
        .expectExact(ToggleTerminal.make({}))
        .resolve(ToggleTerminal, Component.noop)
        .click(HtmlLocator.role('button', { name: 'Close panel' }))
        .emitted(SessionPanelEvents.RequestedClose())
    })
  )

  it.effect('the chat: loaded, followed to another session', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(SessionPanel, props())

      s.mounted(RunRunePane, ChatEvent.Loaded())
        .expect(loading)
        .toBeAbsent()
        .mounted(RunRunePane, ChatEvent.Followed({ sessionID: 'ses_b' }))
        .emitted(SessionPanelEvents.Followed({ sessionID: 'ses_b' }))
    })
  )

  it.effect('Reopen when done; Done and Snooze (narrow only) ask the shell', () =>
    Effect.gen(function* () {
      const done = yield* HtmlScene.make(
        SessionPanel,
        props({ state: 'handled', ownState: 'handled', handled: now - 5 * 60_000 })
      )

      done
        .expectMount(chatFrame)
        .click(HtmlLocator.role('button', { name: 'Reopen' }))
        .emitted(SessionPanelEvents.RequestedReopen({ sessionID: 'ses_a' }))

      const finished = yield* HtmlScene.make(SessionPanel, props())

      finished
        .expectMount(chatFrame)
        .click(HtmlLocator.role('button', { name: 'Done' }))
        .emitted(SessionPanelEvents.RequestedDone({ sessionID: 'ses_a' }))
        .click(HtmlLocator.role('button', { name: 'Snooze' }))
        .emitted(SessionPanelEvents.RequestedSnooze({ sessionID: 'ses_a' }))
    })
  )

  it.effect('marks the latest run viewed when it is unread, and not again once read', () =>
    Effect.gen(function* () {
      const unread = yield* HtmlScene.make(SessionPanel, props())

      unread.expectMount(chatFrame)
      assert.deepStrictEqual(unread.subscriptions, [`viewed:"ses_a",${now - 5 * 60_000}`])

      const read = yield* HtmlScene.make(SessionPanel, props({ viewed: now }))

      read.expectMount(chatFrame)
      assert.deepStrictEqual(read.subscriptions, [])
    })
  )

  it.effect('a session Vltra does not list: a note, no chat', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(SessionPanel, { ...props(), item: null, pr: null })

      s.expect(HtmlLocator.role('heading', { name: 'ses_a' }))
        .toExist()
        .expect(Locator.text('not listed in Vltra', { exact: false }))
        .toExist()
        .expect(Locator.tag('iframe'))
        .toBeAbsent()
    })
  )
})
