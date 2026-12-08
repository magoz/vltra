import {
  countLineText,
  needYouCount,
  needYouText,
  showsWorking,
  workingDetail
} from '#domain/CountLine'
import type { LinkStatus } from '#domain/LinkStatus'
import type { VltraCounts } from '#domain/Vltra'
import type { VltraScreen } from '#domain/VltraHref'
import type { View } from 'effect/ui'
import type { Html } from 'effect/ui/html'
import { cn } from '../kit/ClassNames.ts'
import { Icon } from '../kit/Icon.ts'
import { AppRoute, dashboardTo, screenOf } from '../routes.ts'
import type { DashboardRoute } from '../routes.ts'
import { HeaderConnection } from './HeaderConnection.ts'
import { Logo } from './Logo.ts'

/** The tabs, in order (the phone's bottom bar draws the same four). */
export const tabs: ReadonlyArray<{ readonly screen: VltraScreen; readonly label: string }> = [
  { screen: 'agents', label: 'Agents' },
  { screen: 'projects', label: 'Projects' },
  { screen: 'stats', label: 'Stats' },
  { screen: 'settings', label: 'Settings' }
]

const tabClass =
  'text-muted-foreground hover:text-foreground aria-[current=page]:border-b-foreground aria-[current=page]:text-foreground focus-visible:ring-ring/50 flex items-center border-b-2 border-b-transparent px-3 outline-none focus-visible:ring-[3px] focus-visible:ring-inset'

/**
 * A link to a tab from `route` (`dashboardTo`: the filter, Stats' range and the open session as
 * `moveTo` keeps them). A plain anchor: the Router takes a plain click in place (a history entry,
 * nothing fetched); a new tab or a copy gets the URL.
 */
export const TabLink = <M>(h: Html.H<M>, route: DashboardRoute, screen: VltraScreen) =>
  h.a.attr('href', AppRoute.print(dashboardTo(route, screen)))

/** The hairline between the header's readings on the right. */
const Hairline = <M>(h: Html.H<M>, key: string, className?: string) =>
  h.span.key(key).attr('aria-hidden', 'true').class(cn('bg-border h-4.5 w-px shrink-0', className))

const Separator = <M>(h: Html.H<M>) => h.span.class('text-muted-foreground').children(' · ')

/**
 * The count line: `4 need you · 17 working (5 waiting, 7 subagents) · 2 stuck` (needs me =
 * blocked + finished; waiting: working rows whose agent only waits; subagents: running now). Each
 * part shows only when any, so with nothing going on the line is empty. Where the header has no
 * room it ends in an ellipsis, the full line in its title (`countLineText`).
 */
export const CountLine = <M>(h: Html.H<M>, counts: VltraCounts) => {
  const needMe = needYouCount(counts)
  const detail = workingDetail(counts)

  const parts = [
    needMe > 0
      ? h.span
          .key('need-me')
          .class('text-attention font-semibold whitespace-nowrap')
          .children(`${needMe} ${needYouText(needMe)}`)
      : undefined,
    showsWorking(counts)
      ? h.span
          .key('working')
          .class('whitespace-nowrap')
          .children(
            `${counts.working} working`,
            detail.length > 0 &&
              h.span.class('text-muted-foreground').children(` (${detail.join(', ')})`)
          )
      : undefined,
    counts.stuck > 0
      ? h.span
          .key('stuck')
          .class('text-destructive whitespace-nowrap')
          .children(`${counts.stuck} stuck`)
      : undefined
  ].filter(part => part !== undefined)

  const text = countLineText(counts)

  // One line: cut short with an ellipsis where the header has no room, the whole of it in the title.
  return h.p
    .attrs({ 'aria-label': 'Session counts', title: text === '' ? undefined : text })
    .class('truncate')
    .children(
      parts.flatMap((part, index) =>
        index === 0 ? [part] : [Separator(h).key(`separator-${index}`), part]
      )
    )
}

/**
 * Desktop only (the phone gets its tab bar in a later slice): the logo and the tabs on the left
 * (the logo is the title), the count line centred (the only part that gives way: it truncates,
 * so the right side never leaves the screen), on the right the usage line (`usage`, once loaded;
 * beside the Merges reading it leaves under 91rem, so at 1440px, else 84rem), the box's merges (`merges`, never
 * while `merge-queue` is down) and the host's load (`host`, never off Linux), a hairline between
 * each, and, only when not live, the connection.
 * The caller draws the merges, the usage line and the host's load (their events are their own).
 */
export const VltraHeader = <M>(
  h: Html.H<M>,
  options: {
    readonly route: DashboardRoute
    readonly counts: VltraCounts
    readonly link: LinkStatus
    readonly merges?: View.Input<M> | undefined
    readonly usage?: View.Input<M> | undefined
    readonly host?: View.Input<M> | undefined
  }
) => {
  const { route, counts, link, merges, usage, host } = options
  const screen = screenOf(route)

  return h.header
    .class(
      'bg-background/95 supports-backdrop-filter:bg-background/80 sticky top-0 z-20 grid h-12 grid-cols-[1fr_minmax(0,max-content)_1fr] items-center gap-x-4 border-b px-4 backdrop-blur-sm max-lg:hidden'
    )
    .children(
      h.div.class('flex items-center self-stretch').children(
        h.h1
          .class('mr-6 flex items-center self-stretch')
          .children(
            TabLink(h, route, 'agents')
              .class(
                'focus-visible:ring-ring/50 flex items-center self-stretch outline-none focus-visible:ring-[3px] focus-visible:ring-inset'
              )
              .children(Logo(h))
          ),
        h.nav
          .attr('aria-label', 'Pages')
          .class('flex self-stretch')
          .children(
            tabs.map(tab =>
              TabLink(h, route, tab.screen)
                .key(tab.screen)
                .attr('aria-current', tab.screen === screen ? 'page' : undefined)
                .class(tabClass)
                .children(tab.label)
            )
          )
      ),
      h.div.class('min-w-0 text-sm whitespace-nowrap').children(CountLine(h, counts)),
      h.div.class('flex items-center justify-end gap-x-5 whitespace-nowrap').children(
        // Beside the Merges reading the usage line leaves under 91rem instead of 84rem, so a typical
        // count line still sits centred at 1440px (`max-[90rem]` is `width < 90rem`: at exactly
        // 1440px the usage line stayed and the count line sat off centre, cut). Beside the usage
        // line a typical count line needs about 108rem.
        usage === undefined
          ? null
          : h.span
              .key('usage')
              .class(cn('contents', merges !== undefined && 'max-[91rem]:hidden'))
              .children(usage),
        usage === undefined || (merges === undefined && host === undefined)
          ? null
          : Hairline(
              h,
              'after-usage',
              cn('max-[84rem]:hidden', merges !== undefined && 'max-[91rem]:hidden')
            ),
        merges,
        merges === undefined || host === undefined ? null : Hairline(h, 'after-merges'),
        host,
        HeaderConnection(h, { key: link.healthy ? 'live' : 'down', props: { link } })
      )
    )
}

/**
 * The phone's tab bar (the Next app's `BottomTabs`), fixed at the foot, 56px plus the safe area:
 * 13px labels, the tab showing semibold in ink under a 2px rule, Agents followed by the needs-you
 * count in green (unfiltered, like the count line; hidden from the tab's name), Settings as a
 * gear, then `+` in green behind a hairline (`onNew`: the launcher).
 */
export const BottomTabs = <M>(
  h: Html.H<M>,
  options: { readonly route: DashboardRoute; readonly needYou: number; readonly onNew: M }
) => {
  const screen = screenOf(options.route)

  return h.nav
    .attr('aria-label', 'Pages')
    .class(
      'bg-background fixed inset-x-0 bottom-0 z-20 flex border-t pb-[env(safe-area-inset-bottom)]'
    )
    .children(
      tabs.map(tab =>
        TabLink(h, options.route, tab.screen)
          .key(tab.screen)
          .attr('aria-current', tab.screen === screen ? 'page' : undefined)
          .class(
            cn(
              'text-muted-foreground aria-[current=page]:border-t-foreground aria-[current=page]:text-foreground focus-visible:ring-ring/50 -mt-px flex h-14 items-center justify-center gap-1.5 border-t-2 border-t-transparent text-[13px] outline-none focus-visible:ring-[3px] focus-visible:ring-inset aria-[current=page]:font-semibold',
              tab.screen === 'settings' ? 'w-13' : 'flex-1'
            )
          )
          .children(
            tab.screen === 'settings'
              ? [
                  Icon(h, 'settings', 'size-4.5 [stroke-width:1.6]'),
                  h.span.class('sr-only').children(tab.label)
                ]
              : tab.label,
            tab.screen === 'agents' &&
              options.needYou > 0 &&
              h.span
                .attrs({ 'aria-hidden': 'true', 'data-count': '' })
                .class('text-attention text-[11px] font-semibold tabular-nums')
                .children(String(options.needYou))
          )
      ),
      h.button
        .attrs({ type: 'button', 'aria-label': 'New (launcher)' })
        .class(
          'text-attention focus-visible:ring-ring/50 flex h-14 w-15 items-center justify-center border-l outline-none focus-visible:ring-[3px] focus-visible:ring-inset'
        )
        .on('click', options.onNew)
        .children(Icon(h, 'plus', 'size-4.5 [stroke-width:1.6]'))
    )
}
