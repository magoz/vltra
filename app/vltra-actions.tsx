'use client'

import { createContext, useContext } from 'react'
import type { ReactNode } from 'react'
import { VltraActionResult } from '@/app/vltra-action-result'
import type { VltraActionFailure, VltraActionValue } from '@/app/vltra-action-result'
import type {
  MarkHandledInput,
  MarkViewedInput,
  ReopenInput,
  SnoozeInput,
  UnsnoozeInput
} from '@/domain/SessionRpcs'
import type { DeleteProjectInput } from '@/lib/data/vltra/actions'
import type {
  DeleteBranchesInput,
  LaunchInput,
  NewSession,
  NewSessionInput,
  RetireWorktreeInput,
  SuggestBranchInput
} from '@/lib/data/vltra/launcher'
import type { DismissLaunchInput } from '@/domain/LaunchRpcs'
import type { SavePushDeviceInput } from '@/domain/PushRpcs'
import type { PushDeviceInput } from '@/lib/data/vltra/push'
import type { SaveSettingsInput } from '@/lib/data/vltra/settings'
import type {
  BranchDeletions,
  BranchSuggestion,
  PushDevice,
  RetiredWorktree,
  VltraSettings
} from '@/domain/Vltra'

/** The mutations the dashboard can run; the server actions in production, fakes in tests. */
export type VltraActions = {
  readonly markHandled: (input: MarkHandledInput) => Promise<VltraActionResult>
  readonly reopen: (input: ReopenInput) => Promise<VltraActionResult>
  readonly snooze: (input: SnoozeInput) => Promise<VltraActionResult>
  readonly unsnooze: (input: UnsnoozeInput) => Promise<VltraActionResult>
  readonly markViewed: (input: MarkViewedInput) => Promise<VltraActionResult>
  /** Start a new worktree + session (returns at once; progress comes with the vltra). */
  readonly launch: (input: LaunchInput) => Promise<VltraActionValue<{ readonly launchID: string }>>
  readonly dismissLaunch: (input: DismissLaunchInput) => Promise<VltraActionResult>
  /** A new empty session in a repository or worktree. */
  readonly newSession: (input: NewSessionInput) => Promise<VltraActionValue<NewSession>>
  /** Retire a worktree, then its branch when GitHub has its commits (the value says). */
  readonly retireWorktree: (
    input: RetireWorktreeInput
  ) => Promise<VltraActionValue<RetiredWorktree>>
  /** Delete a repository's local branches, each checked on the server; an outcome per branch. */
  readonly deleteBranches: (
    input: DeleteBranchesInput
  ) => Promise<VltraActionValue<BranchDeletions>>
  /** Delete a project's sessions in OpenCode, for good. */
  readonly deleteProject: (input: DeleteProjectInput) => Promise<VltraActionResult>
  readonly suggestBranch: (input: SuggestBranchInput) => Promise<VltraActionValue<BranchSuggestion>>
  /** Turn this browser's notifications on (or refresh its subscription). */
  readonly savePushDevice: (input: SavePushDeviceInput) => Promise<VltraActionValue<PushDevice>>
  readonly removePushDevice: (input: PushDeviceInput) => Promise<VltraActionResult>
  readonly testPush: (input: PushDeviceInput) => Promise<VltraActionResult>
  /** Save the settings for every device (shortcuts, snooze wake time). */
  readonly saveSettings: (input: SaveSettingsInput) => Promise<VltraActionValue<VltraSettings>>
}

/** The action's result; a rejected call (Vltra unreachable) becomes an Error result. */
export const settled = <A,>(call: Promise<A>): Promise<A | VltraActionFailure> =>
  call.catch(() => VltraActionResult.Error({ message: 'Vltra is not reachable' }))

const VltraActionsContext = createContext<VltraActions | undefined>(undefined)

export function VltraActionsProvider({
  actions,
  children
}: {
  readonly actions: VltraActions
  readonly children: ReactNode
}) {
  return <VltraActionsContext value={actions}>{children}</VltraActionsContext>
}

export function useVltraActions(): VltraActions {
  const actions = useContext(VltraActionsContext)

  if (actions === undefined) throw new Error('useVltraActions needs a VltraActionsProvider')

  return actions
}
