import type { PullRequest } from '#domain/Vltra'
import type { Html } from 'effect/ui/html'
import { cn } from '../kit/ClassNames.ts'

const numbered = (pr: PullRequest, state: string) =>
  pr.number === undefined ? `PR ${state}` : `#${pr.number} ${state}`

/** The badge's words; `plain` (the Projects page) drops `retire`. */
const prText = (pr: PullRequest, plain: boolean): string | undefined => {
  switch (pr.state) {
    case 'open':
      return numbered(pr, 'open')
    case 'merged':
    case 'closed':
      return plain ? numbered(pr, pr.state) : `${pr.state} · retire`
    case 'none':
      return plain ? 'no PR' : undefined
    case 'unknown':
      return undefined
  }
}

/**
 * A badge's link: never underlined (Vltra's links are not); a hover turns muted text to ink, as
 * the host panel's session links. Green and red stay as they are.
 */
const linkClass = 'hover:text-foreground no-underline'

/** Whether the badge's own text is muted (a hover then inks it); green and red keep theirs. */
const isMuted = (pr: PullRequest, plain: boolean) =>
  pr.state === 'open' || pr.state === 'none' || (pr.state === 'merged' && plain)

/**
 * `#123 open`, `merged · retire` (green), `closed · retire` (red), then the issues it closes
 * (`· closes #98`); nothing without a PR or while unknown. Links to the PR and the issues when
 * `link`. The Next app's `PrBadge` (`app/worktree-badges.tsx`).
 */
export const PrBadge = <M>(
  h: Html.H<M>,
  options: {
    readonly pr: PullRequest
    readonly link?: boolean
    readonly plain?: boolean
    readonly className?: string
  }
) => {
  const { pr } = options
  const link = options.link ?? false
  const plain = options.plain ?? false
  const text = prText(pr, plain)

  if (text === undefined) return null

  const classes = cn(
    pr.state === 'merged' && (plain ? 'text-muted-foreground' : 'text-attention'),
    pr.state === 'closed' && 'text-destructive',
    (pr.state === 'open' || pr.state === 'none') && 'text-muted-foreground'
  )

  const muted = isMuted(pr, plain)
  const title = pr.number === undefined ? undefined : `Pull request #${pr.number} (${pr.state})`
  const issues = pr.issues ?? []

  return h.span.class(cn('whitespace-nowrap', options.className)).children(
    link && pr.url !== undefined
      ? h.a
          .attrs({ href: pr.url, target: '_blank', rel: 'noreferrer', title })
          .class(cn(classes, 'no-underline', muted && 'hover:text-foreground'))
          .children(text)
      : h.span.attr('title', title).class(classes).children(text),
    issues.length > 0 &&
      h.span.class('text-muted-foreground').children(
        ' · closes ',
        issues.flatMap((issue, index) => [
          index === 0 ? null : ', ',
          link
            ? h.a
                .key(String(issue.number))
                .attrs({
                  href: issue.url,
                  target: '_blank',
                  rel: 'noreferrer',
                  title: `Issue #${issue.number}`
                })
                .class(linkClass)
                .children(`#${issue.number}`)
            : `#${issue.number}`
        ])
      )
  )
}
