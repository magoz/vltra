// The Stats tab's cards, in the loaded page's order, with what each holds: the skeleton draws the
// same frames (titles, order, sizes) before the numbers arrive, and a card past the first row
// shows its skeleton body until it is drawn. Pure, so both clients and their tests share it.

/** What a card holds, for its placeholder's height (bars, a table, the heatmaps, the scatter). */
export type CardBody =
  | { readonly kind: 'bars'; readonly legendLines: 0 | 1 | 2 }
  | { readonly kind: 'calendar' }
  | { readonly kind: 'heatmap' }
  | { readonly kind: 'scatter' }
  | { readonly kind: 'table'; readonly rows: number }

export type CardSpec = {
  readonly title: string
  readonly detail?: string
  readonly body: CardBody
  /** Two of three columns in the widest grid (the tools table). */
  readonly wide?: boolean
}

export const barsBody = (legendLines: 0 | 1 | 2): CardBody => ({ kind: 'bars', legendLines })

const table = (rows: number): CardBody => ({ kind: 'table', rows })

/** The loaded page's cards, in its order (the page's tests hold them to it). */
export const skeletonCards: ReadonlyArray<CardSpec> = [
  {
    title: 'Done',
    detail: "sessions marked done by project, by their last run's end",
    body: barsBody(1)
  },
  { title: 'PRs merged', detail: 'yours, by repo, every project', body: barsBody(1) },
  { title: 'Prompts', detail: 'your messages, by project', body: barsBody(1) },
  {
    title: 'Last year',
    detail: 'sessions done per day, whatever the range',
    body: { kind: 'calendar' }
  },
  { title: 'Time of day', detail: 'by weekday and hour', body: { kind: 'heatmap' } },
  { title: 'By hour of day', detail: 'whole range', body: barsBody(0) },
  { title: 'Time to merge', detail: 'your PRs, opened → merged', body: barsBody(0) },
  { title: 'Steps', detail: 'model calls', body: barsBody(0) },
  { title: 'Steps per prompt', detail: 'how much the agents do per message', body: barsBody(0) },
  { title: 'Tokens by model', detail: 'excl. cache reads', body: barsBody(2) },
  { title: 'Model share', detail: "% of each bar's tokens", body: barsBody(2) },
  { title: 'Tool calls', body: barsBody(1) },
  { title: 'Tool failure rate', detail: '% of tool calls that failed', body: barsBody(0) },
  { title: 'Cache hits', detail: 'cache reads, % of all input', body: barsBody(0) },
  {
    title: 'Run outcomes over time',
    detail: 'latest run of each session, by its end',
    body: barsBody(1)
  },
  {
    title: 'Session length',
    detail: 'sessions started, creation to latest run end',
    body: barsBody(0)
  },
  {
    title: 'Subagents per session',
    detail: 'sessions started, by subagents run',
    body: barsBody(0)
  },
  {
    title: 'Tokens × length',
    detail: 'a dot per session started (log scales)',
    body: { kind: 'scatter' }
  },
  { title: 'Models', detail: 'whole range', body: table(10) },
  { title: 'Tools', detail: 'whole range', body: table(10), wide: true },
  {
    title: 'Run outcomes',
    detail: 'latest run of sessions that ended in range',
    body: table(3)
  }
]

/** The skeleton's body for the card `title` (a plain bar box for one it does not list). */
export const cardBodyOf = (title: string): CardBody =>
  skeletonCards.find(card => card.title === title)?.body ?? barsBody(0)

/** The cards drawn at once (the first row of the widest grid); the rest near the screen. */
export const firstRowCards: ReadonlyArray<string> = ['Done', 'PRs merged', 'Prompts']
