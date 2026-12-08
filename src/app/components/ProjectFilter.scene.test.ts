import { describe, it } from '@effect/vitest'
import { Effect } from 'effect'
import { HtmlLocator, HtmlScene } from 'effect/ui/html/testing'
import { Combobox, ComboboxEvents } from 'effect/ui/kit'
import { ProjectFilter, ProjectFilterEvents } from './ProjectFilter.ts'

// Agents' project filter (the Next app's `project-filter.test.tsx`, variant `bare`).

const options = [
  { id: 'prj_vltra', name: 'vltra' },
  { id: 'prj_o_o', name: 'o-o' }
]

const trigger = HtmlLocator.role('combobox', { name: 'Project filter' })

describe('ProjectFilter', () => {
  it.effect('shows the filtered project, or every project', () =>
    Effect.gen(function* () {
      const all = yield* HtmlScene.make(ProjectFilter, { value: null, options, open: false })

      all.expect(trigger).toHaveText('All projects')

      const one = yield* HtmlScene.make(ProjectFilter, { value: 'prj_o_o', options, open: false })

      one.expect(trigger).toHaveText('o-o')
    })
  )

  it.effect('a pick asks for the URL and closes; "All projects" is no filter', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(ProjectFilter, { value: 'prj_o_o', options, open: true })

      s.childEmit(Combobox, ComboboxEvents.Picked({ value: 'prj_vltra', reason: 'item-press' }))
        .emitted(
          ProjectFilterEvents.Picked({ project: 'prj_vltra' }),
          ProjectFilterEvents.RequestedClose()
        )
        .childEmit(Combobox, ComboboxEvents.Picked({ value: 'all-projects', reason: 'item-press' }))
        .emitted(
          ProjectFilterEvents.Picked({ project: null }),
          ProjectFilterEvents.RequestedClose()
        )
        .childEmit(Combobox, ComboboxEvents.RequestedClose({ reason: 'escape-key' }))
        .emitted(ProjectFilterEvents.RequestedClose())
    })
  )
})
