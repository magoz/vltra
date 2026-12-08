import { Predicate, Schema } from 'effect'
import { UiSchema } from 'effect/ui'
import { Html } from 'effect/ui/html'
import { Combobox } from 'effect/ui/kit'
import { cn } from '../kit/ClassNames.ts'
import { Icon } from '../kit/Icon.ts'

/** The value of "All projects": no `?project=`. */
const allValue = 'all-projects'

const allLabel = 'All projects'

export const ProjectOptionSchema = Schema.Struct({ id: Schema.String, name: Schema.String })

export type ProjectOption = typeof ProjectOptionSchema.Type

export const ProjectFilterEvents = UiSchema.TaggedEnum({
  Picked: { project: Schema.NullOr(Schema.String) },
  RequestedOpen: {},
  RequestedClose: {}
})

const ProjectFilterMessage = UiSchema.TaggedEnum({
  PickedCombobox: { value: Schema.String },
  ClickedClear: {},
  RequestedOpenCombobox: {},
  RequestedCloseCombobox: {},
  UpdatedSearch: { text: Schema.String }
})

// The Next app's `components/ui/combobox.tsx` classes (Base UI's searchable select).
const triggerClass =
  'border-input bg-background text-foreground hover:bg-accent data-popup-open:bg-accent focus-visible:ring-ring/50 data-placeholder:text-muted-foreground flex h-10 min-w-0 items-center justify-between gap-2 border pr-1.5 pl-2.5 font-mono text-sm whitespace-nowrap outline-none select-none focus-visible:ring-[3px] md:h-7 md:pl-2 md:text-xs'

/** The phone's Agents header: a 40px box only as wide as its name. */
const compactTriggerClass =
  'h-10 max-w-[60vw] rounded-md pr-2.5 pl-3 text-[13px] md:h-10 md:pl-3 md:text-[13px]'

const popupClass =
  'bg-popover text-popover-foreground data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0 flex max-h-[min(24rem,var(--available-height))] w-[max(var(--anchor-width),16rem)] max-w-(--available-width) origin-(--transform-origin) flex-col border font-mono text-sm duration-100 outline-none md:text-xs'

const itemClass =
  'data-highlighted:bg-accent data-highlighted:text-accent-foreground relative flex cursor-pointer items-center gap-2 py-2 pr-8 pl-3 outline-none select-none data-disabled:pointer-events-none data-disabled:opacity-50 md:py-1.5'

/**
 * The Agents tab's project filter (`?project=`, the Next app's `ProjectFilter` variant `bare`): a
 * searchable select with a funnel inside, taking the width, so it reads as a filter. `open` is the
 * caller's (the `/` key opens it); a pick asks the caller for the URL (`Picked`, `null` for every
 * project). The search text is its own.
 */
export const ProjectFilter = Html.component({
  name: 'ProjectFilter',
  props: Schema.Struct({
    value: Schema.NullOr(Schema.String),
    options: Schema.Array(ProjectOptionSchema),
    open: Schema.Boolean,
    /** The phone's look (the Next app's variant `compact`): only as wide as its name. */
    compact: Schema.optional(Schema.Boolean),
    /**
     * Stats' look (the Next app's variant `labelled`): `Project` before a trigger without the
     * funnel and, while filtered, a chip whose × clears the filter.
     */
    labelled: Schema.optional(Schema.Boolean)
  }),
  model: Schema.Struct({ search: Schema.String }),
  message: ProjectFilterMessage,
  events: ProjectFilterEvents
}).make({
  init: () => ({ search: '' }),
  update: {
    PickedCombobox: ($, { value }) =>
      $.set({ search: '' })
        .emit(ProjectFilterEvents.Picked({ project: value === allValue ? null : value }))
        .emit(ProjectFilterEvents.RequestedClose()),
    ClickedClear: $ => $.emit(ProjectFilterEvents.Picked({ project: null })),
    RequestedOpenCombobox: $ => $.emit(ProjectFilterEvents.RequestedOpen()),
    RequestedCloseCombobox: $ => $.set({ search: '' }).emit(ProjectFilterEvents.RequestedClose()),
    UpdatedSearch: ($, { text }) => $.evolve({ search: text })
  },
  view: (h, model) => {
    const { value, options, open } = h.props
    const compact = h.props.compact === true
    const labelled = h.props.labelled === true

    const items = [
      { value: allValue, label: allLabel },
      ...options.map(option => ({ value: option.id, label: option.name }))
    ]

    const current = options.find(option => option.id === value)

    return Combobox(h, {
      props: {
        open,
        value: current === undefined ? allValue : current.id,
        inputValue: model.search,
        items,
        inputInPopup: true,
        autoHighlight: true,
        side: 'bottom',
        align: 'start',
        sideOffset: 4
      },
      onEmit: {
        RequestedOpen: () => ProjectFilterMessage.RequestedOpenCombobox(),
        RequestedClose: () => ProjectFilterMessage.RequestedCloseCombobox(),
        Picked: ({ value: picked }) =>
          Predicate.isString(picked)
            ? ProjectFilterMessage.PickedCombobox({ value: picked })
            : undefined,
        RequestedInputValue: ({ inputValue }) =>
          ProjectFilterMessage.UpdatedSearch({ text: inputValue }),
        Highlighted: () => undefined,
        Settled: () => undefined
      },
      view: combobox =>
        h.div
          .class(
            cn(
              'flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2',
              !compact && !labelled && 'flex-1'
            )
          )
          .children(
            labelled
              ? h.div.class('flex items-center gap-2').children(
                  h.span
                    .attr('aria-hidden', 'true')
                    .class('text-muted-foreground text-xs')
                    .children('Project'),
                  combobox
                    .trigger(h.button)
                    .attr('aria-label', 'Project')
                    .class(cn(triggerClass, 'max-w-56'))
                    .children(
                      combobox
                        .value(h.span)
                        .class('min-w-0 truncate')
                        .children(current?.name ?? allLabel),
                      combobox
                        .icon(h.span)
                        .class('text-muted-foreground flex shrink-0')
                        .children(Icon(h, 'chevronsUpDown', 'size-3.5'))
                    )
                )
              : combobox
                  .trigger(h.button)
                  .attr('aria-label', 'Project filter')
                  .class(cn(triggerClass, compact ? compactTriggerClass : 'w-full'))
                  .children(
                    h.span.class('min-w-0 truncate').children(
                      h.span.class('flex min-w-0 items-center gap-1.5').children(
                        Icon(
                          h,
                          'funnel',
                          cn('text-muted-foreground shrink-0', compact ? 'size-[15px]' : 'size-3')
                        ),
                        combobox
                          .value(h.span)
                          .class('min-w-0 truncate')
                          .children(current?.name ?? allLabel)
                      )
                    ),
                    combobox
                      .icon(h.span)
                      .class('text-muted-foreground flex shrink-0')
                      .children(Icon(h, 'chevronsUpDown', 'size-3.5'))
                  ),
            combobox
              .positioner(h.div)
              .class('isolate z-50 m-0 overflow-visible border-0 bg-transparent p-0')
              .children(
                combobox
                  .popup(h.div)
                  .attr('aria-label', 'Projects')
                  .class(popupClass)
                  .children(
                    h.div.class('flex shrink-0 items-center gap-2 border-b px-2.5').children(
                      Icon(h, 'search', 'text-muted-foreground size-3.5 shrink-0'),
                      combobox
                        .input(h.input)
                        .attrs({
                          placeholder: 'Search projects',
                          'aria-label': 'Search projects'
                        })
                        .class(
                          'placeholder:text-muted-foreground h-10 w-full min-w-0 bg-transparent text-base outline-none md:h-8 md:text-xs'
                        )
                    ),
                    combobox
                      .empty(h.div)
                      .class('text-muted-foreground px-3 text-center empty:hidden not-empty:py-4')
                      .children('No matching projects.'),
                    combobox
                      .list(h.div)
                      .class(
                        'min-h-0 scroll-py-1 overflow-y-auto overscroll-contain py-1 empty:p-0'
                      )
                      .children(
                        combobox.items.map(item =>
                          combobox
                            .item({ element: h.div, value: item.value })
                            .class(itemClass)
                            .children(
                              h.span.class('min-w-0 truncate').children(item.label),
                              combobox
                                .itemIndicator({ element: h.span, value: item.value })
                                ?.class('absolute right-2.5 flex')
                                .children(Icon(h, 'check', 'size-3.5'))
                            )
                        )
                      )
                  )
              ),
            labelled &&
              current !== undefined &&
              h.span
                .class(
                  'border-foreground flex items-center gap-1 border py-0.5 pr-0.5 pl-2 text-xs'
                )
                .children(
                  current.name,
                  h.button
                    .attrs({ type: 'button', 'aria-label': `Clear the ${current.name} filter` })
                    .class(
                      'hover:bg-accent focus-visible:ring-ring/50 flex size-5 items-center justify-center outline-none focus-visible:ring-[3px]'
                    )
                    .on('click', ProjectFilterMessage.ClickedClear())
                    .children('×')
                )
          )
    })
  }
})
