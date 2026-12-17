import { defaultKeymap } from '#domain/Keymap'
import type { VltraRow } from '#domain/Vltra'
import { assert, describe, it } from '@effect/vitest'
import { Effect } from 'effect'
import { HtmlLocator, HtmlScene } from 'effect/ui/html/testing'
import { Locator } from 'effect/ui/testing'
import { now, row } from '../../testing/Fixtures.ts'
import { ChatEvent, RunChatFrame } from '../ChatFrame.ts'
import {
  CheckPairing,
  PairChat,
  SessionPanel,
  SessionPanelEvents,
  SessionPanelMessage
} from './SessionPanel.ts'

// The session panel's toolbar and chat frame (the Next app's `session-panel.test.tsx`).

/** The chat's keys: the default keymap, a browser tab, no leader waiting. */
const keys = { keymap: defaultKeymap, installed: false, mac: false, leader: false }

const item = (fields: Partial<VltraRow> = {}) => ({
  row: row('ses_a', { title: 'Port the header', directory: '/repos/vltra-feat-x', ...fields }),
  project: 'vltra',
  worktree: 'feat-x'
})

const props = (fields: Partial<VltraRow> = {}) => ({
  sessionID: 'ses_a',
  item: item(fields),
  pr: { state: 'open' as const, number: 7, url: 'https://github.com/me/vltra/pull/7' },
  listed: ['ses_a', 'ses_b'],
  done: ['ses_c'],
  keys,
  phone: false,
  now
})

/** The chat frame's mount, as `props()` starts it. */
const chatFrame = RunChatFrame({
  sessionID: 'ses_a',
  url: '/session/ses_a',
  listed: ['ses_a', 'ses_b'],
  done: ['ses_c'],
  keys
})

describe('SessionPanel', () => {
  const form = ChatEvent.ConnectionFormChanged({ visible: true })
  const connect = HtmlLocator.role('button', { name: 'Connect to OpenCode' })

  it.effect('replaces only the signed-out chat and remounts it after a verified pairing', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(SessionPanel, props())

      s.mounted(RunChatFrame, ChatEvent.Loaded())
        .mounted(RunChatFrame, form)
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

  it.effect('lets a phone use the manual form after a failure without replacing it again', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(SessionPanel, { ...props(), phone: true })

      s.mounted(RunChatFrame, form)
        .resolve(CheckPairing, SessionPanelMessage.CheckedPairing({ available: true }))
        .click(connect)
        .resolve(PairChat, SessionPanelMessage.FinishedPairing({ connected: false }))
        .click(HtmlLocator.role('button', { name: 'Pair manually' }))
        .expectMount(chatFrame)
        .mounted(RunChatFrame, ChatEvent.Loaded())
        .mounted(RunChatFrame, form)
        .expectExact()
        .expect(Locator.tag('iframe'))
        .toExist()
    })
  )

  it.effect('keeps the chat when sign-out is unconfirmed or the form went away', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(SessionPanel, props())

      s.mounted(RunChatFrame, form)
        .resolve(CheckPairing, SessionPanelMessage.CheckedPairing({ available: false }))
        .expect(connect)
        .toBeAbsent()
        .mounted(RunChatFrame, ChatEvent.ConnectionFormChanged({ visible: false }))
        .mounted(RunChatFrame, form)
        .mounted(RunChatFrame, ChatEvent.ConnectionFormChanged({ visible: false }))
        .resolve(CheckPairing, SessionPanelMessage.CheckedPairing({ available: true }))
        .expect(Locator.tag('iframe'))
        .toExist()
        .expect(connect)
        .toBeAbsent()
    })
  )

  it.effect('a slim toolbar: state, title, where it runs and its PR, the links, close', () =>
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
        .expect(HtmlLocator.role('link', { name: 'Open in terminal' }))
        .toHaveAttribute('href', 'ocb://ses_a')
        .expect(HtmlLocator.role('link', { name: 'Open in new tab' }))
        .toHaveAttributes({ href: '/session/ses_a', target: '_blank', rel: 'noreferrer' })
        .expect(HtmlLocator.role('button', { name: 'Reopen' }))
        .toBeAbsent()
        .expect(Locator.tag('iframe'))
        .toHaveAttribute('title', 'Port the header')
        .expect(Locator.text('Loading OpenCode…'))
        .toExist()
        .expectMount(chatFrame)
        .click(HtmlLocator.role('button', { name: 'Close panel' }))
        .emitted(SessionPanelEvents.RequestedClose())
    })
  )

  it.effect('the chat: loaded, followed to another session, gone home (closes)', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(SessionPanel, props())

      s.mounted(RunChatFrame, ChatEvent.Loaded())
        .expect(Locator.text('Loading OpenCode…'))
        .toBeAbsent()
        .mounted(RunChatFrame, ChatEvent.Followed({ sessionID: 'ses_b' }))
        .emitted(SessionPanelEvents.Followed({ sessionID: 'ses_b' }))
        .mounted(RunChatFrame, ChatEvent.WentHome())
        .emitted(SessionPanelEvents.RequestedClose())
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
