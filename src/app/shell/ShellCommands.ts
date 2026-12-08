import { Effect, Schema } from 'effect'
import { Command } from 'effect/ui'
import { Toaster } from 'effect/ui/kit'
import { ToastTypeSchema } from '../kit/Toast.ts'
import { GetLauncherList } from '../queries/GetLauncherList.ts'

// The shell's Commands its tabs' updates run too (`projects/ProjectsUpdate.ts`): toasts, and the
// launcher's list read again.

/** Shows a toast (`Toaster`, relayed to the root's `Toasts`); one with the same id is replaced. */
export class ShowToast extends Command.Service<ShowToast>()('toasts/ShowToast', {
  args: {
    id: Schema.String,
    type: ToastTypeSchema,
    title: Schema.String,
    description: Schema.optional(Schema.String),
    timeout: Schema.optional(Schema.Number)
  }
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const toaster = yield* Toaster

      return toast => toaster.add(toast)
    })
  )
}

/** Closes a toast that shows. */
export class CloseToast extends Command.Service<CloseToast>()('toasts/CloseToast', {
  args: { id: Schema.String }
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const toaster = yield* Toaster

      return ({ id }) => toaster.close(id)
    })
  )
}

/** Reads the launcher's list again (opening it, after a launch or a new session). */
export class ReloadLauncherList extends Command.Service<ReloadLauncherList>()(
  'launcher/ReloadLauncherList',
  { invalidates: () => [GetLauncherList] }
) {
  static readonly layer = this.toLayer(() => Effect.void)
}
