import { HostRange } from '#domain/Vltra'
import { Schema } from 'effect'
import { Html } from 'effect/ui/html'
import { FollowVltra } from '../queries/FollowVltra.ts'
import { GetMerges } from '../queries/GetMerges.ts'
import { GetLauncherList } from '../queries/GetLauncherList.ts'
import { GetHost } from '../queries/GetHost.ts'
import { GetHostUsage } from '../queries/GetHostUsage.ts'
import { GetRunSummary } from '../queries/GetRunSummary.ts'
import { GetSettings } from '../queries/GetSettings.ts'
import { screenOf } from '../routes.ts'
import { shellState, summaryArgs } from './ShellState.ts'
import { GetUsage } from '../queries/GetUsage.ts'
import {
  AgentsSectionSchema,
  DashboardRouteSchema,
  ShellMessage,
  ShellModel
} from './ShellModel.ts'

/**
 * The shell's definition (`Shell.ts` makes it): its Schemas and queries, apart so the Agents tab's
 * fragments (`agents/AgentsTab.ts`) are typed against it.
 */
export const ShellDef = Html.component({
  name: 'Shell',
  props: Schema.Struct({
    route: DashboardRouteSchema,
    /** The docked section this browser kept open (`vltra.agents.section`). */
    openSection: Schema.NullOr(AgentsSectionSchema),
    /** The client build the page runs (`index.html`'s); `null` under `vite dev`: no reload. */
    build: Schema.NullOr(Schema.String),
    /** A Mac: `⌃` is free there, `⌘` edits (the installed app's chords, the shortcuts' hint). */
    mac: Schema.Boolean,
    /** The host graph's range this browser kept (`vltra.host.range`). */
    hostRange: HostRange,
    /** The phone layout as the window measured it before the first paint (`phoneQuery`). */
    phone: Schema.Boolean,
    /** The browser's time zone, which Stats' days and hours follow. */
    timeZone: Schema.String
  }),
  model: ShellModel,
  message: ShellMessage,
  queries: {
    live: {
      query: FollowVltra,
      args: () => ({}),
      onChange: () => ShellMessage.ChangedLive()
    },
    settings: { query: GetSettings, args: () => ({}) },
    launcher: { query: GetLauncherList, args: () => ({}) },
    usage: { query: GetUsage, args: () => ({}) },
    host: { query: GetHost, args: () => ({}) },
    merges: { query: GetMerges, args: () => ({}) },
    // The phone's needs-you cards: the latest answer of each finished run they show.
    summaries: {
      queryMany: GetRunSummary,
      args: ({ model, queries }) =>
        model.phone && screenOf(model.route) === 'agents'
          ? summaryArgs(shellState(model, queries))
          : []
    },
    // Only while the host panel (or the phone's host sheet) is open; each open reads afresh.
    hostUsage: {
      query: GetHostUsage,
      args: ({ model }) =>
        model.hostPanelOpen ? { range: model.hostRange, opened: model.hostPanelOpens } : undefined
    }
  },
  // The route is the URL's, the rest follows the server: each mount starts from `init`.
  restore: false
})
