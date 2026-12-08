import type { Launch } from '#domain/Vltra'
import type { AwaitedLaunchSchema } from '../shell/ShellModel.ts'

// The launch started from this page (the Next app's `useLaunchAutoOpen`): its session opens once
// ready if the user is still where they started it and opened nothing else meanwhile; otherwise
// it stays listed to click.

export type AwaitedLaunch = typeof AwaitedLaunchSchema.Type

/** What the awaited launch became, and the session to open now, if any. */
export type LaunchFollowed = {
  readonly awaited: AwaitedLaunch | null
  readonly open: string | undefined
}

export const followLaunch = (
  awaited: AwaitedLaunch | null,
  launches: ReadonlyArray<Launch>,
  where: { readonly selected: string | null; readonly screen: string }
): LaunchFollowed => {
  if (awaited === null) return { awaited, open: undefined }

  // Moved on: another session, another tab.
  if (where.selected !== awaited.selected || where.screen !== awaited.screen) {
    return { awaited: null, open: undefined }
  }

  const launch = launches.find(item => item.id === awaited.id)

  // Dismissed or expired after it showed up: nothing to wait for.
  if (launch === undefined) return { awaited: awaited.seen ? null : awaited, open: undefined }

  if (launch.status === 'failed') return { awaited: null, open: undefined }

  if (launch.status === 'ready' && launch.sessionID !== undefined) {
    return { awaited: null, open: launch.sessionID }
  }

  return { awaited: { ...awaited, seen: true }, open: undefined }
}
