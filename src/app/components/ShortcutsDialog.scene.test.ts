import { defaultKeymap, resolveKeymap } from '#domain/Keymap'
import { assert, describe, it } from '@effect/vitest'
import { Effect } from 'effect'
import { HtmlLocator, HtmlScene } from 'effect/ui/html/testing'
import { Dialog, DialogEvents } from 'effect/ui/kit'
import { Locator } from 'effect/ui/testing'
import { ShortcutsDialog, ShortcutsDialogEvents } from './ShortcutsDialog.ts'

// The tab's keys (the Next app's `shortcuts-dialog.test.tsx`).

const props = { screen: 'agents' as const, keymap: defaultKeymap, installed: false, mac: true }

/** A list's rows, each `keys label`. */
const rowsOf = (
  scene: { readonly all: (locator: Locator.Locator) => ReadonlyArray<Locator.Node> },
  list: string
) =>
  scene
    .all(Locator.inside(Locator.attr('aria-label', list), Locator.tag('div')))
    .map(row => Locator.textOf(row))

describe('ShortcutsDialog', () => {
  it.effect("lists the tab's keys, then the others", () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(ShortcutsDialog, props)

      s.expect(HtmlLocator.role('dialog', { name: 'Keys · Agents' }))
        .toExist()
        .expect(Locator.text('While typing, ', { exact: false }))
        .toHaveText('While typing, ⌘G first')

      assert.deepStrictEqual(rowsOf(s, 'Keys'), [
        'j kmove',
        'edone',
        'ssnooze',
        '/filter',
        'itype in the chat',
        'u d Gscroll the chat, latest',
        'cnew session',
        '1–9Nth session (Agents)',
        'a p t ,tabs',
        '?shortcuts'
      ])
      assert.deepStrictEqual(rowsOf(s, 'Also'), [
        '↵open, or fold a section',
        '↓ ↑move',
        'escclose the session',
        '⌘Knew session',
        '⌘/shortcuts',
        "⌘POpenCode's palette (in the chat)"
      ])
    })
  )

  it.effect("Projects' keys, the user's, and the installed app's chords", () =>
    Effect.gen(function* () {
      const projects = yield* HtmlScene.make(ShortcutsDialog, { ...props, screen: 'projects' })

      assert.deepStrictEqual(rowsOf(projects, 'Keys').slice(0, 2), [
        'j kproject',
        '/find a project'
      ])

      const custom = yield* HtmlScene.make(ShortcutsDialog, {
        ...props,
        keymap: resolveKeymap({ down: 'n', leader: 'KeyE' }),
        installed: true
      })

      custom
        .expect(Locator.text('While typing, ', { exact: false }))
        .toHaveText('While typing, ⌘E first, or hold ⌘ or ⌃ with the key (the app)')

      assert.strictEqual(rowsOf(custom, 'Keys')[0], 'n kmove')
    })
  )

  it.effect('closes on its own Escape or backdrop', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(ShortcutsDialog, props)

      s.childEmit(Dialog, DialogEvents.RequestedClose({ reason: 'escape-key' })).emitted(
        ShortcutsDialogEvents.RequestedClose()
      )
    })
  )
})
