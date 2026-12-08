import type { VltraRow } from '#domain/Vltra'
import { Effect, Predicate } from 'effect'
import { Story } from 'effect/ui/testing'
import { ShellNoDeps } from '../Shell.ts'
import { loadedQueries, rows, shellAt, shellProps } from './ShellFixtures.ts'

// The shell's Stories' helpers.

/** A story at `url` with every query loaded (the vltra of `shown`). */
export const storyAt = (
  url: string,
  fields: Parameters<typeof shellAt>[1] = {},
  shown: ReadonlyArray<VltraRow> = rows
) =>
  Effect.map(Story.make(ShellNoDeps, shellProps(url)), story =>
    story.given(shellAt(url, fields), loadedQueries(shown))
  )

const routerCommands = new Set(['effect/ui/Router/Push', 'effect/ui/Router/Replace'])

/** The routes the pending Router pushes and replaces go to. */
export const pendingRoutes = (story: {
  readonly pending: ReadonlyArray<{
    readonly command: { readonly name: string; readonly args: unknown }
  }>
}) =>
  story.pending.flatMap(({ command }) =>
    routerCommands.has(command.name) && Predicate.hasProperty(command.args, 'route')
      ? [command.args.route]
      : []
  )
