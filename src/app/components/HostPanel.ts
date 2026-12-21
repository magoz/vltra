import {
  ageText,
  axisMiddle,
  captionCores,
  captionMemory,
  clockText,
  commandName,
  commandPlace,
  coresFigure,
  cpuFigure,
  cpuParts,
  gigabytes,
  graphEnd,
  graphScale,
  graphStart,
  groupMeta,
  groupTitle,
  historySlots,
  hostFacts,
  hostRanges,
  idleText,
  idleTitle,
  isIdleGroup,
  isNoticeableCommand,
  isPartial,
  kindTag,
  legendEntries,
  legendLine,
  legendTitle,
  leftoverText,
  loadText,
  memoryFigure,
  memoryParts,
  memoryText,
  placeName,
  rangeText,
  ciDetails,
  serviceRows,
  servicesTotals,
  slotOf,
  spikeText,
  stallNote
} from '#domain/HostView'
import type { BarPart, BlockFigure, LegendEntry } from '#domain/HostView'
import { HostUsage } from '#domain/Vltra'
import type {
  HostCommand,
  HostGroup,
  HostHistory,
  HostRange,
  HostServices,
  HostSummary
} from '#domain/Vltra'
import { Predicate } from 'effect'
import { UiSchema } from 'effect/ui'
import type { View } from 'effect/ui'
import type { Html } from 'effect/ui/html'
import { isPlainClick } from '../agents/AgentRows.ts'
import { cn } from '../kit/ClassNames.ts'
import { AppRoute } from '../routes.ts'
import { labelClass } from './MeterCells.ts'

// The host panel (design "B · By session", the Next app's `host-panel.tsx`): CPU and memory as
// one bar each split by kind, then who uses the machine in one table of shared columns (each root
// session's track with a line per command, places without a session, the idle ones, the
// services), then the last 10 min / 30 min / hour / 24 hours and the leftovers. Only the middle
// scrolls. View functions over the caller's messages (`HostPanelMessages`): `HostLoad` draws it.

/** What the panel's controls send: a range picked, a session link clicked, the middle scrolled. */
export type HostPanelMessages<M> = {
  readonly pickedRange: (range: HostRange) => M
  readonly openedSession: (sessionID: string) => M
  readonly scrolled: (top: number) => M
}

/** The header's hover shows this many busy groups, then `N more`. */
export const hoverGroups = 5

const toneBackground: Readonly<Record<Exclude<BarPart['tone'], 'empty' | 'over'>, string>> = {
  1: 'var(--chart-1)',
  2: 'var(--chart-2)',
  3: 'var(--chart-3)',
  4: 'var(--chart-4)',
  5: 'var(--chart-5)'
}

/** 16px between sections, a hairline halfway; none inside a block. */
export const sectionRule = 'border-hairline mt-2 border-t pt-2'

/** A section's label: `CPU`, `MEMORY`, `IDLE`, `SERVICES`, `LAST 10 MIN`. */
export const sectionLabel = cn(labelClass, 'text-[10px] leading-none tracking-[0.14em]')

/** Beside the host's name: `up 32 days · disk 72%`, the disk's figures on hover. */
export const HostFacts = <M>(h: Html.H<M>, host: HostSummary) => {
  const facts = hostFacts(host)

  return facts.disk === undefined
    ? [facts.uptime]
    : [facts.uptime, ' · ', h.span.attr('title', facts.disk.title).children(facts.disk.text)]
}

/** A stacked bar, 6px under its title row: its parts side by side, each as wide as its value. */
export const StackBar = <M>(h: Html.H<M>, label: string, parts: ReadonlyArray<BarPart>) =>
  h.div
    .attrs({ role: 'img', 'aria-label': label })
    .class('mt-1.5 flex h-2.5 gap-0.5')
    .children(
      parts.map(part =>
        h.i
          .key(part.key)
          .attr('data-tone', String(part.tone))
          .style({
            flexGrow: String(part.value),
            flexBasis: '0',
            background:
              part.tone === 'empty' || part.tone === 'over' ? undefined : toneBackground[part.tone]
          })
          .class(
            cn(
              'block h-2.5 min-w-px',
              part.tone === 'empty' && 'bg-muted',
              part.tone === 'over' && 'bg-destructive'
            )
          )
      )
    )

/** A block's title row: its label left, its figure right (the value in ink, red when bad). */
export const TitleRow = <M>(
  h: Html.H<M>,
  label: string,
  figure: BlockFigure,
  notes: View.Input<M>
) =>
  h.p
    .class('flex items-baseline justify-between gap-3 leading-none')
    .children(
      h.span.class(sectionLabel).children(label),
      h.span
        .class('text-muted-foreground min-w-0 truncate text-[11px] tabular-nums')
        .children(
          h.span.class(figure.bad ? 'text-destructive' : 'text-foreground').children(figure.value),
          figure.rest,
          notes
        )
    )

/** A bar's legend on one line: the first entries, then `+2`; every entry on hover. */
export const Legend = <M, E extends LegendEntry>(
  h: Html.H<M>,
  entries: ReadonlyArray<E>,
  figure: (value: number, entry: E) => string
) => {
  if (entries.length === 0) return null

  const { shown, more } = legendLine(entries)

  return h.p
    .attr('title', legendTitle(entries, figure))
    .class('text-muted-foreground mt-[5px] flex gap-3 text-[10.5px] leading-[1.35]')
    .children(
      h.span.class('min-w-0 truncate').children(
        shown.map((entry, index) =>
          h.span
            .key(entry.key)
            .class(cn(index > 0 && 'ml-3'))
            .children(
              h.i
                .attr('aria-hidden', 'true')
                .style({ background: toneBackground[entry.tone] })
                .class('mr-1 inline-block size-2 align-[-0.05em]'),
              `${entry.name} `,
              h.span.class('text-foreground tabular-nums').children(figure(entry.value, entry))
            )
        )
      ),
      more > 0 ? h.span.class('shrink-0').children(`+${more}`) : null
    )
}

/** CPU and memory as one bar each, split by kind (from `usage` once read). */
const UsageBars = <M>(h: Html.H<M>, host: HostSummary, usage: HostUsage | undefined) => {
  const kinds = usage?.kinds ?? []
  const used = usage?.cores ?? Math.min(host.load.one, host.cores)
  const load = loadText(host)
  const memory = memoryFigure(host)
  const stall = stallNote(host)
  const cpuBar = cpuParts(host, kinds, used)
  const memoryBar = memoryParts(host, kinds)

  return h.section
    .attr('aria-label', 'Resources')
    .class('shrink-0')
    .children(
      TitleRow(h, 'CPU', cpuFigure(host, used), [
        ' · ',
        h.span.class(cn(load.bad && 'text-destructive')).children(load.text)
      ]),
      StackBar(h, 'CPU by kind', cpuBar),
      Legend(h, legendEntries(cpuBar, captionCores), coresFigure),
      memory === undefined
        ? null
        : h.div.class(sectionRule).children(
            TitleRow(
              h,
              'Memory',
              memory,
              memory.swap === undefined ? null : ` · ${memory.swap} in swap`
            ),
            StackBar(h, 'Memory by kind', memoryBar),
            Legend(h, legendEntries(memoryBar, captionMemory), value => `${gigabytes(value)} GB`),
            stall === undefined
              ? null
              : h.p.class('text-destructive mt-[5px] text-[10.5px] leading-[1.35]').children(stall)
          )
    )
}

/** An uppercase hairline tag: a command's kind. */
const Tag = <M>(h: Html.H<M>, text: string) =>
  h.span
    .class(
      'text-muted-foreground inline-block shrink-0 rounded-[3px] border px-1 py-0.5 text-[9px] leading-none font-medium tracking-[0.1em] uppercase'
    )
    .children(text)

/**
 * The middle's columns, shared by every row so the figures line up across groups: the name, then
 * cores, GB, age (the Merges popover's: slots, done, age); fixed widths, the figures right-aligned
 * in tabular numbers.
 */
export const columns =
  'grid grid-cols-[minmax(0,1fr)_2.5rem_2rem_2rem] items-baseline gap-x-1.5 leading-normal'

export const figureCell = 'text-right whitespace-nowrap tabular-nums'

/** The header row over the middle's columns: `CORES`, `RAM` (GB), `AGE` unless told others. */
export const ColumnHeads = <M>(
  h: Html.H<M>,
  labels: readonly [string, string, string] = ['Cores', 'RAM', 'Age']
) => {
  const head = cn(labelClass, figureCell, '-mr-[0.14em] text-[10px] leading-none tracking-[0.14em]')

  return h.p.class(columns).children(
    h.span,
    labels.map(label => h.span.key(label).class(head).children(label))
  )
}

/** A row's figures without units: cores, GB (the exact figure on hover), age; blank without. */
const Figures = <M>(
  h: Html.H<M>,
  figures: {
    readonly cores?: number | undefined
    readonly memory?: number | undefined
    readonly age?: number | undefined
  }
) => [
  h.span
    .class(cn(figureCell, 'font-medium'))
    .children(figures.cores === undefined ? null : coresFigure(figures.cores)),
  h.span
    .attr('title', figures.memory === undefined ? undefined : memoryText(figures.memory))
    .class(cn(figureCell, 'text-muted-foreground font-normal'))
    .children(figures.memory === undefined ? null : gigabytes(figures.memory)),
  h.span
    .class(cn(figureCell, 'text-muted-foreground font-normal'))
    .children(figures.age === undefined ? null : ageText(figures.age))
]

/**
 * The panel's links (a session's title here, an item's in the Merges popover): never underlined; a
 * hover turns muted text to ink, the keyboard's focus shows its ring.
 */
export const panelLinkClass =
  'focus-visible:ring-ring/50 hover:text-foreground truncate no-underline outline-none focus-visible:ring-[3px]'

/** A session's title, linked: opens it in Agents. */
const SessionLink = <M>(h: Html.H<M>, messages: HostPanelMessages<M>, id: string, text: string) =>
  h.a
    .attr('href', AppRoute.print(AppRoute.Dashboard({ search: { session: id } })))
    .on('click', payload => (isPlainClick(payload) ? messages.openedSession(id) : undefined), {
      preventDefault: true
    })
    .class(panelLinkClass)
    .children(text)

/** A command under its group: its kind tag, the command (and subagent), where it runs, figures. */
const CommandRow = <M>(h: Html.H<M>, command: HostCommand) => {
  const place = commandPlace(command)
  const name = commandName(command)
  const what = command.agent === undefined ? name : `${name} · ${command.agent}`

  return h.li
    .key(`${command.kind}:${command.command}:${command.directory ?? ''}:${command.agent ?? ''}`)
    .class(columns)
    .children(
      h.span
        .attr('title', place === undefined ? what : `${what}\n${place}`)
        .class('flex min-w-0 items-baseline gap-x-2 pl-3')
        .children(
          Tag(h, kindTag(command)),
          h.span
            .class('min-w-0 truncate')
            .children(
              h.code.class('text-foreground font-medium').children(name),
              command.agent === undefined ? null : ` · ${command.agent}`
            ),
          place === undefined
            ? null
            : h.span
                .class('text-muted-foreground min-w-0 flex-1 truncate text-[11px]')
                .children(place)
        ),
      Figures(h, { cores: command.cores, memory: command.memory, age: command.age })
    )
}

/**
 * One group: a root session's track (its title linked) or a place without a session with its
 * totals, its meta line, then a line per command; a group of one command says it on its second
 * line instead.
 */
const GroupBlock = <M>(h: Html.H<M>, messages: HostPanelMessages<M>, group: HostGroup) => {
  const title = groupTitle(group)
  const [only, ...others] = group.commands
  const single = only !== undefined && others.length === 0 && only.instances === 1

  return h.li
    .key(group.session?.id ?? group.directory ?? '')
    .attr('aria-label', title)
    .children(
      h.p
        .class(cn(columns, 'text-[12.5px] font-semibold'))
        .children(
          group.session === undefined
            ? h.span.class('truncate').children(title)
            : SessionLink(h, messages, group.session.id, title),
          Figures(h, { cores: group.cores, memory: group.memory })
        ),
      single
        ? h.p
            .class(cn(columns, 'text-muted-foreground text-[11px]'))
            .children(
              h.span
                .class('min-w-0 truncate')
                .children(
                  `${group.session === undefined ? 'no session' : placeName(only)} · `,
                  h.code.class('text-[10.5px]').children(commandName(only)),
                  only.agent === undefined ? '' : ` · ${only.agent}`
                ),
              Figures(h, { age: only.age })
            )
        : [
            h.p.class('text-muted-foreground truncate text-[11px]').children(groupMeta(group)),
            h.ul.children(
              group.commands.filter(isNoticeableCommand).map(command => CommandRow(h, command))
            )
          ]
    )
}

/** The groups using next to no CPU, muted under `IDLE`: a row each, its GB in the column. */
const IdleLine = <M>(
  h: Html.H<M>,
  messages: HostPanelMessages<M>,
  groups: ReadonlyArray<HostGroup>
) =>
  h.section
    .attr('aria-label', 'Idle')
    .class('text-muted-foreground mt-2.5')
    .children(
      h.p.class(cn(columns, 'text-[11px]')).children(h.span.class(sectionLabel).children('Idle')),
      h.ul.children(
        groups.map((group, index) =>
          h.li
            .key(group.session?.id ?? group.directory ?? String(index))
            .attr('title', idleTitle([group]))
            .class(cn(columns, 'text-[11px]'))
            .children(
              h.span
                .class('truncate pl-3')
                .children(
                  group.session === undefined
                    ? idleText(group)
                    : SessionLink(h, messages, group.session.id, idleText(group))
                ),
              Figures(h, { memory: group.memory })
            )
        )
      )
    )

const CiBlock = <M>(h: Html.H<M>, usage: HostUsage) => {
  const share = usage.kinds.find(part => part.kind === 'ci')
  const details = usage.ci === undefined ? undefined : ciDetails(usage.ci)

  if (share === undefined && details === undefined) return null

  return h.section
    .attr('aria-label', 'CI')
    .class('mb-2.5 text-[11px] leading-normal')
    .children(
      h.p
        .class(columns)
        .children(
          h.span.class('font-medium').children(details?.label ?? 'CI · slot count unavailable'),
          Figures(h, share ?? {})
        ),
      details === undefined
        ? null
        : h.p.class('text-muted-foreground tabular-nums').children(details.waits),
      details?.warnings ? h.p.class('text-destructive').children(details.warnings) : null
    )
}

/** OpenCode, Vltra, the idle test databases and the other services, with their totals. */
const ServicesBlock = <M>(h: Html.H<M>, services: HostServices) => {
  const totals = servicesTotals(services)

  return h.section
    .attr('aria-label', 'Services')
    .class('text-muted-foreground mt-2.5')
    .children(
      h.p
        .class(cn(columns, 'text-[11px]'))
        .children(
          h.span.class(sectionLabel).children('Services'),
          Figures(h, { cores: totals.cores, memory: totals.memory })
        ),
      h.ul.children(
        serviceRows(services).map(row =>
          h.li
            .key(row.name)
            .class(cn(columns, 'text-[11px]'))
            .children(
              h.span
                .class('truncate pl-3')
                .children(`${row.name}${row.note === undefined ? '' : ` · ${row.note}`}`),
              Figures(h, { cores: row.cores, memory: row.memory })
            )
        )
      )
    )
}

/** The cleanup line's cells: one per GB, at most this many. */
const cleanupCells = 20

/** A rough figure: `<1 GB`, `~5 GB`. */
const roughGigabytes = (bytes: number) => {
  const value = bytes / 2 ** 30

  return value < 1 ? '<1 GB' : `~${Math.round(value)} GB`
}

/** What could be freed: the leftovers as a rough figure and a cell per GB; the list on hover. */
const CleanupLine = <M>(h: Html.H<M>, leftovers: ReadonlyArray<HostCommand>) => {
  const memory = leftovers.reduce((total, command) => total + command.memory, 0)
  const cells = Math.min(cleanupCells, Math.max(1, Math.round(memory / 2 ** 30)))

  return h.p
    .attrs({
      'aria-label': 'Cleanup',
      title: leftovers.map(command => `${commandName(command)}${leftoverText(command)}`).join('\n')
    })
    .class(cn(sectionRule, 'text-muted-foreground flex items-center gap-2 text-[11px]'))
    .children(
      h.span
        .class('whitespace-nowrap')
        .children(
          h.b.class('text-foreground font-medium').children(roughGigabytes(memory)),
          ' to clean up'
        ),
      h.span
        .attr('aria-hidden', 'true')
        .class('flex min-w-0 gap-[2px] overflow-hidden')
        .children(
          Array.from({ length: cells }, (_, index) =>
            h.i.key(String(index)).class('bg-muted-foreground/60 block size-[7px] shrink-0')
          )
        ),
      h.span
        .class('ml-auto whitespace-nowrap')
        .children(`${leftovers.length} ${leftovers.length === 1 ? 'leftover' : 'leftovers'}`)
    )
}

const graphHeight = 64

const memoryHeight = 28

/** Each spike's label takes a 12px row of its own above the CPU bars, never over them. */
const spikeRow = 12

/** A slot's centre across the chart, in %. */
const slotCenter = (slot: number, count: number) => ((slot + 0.5) / count) * 100

/** A chart's name in the graph's left gutter: `CPU`, `RAM`. */
const gutterLabel =
  'text-muted-foreground self-start text-[9.5px] leading-none font-medium tracking-[0.14em] uppercase'

/** The graph's range picker: `10M · 30M · 1H · 24H`, the chosen one in ink. */
const RangePicker = <M>(h: Html.H<M>, messages: HostPanelMessages<M>, range: HostRange) =>
  h.span
    .attrs({ role: 'group', 'aria-label': 'Range' })
    .class(
      'text-muted-foreground flex items-baseline text-[10.5px] leading-none font-medium tracking-[0.14em] uppercase'
    )
    .children(
      hostRanges.flatMap((item, index) => [
        index === 0
          ? null
          : h.span.key(`dot-${item}`).attr('aria-hidden', 'true').class('px-1').children('·'),
        h.button
          .key(item)
          .attrs({ type: 'button', 'aria-pressed': item === range ? 'true' : 'false' })
          .on('click', messages.pickedRange(item))
          .class(
            cn(
              'focus-visible:outline-ring cursor-pointer uppercase focus-visible:outline-1',
              item === range ? 'text-foreground' : 'hover:text-foreground'
            )
          )
          .children(rangeText[item].choice)
      ])
    )

const px = (value: number) => `${value}px`

/**
 * The range's CPU as bars of cores in use on the cores' scale (the dashed line at the cores; a bar
 * red when the load reached them), up to two spikes named in a band above, memory under it (a
 * dashed line at RAM, red where OpenCode or Vltra waited on it), the times under both. The axis is
 * always the range: with less sampled the bars sit right, `since 13:40` by the label.
 */
export const HistoryGraph = <M>(
  h: Html.H<M>,
  messages: HostPanelMessages<M>,
  options: {
    readonly history: HostHistory
    readonly cores: number
    readonly ram: number | undefined
    readonly now: number
    readonly range: HostRange
  }
) => {
  const { history, cores, ram } = options
  const end = graphEnd(history, options.now)
  const slots = historySlots(history, end)
  const scale = graphScale(history, cores)
  const start = graphStart(history, end)
  const partial = isPartial(history, end)
  const middle = axisMiddle(history, end)
  const text = rangeText[history.range]
  const memoryPeak = Math.max(0, ...slots.map(slot => slot?.memory ?? 0))
  // RAM's line with room above it; swap in use draws past it, never off the row.
  const memoryScale = Math.max((ram ?? history.memoryTotal) * 1.15, memoryPeak * 1.05, 1)

  return h.section
    .attr('aria-label', text.label)
    .class(sectionRule)
    .children(
      h.p
        .class('flex items-baseline justify-between gap-3 leading-none')
        .children(
          h.span
            .class('flex items-baseline gap-2')
            .children(
              h.span.class(sectionLabel).children(text.label),
              partial
                ? h.span
                    .class('text-muted-foreground text-[10.5px] leading-none')
                    .children(`since ${clockText(history.since)}`)
                : null
            ),
          RangePicker(h, messages, options.range)
        ),
      h.div.class('mt-1.5 grid grid-cols-[1.75rem_minmax(0,1fr)]').children(
        history.spikes.length === 0
          ? null
          : [
              h.span.key('spike-gutter'),
              h.div
                .key('spikes')
                .style({ height: px(history.spikes.length * spikeRow) })
                .class('relative')
                .children(
                  history.spikes.map((spike, index) => {
                    const center = slotCenter(slotOf(spike.at, end, history), slots.length)
                    const right = center > 50

                    // Beside its hairline, on the side with room, over the other's hairline.
                    return h.span
                      .key(String(spike.at))
                      .style(
                        right
                          ? { top: px(index * spikeRow), right: `calc(${100 - center}% + 2px)` }
                          : { top: px(index * spikeRow), left: `calc(${center}% + 2px)` }
                      )
                      .class(
                        'text-foreground bg-popover absolute z-[2] px-[3px] text-[10.5px] leading-3 whitespace-nowrap'
                      )
                      .children(spikeText(spike, history.bucket))
                  })
                )
            ],
        h.span.attr('aria-hidden', 'true').class(cn(gutterLabel, 'mt-1')).children('CPU'),
        h.div
          .attrs({ role: 'img', 'aria-label': `CPU by ${text.bar}` })
          .style({ height: px(graphHeight) })
          .class('border-border relative mt-1 flex items-end gap-px border-b')
          .children(
            slots.map((slot, index) =>
              h.i
                .key(String(index))
                .attr('data-over', String(slot?.overloaded === true))
                .style({
                  height:
                    slot === undefined ? '0' : px(Math.max(1, (slot.cores / scale) * graphHeight))
                })
                .class(
                  cn(
                    'relative z-[1] block flex-1',
                    slot?.overloaded === true ? 'bg-destructive' : 'bg-foreground'
                  )
                )
            ),
            h.span
              .key('cores')
              .attr('aria-hidden', 'true')
              .style({ bottom: px((cores / scale) * graphHeight) })
              .class(
                'border-muted-foreground absolute inset-x-0 border-t border-dashed opacity-60'
              ),
            history.spikes.map((spike, index) =>
              h.span
                .key(`line-${spike.at}`)
                .attrs({ 'aria-hidden': 'true', 'data-spike-line': '' })
                .style({
                  left: `${slotCenter(slotOf(spike.at, end, history), slots.length)}%`,
                  // Up through the band to the middle of its label's line (4px under the band).
                  top: px(-((history.spikes.length - index) * spikeRow - spikeRow / 2 + 4))
                })
                .class('bg-muted-foreground absolute bottom-0 z-0 w-px -translate-x-1/2 opacity-80')
            )
          ),
        h.span.attr('aria-hidden', 'true').class(cn(gutterLabel, 'mt-2')).children('RAM'),
        h.div
          .attrs({ role: 'img', 'aria-label': `Memory by ${text.bar}` })
          .style({ height: px(memoryHeight) })
          .class('border-border relative mt-2 flex items-end gap-px border-b')
          .children(
            slots.map((slot, index) =>
              h.i
                .key(String(index))
                .attr('data-stalled', String(slot?.stalled === true))
                .style({
                  height:
                    slot === undefined
                      ? '0'
                      : px(Math.max(1, (slot.memory / memoryScale) * memoryHeight))
                })
                .class(
                  cn('block flex-1', slot?.stalled === true ? 'bg-destructive' : 'bg-(--chart-3)')
                )
            ),
            ram === undefined
              ? null
              : h.span
                  .key('ram')
                  .attr('aria-hidden', 'true')
                  .style({ bottom: px((ram / memoryScale) * memoryHeight) })
                  .class(
                    'border-muted-foreground absolute inset-x-0 border-t border-dashed opacity-60'
                  )
          ),
        h.span,
        h.p
          .class('text-muted-foreground mt-1 flex justify-between text-[10.5px] leading-none')
          .children(
            h.span.children(clockText(start)),
            h.span.children(middle === undefined ? '' : clockText(middle)),
            h.span.children(clockText(end))
          )
      )
    )
}

/** What the panel reads of who uses the host: still reading, failed, or the answer. */
export const HostUsageRead = UiSchema.TaggedEnum({
  Reading: {},
  Unavailable: {},
  Shown: { usage: HostUsage }
})

export type HostUsageRead = typeof HostUsageRead.Type

/**
 * The panel under the host's name: pinned on top the bars; in the middle, scrolling (its column
 * heads sticky, a hairline under them once `scrolled`), who uses the machine: the busy groups
 * (`limit` at most, then `N more`), the idle ones, the services; pinned at the foot the graph and
 * the cleanup line.
 */
export const HostPanel = <M>(
  h: Html.H<M>,
  messages: HostPanelMessages<M>,
  options: {
    readonly host: HostSummary
    readonly read: HostUsageRead
    readonly now: number
    readonly range: HostRange
    readonly limit: number | undefined
    readonly scrolled: boolean
    readonly className?: string
  }
) => {
  const { host, read, limit } = options
  const usage = Predicate.isTagged(read, 'Shown') ? read.usage : undefined
  const groups = usage?.groups ?? []
  const leftovers = usage?.leftovers ?? []
  const busy = groups.filter(group => !isIdleGroup(group))
  const idle = groups.filter(isIdleGroup)
  const shown = limit === undefined ? busy : busy.slice(0, limit)
  const more = busy.length - shown.length

  return h.div.class(cn('flex min-h-0 flex-col', options.className)).children(
    UsageBars(h, host, usage),
    h.div.class('border-hairline mt-2 flex min-h-0 flex-col border-t').children(
      h.div
        .on('scroll', ({ top }) => messages.scrolled(top))
        .class('-mr-4 min-h-0 [scrollbar-width:thin] overflow-y-auto overscroll-contain pr-4')
        .children(
          usage === undefined
            ? null
            : h.div
                .attr('data-scrolled', String(options.scrolled))
                .class(
                  cn(
                    'bg-popover sticky top-0 z-10 border-b pt-2 pb-1.5',
                    options.scrolled ? 'border-hairline' : 'border-transparent'
                  )
                )
                .children(ColumnHeads(h)),
          usage === undefined
            ? h.p
                .class('text-muted-foreground pt-2')
                .children(Predicate.isTagged(read, 'Reading') ? 'Reading…' : 'Unavailable')
            : [
                CiBlock(h, usage),
                shown.length === 0
                  ? null
                  : h.ul
                      .attr('aria-label', 'Who')
                      .class('flex flex-col gap-2.5')
                      .children(shown.map(group => GroupBlock(h, messages, group))),
                more > 0
                  ? h.p.class('text-muted-foreground mt-1 text-[11px]').children(`${more} more`)
                  : null,
                idle.length === 0 ? null : IdleLine(h, messages, idle),
                ServicesBlock(h, usage.services)
              ]
        )
    ),
    h.div.class('shrink-0').children(
      usage?.history === undefined
        ? null
        : HistoryGraph(h, messages, {
            history: usage.history,
            cores: host.cores,
            ram: host.memory?.total,
            now: options.now,
            range: options.range
          }),
      leftovers.length === 0 ? null : CleanupLine(h, leftovers)
    )
  )
}
