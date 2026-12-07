import { Data } from 'effect'
import type {
  InterruptReason,
  Outcome,
  PendingForm,
  PendingPermission,
  ProjectRecord,
  RetryInfo,
  RunningShell,
  RunningWatch,
  SessionActivity,
  SessionRecord,
  Snooze
} from '@/lib/data/vltra/types'

/**
 * Vltra's view of the OpenCode events it cares about, already decoded and narrowed at the
 * OpenCode boundary (`src/lib/services/opencode/events.ts`). Times are epoch milliseconds.
 */
export type VltraEvent = Data.TaggedEnum<{
  SessionUpserted: { readonly session: SessionRecord }
  SessionRemoved: { readonly sessionID: string }
  SessionRenamed: { readonly sessionID: string; readonly title: string }
  AgentSelected: { readonly sessionID: string; readonly agent: string }
  ModelSelected: { readonly sessionID: string; readonly model: string }
  UsageUpdated: { readonly sessionID: string; readonly cost: number; readonly tokens: number }
  ExecutionStarted: { readonly sessionID: string; readonly at: number }
  ExecutionEnded: {
    readonly sessionID: string
    readonly at: number
    readonly outcome: Outcome
    /**
     * For `interrupted`: why. `shutdown` does not advance `time.idle` (the run resumes after the
     * restart), so it only stops the session.
     */
    readonly reason: InterruptReason | undefined
  }
  RetryScheduled: { readonly sessionID: string; readonly retry: RetryInfo; readonly at: number }
  StatusChanged: {
    readonly sessionID: string
    readonly status: 'idle' | 'busy' | 'retry'
    readonly at: number
  }
  /** A step, reasoning, text, or tool call started. `callID` identifies a tool call. */
  ActivityChanged: {
    readonly sessionID: string
    readonly activity: SessionActivity
    readonly callID: string | undefined
    readonly at: number
  }
  /** A tool call's input is complete; `detail` summarises it for display. */
  ToolCalled: {
    readonly sessionID: string
    readonly callID: string
    readonly detail: string | undefined
    readonly at: number
  }
  Viewed: { readonly sessionID: string; readonly idle: number }
  /** Vltra's markers changed (`session.metadata.updated`); undefined when removed. */
  HandledChanged: {
    readonly sessionID: string
    readonly handled: number | undefined
    readonly reopened?: number | undefined
    readonly snoozed?: Snooze | undefined
  }
  /** The interrupt reason of the run ending at `idle`, recovered from the session log. */
  InterruptRecovered: {
    readonly sessionID: string
    readonly idle: number
    readonly reason: InterruptReason
  }
  PermissionAsked: { readonly permission: PendingPermission }
  PermissionReplied: { readonly requestID: string }
  FormCreated: { readonly form: PendingForm }
  FormSettled: { readonly formID: string }
  /** OpenCode started a shell command for a session (`shell.created`). */
  ShellStarted: { readonly shell: RunningShell }
  /** A shell command exited, timed out, was killed, or was removed. */
  ShellEnded: { readonly shellID: string }
  /** Vltra read a running shell's process id (`shell.created` does not carry it). */
  ShellProcessFound: { readonly shellID: string; readonly pid: number }
  /**
   * Vltra read the ports the checked shells' process trees listen on (not an OpenCode event).
   * Shells not checked keep what they had.
   */
  ShellsChecked: { readonly ports: ReadonlyMap<string, ReadonlyArray<number>> }
  /** Vltra read the `until` watches of every folder that may wait (replaces all it knew). */
  WatchesLoaded: { readonly watches: ReadonlyArray<RunningWatch> }
  /** The `until` watches that will wake `sessionID` now (`rpc.dotfiles-until.changed`). */
  WatchesChanged: { readonly sessionID: string; readonly watches: ReadonlyArray<RunningWatch> }
  ProjectUpserted: { readonly project: ProjectRecord }
  WorktreesLoaded: { readonly projectID: string; readonly directories: ReadonlyArray<string> }
  /**
   * Vltra checked session directories on disk (not an OpenCode event): `true` when gone. Merged
   * into what the model already knows.
   */
  DirectoriesChecked: { readonly directories: ReadonlyMap<string, boolean> }
}>

export const VltraEvent = Data.taggedEnum<VltraEvent>()

/**
 * What the OpenCode event stream yields to the watcher: the stream-open marker, model events,
 * and follow-ups that need another OpenCode read before they can be applied.
 */
export type OpenCodeSignal = Data.TaggedEnum<{
  Connected: Record<never, never>
  Apply: { readonly event: VltraEvent }
  RefreshSession: { readonly sessionID: string }
  RefreshWorktrees: { readonly projectID: string }
  /** Reload the whole snapshot (for changes events cannot describe, e.g. project adoption). */
  Resync: Record<never, never>
}>

export const OpenCodeSignal = Data.taggedEnum<OpenCodeSignal>()

/** The session an event is about, when it must already be known to the model. */
export const eventSessionID = (event: VltraEvent): string | undefined =>
  VltraEvent.$match(event, {
    SessionUpserted: () => undefined,
    SessionRemoved: () => undefined,
    SessionRenamed: ({ sessionID }) => sessionID,
    AgentSelected: ({ sessionID }) => sessionID,
    ModelSelected: ({ sessionID }) => sessionID,
    UsageUpdated: ({ sessionID }) => sessionID,
    ExecutionStarted: ({ sessionID }) => sessionID,
    ExecutionEnded: ({ sessionID }) => sessionID,
    RetryScheduled: ({ sessionID }) => sessionID,
    StatusChanged: ({ sessionID }) => sessionID,
    // Live activity is cosmetic and frequent: never worth a session read on its own.
    ActivityChanged: () => undefined,
    ToolCalled: () => undefined,
    Viewed: ({ sessionID }) => sessionID,
    HandledChanged: ({ sessionID }) => sessionID,
    // Recovered for a session already in the model; nothing to apply otherwise.
    InterruptRecovered: () => undefined,
    PermissionAsked: ({ permission }) => permission.sessionID,
    PermissionReplied: () => undefined,
    FormCreated: ({ form }) => form.sessionID,
    FormSettled: () => undefined,
    ShellStarted: ({ shell }) => shell.sessionID,
    ShellEnded: () => undefined,
    ShellProcessFound: () => undefined,
    ShellsChecked: () => undefined,
    // Waits matter only for sessions Vltra shows; an unknown one is read with its next event.
    WatchesLoaded: () => undefined,
    WatchesChanged: () => undefined,
    ProjectUpserted: () => undefined,
    WorktreesLoaded: () => undefined,
    DirectoriesChecked: () => undefined
  })
