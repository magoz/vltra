import { Option, Schema } from 'effect'
import type { RetiredCheckout, UnmarkedCheckout } from '@/lib/services/worktrees/service'

// Pure readers for what `worktree-manage` (dotfiles, home/scripts/.local/share/worktree) prints, and
// the argv Vltra gives it. Everything shaped by it stops here.

const Token = Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/))

/** `plan-checkout --unmarked` stdout: the checkout, the leases a retirement releases, the token. */
const Plan = Schema.fromJsonString(
  Schema.Struct({ path: Schema.String, releases: Schema.Array(Schema.String), token: Token })
)

/** `retire-checkout --unmarked` stdout. */
const Retired = Schema.fromJsonString(
  Schema.Struct({
    status: Schema.Literal('retired'),
    path: Schema.String,
    released: Schema.Array(Schema.String),
    branch: Schema.String
  })
)

const decodePlan = Schema.decodeUnknownOption(Plan)

const decodeRetired = Schema.decodeUnknownOption(Retired)

/** The plan's token, only when the plan is for `directory`. */
export const parsePlan = (stdout: string, directory: string): Option.Option<string> =>
  Option.flatMap(decodePlan(stdout.trim()), plan =>
    plan.path === directory ? Option.some(plan.token) : Option.none()
  )

/** The retirement's outcome, only when it is `directory`'s. */
export const parseRetired = (stdout: string, directory: string): Option.Option<RetiredCheckout> =>
  Option.flatMap(decodeRetired(stdout.trim()), retired =>
    retired.path === directory
      ? Option.some({ released: retired.released, branch: retired.branch })
      : Option.none()
  )

/**
 * worktree-manage's reason: its last stderr line is its own sanitized `worktree-manage: …` message
 * (it never prints command output or values). Anything else is not repeated.
 */
export const managerReason = (stderr: string): string => {
  const line = stderr.trim().split('\n').at(-1) ?? ''
  const reason = /^worktree-manage: ([ -~]{1,300})$/.exec(line)?.[1]

  return reason === undefined || reason.includes('://') ? 'unknown refusal' : reason
}

export const planArgs = ({ primary, directory }: UnmarkedCheckout): ReadonlyArray<string> => [
  'plan-checkout',
  '--unmarked',
  '--cwd',
  primary,
  '--path',
  directory
]

export const retireArgs = (
  { primary, directory }: UnmarkedCheckout,
  token: string
): ReadonlyArray<string> => [
  'retire-checkout',
  '--unmarked',
  '--cwd',
  primary,
  '--path',
  directory,
  '--confirm',
  directory,
  '--expect-plan',
  token
]

/**
 * The environment without Herdr's pane identity (`HERDR_*`): Vltra's process may have inherited
 * one, and it is never the user's pane (the dotfiles plugin's `withoutPaneEnv` does the same).
 */
export const withoutPaneEnv = (
  env: Readonly<Record<string, string | undefined>>
): Record<string, string> =>
  Object.fromEntries(
    Object.entries(env).flatMap(([key, value]) =>
      value === undefined || key.startsWith('HERDR_') ? [] : [[key, value]]
    )
  )
