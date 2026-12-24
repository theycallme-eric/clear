/**
 * History — `/history` (HIST-01). The chronology.
 *
 * IA.md §4: atmosphere `full`, guard protected, and all four states — with the
 * empty one splitting two ways, which is the part this screen is careful about.
 * *No workouts yet* and *no results for these filters* are different facts and
 * they get different copy: the first is a user who has not trained, the second
 * is a user whose history is fine and whose filter is narrow. Telling the
 * second they have no workouts would be the screen lying about their data.
 *
 * **Where the filtering happens, and why here.** The page is read from the
 * database; the filter is applied to what was read. Status is not a column —
 * it is derived from three timestamps (SES-01a) — and a rest day is not a row
 * at all, so neither is a predicate PostgREST could be asked for. Filtering the
 * loaded window keeps one ordering, one page boundary and one derivation, and
 * "load more" widens the window rather than the filter.
 *
 * **One card holds the collection.** The filter, the rows and the loading,
 * empty and error states are all content of a single `Card` headed inside it;
 * rows are the list's own, separated by its inset rule, never cards of their
 * own. The screen's one action stays in the pinned footer.
 *
 * Each session row retains `/history/:id` as its durable fallback. A completed
 * record whose stored prescription validates opens directly in Review; every
 * other record follows the fallback into Session Detail. Home's recents use
 * the same resolver, so the two entry points cannot drift.
 */
import { useMemo, useState } from 'react'
import { useNavigate, useLocation } from 'react-router-dom'

import { ArrowLeft, Button, IconButton } from '../design-system/index'
import {
  historyFilterOf,
  HISTORY_FILTERS,
  type HistoryFilter,
} from '../state/history'
import { GENERATE_PATH } from '../state/generation-form'
import { useHistoryQuery } from '../state/history-queries'
import { HISTORY_PAGE_SIZE } from '../data/history'
import { useAuth } from '../state/auth-context'
import type { HyroxActivity } from '../state/schemas'
import { SegmentedChoice } from '../ui/SegmentedChoice'
import { HistoryEditor, MergedHistory } from './hyrox/MergedHistory'
import { mergedHistory, type Source } from './hyrox/merged-history'
import {
  viewError,
  viewEmpty,
  viewLoading,
  viewReady,
} from '../state/view-state'
import { Card } from '../ui/card'
import { TrainingProgressReport } from '../ui/training-progress-report'
import { ActionRow, ListMessage, PhoneFooter } from '../ui/composition'
import { Select } from '../ui/select'
import { ViewStateSwitch } from '../ui/view-state'
import { WeekStrip } from '../ui/week-strip'
import { useTrainingWeek } from './useTrainingWeek'
import { Screen } from './Screen'
import { useOpenHistorySession } from './useOpenHistorySession'

const SCREEN_TITLE = 'History'

export const HISTORY_LIST_LABEL = 'Workout history'
export const HISTORY_FILTER_LABEL = 'Show'
export const HISTORY_LOADING_LABEL = 'Reading history'
export const HISTORY_ERROR_TITLE = 'History didn’t load'

/** What the two empties say. Factual, never apologetic (ATOMIC.md §5). */
export const HISTORY_EMPTY_TITLE = 'No workouts yet'
export const HISTORY_NO_MATCH_TITLE = 'Nothing matches this filter'
export const HISTORY_NO_MATCH_ACTION = 'Show all entries'
/** U08: an empty history's next action is the first workout. */
export const HISTORY_EMPTY_ACTION = 'Generate workout'

/** IA.md §4's out-edge: History is entered from Home and returns there. */
export const HISTORY_BACK_LABEL = 'Home'
export const HISTORY_LOAD_MORE_LABEL = 'Load older workouts'

function HistoryWeek({ state, refetch, training }: ReturnType<typeof useTrainingWeek>) {
  const days = state.status === 'ready' ? state.data.streak.days : null
  return (
    <Card heading="This week" meta={days === null ? null : days ? days + '-day streak' : 'No streak yet.'}>
      <ViewStateSwitch
        state={state}
        loadingLabel="Reading your training week"
        errorTitle="This week didn’t load"
        empty={<p>No streak yet.</p>}
        onRetry={training.status === 'error' ? undefined : refetch}
      >
        {({ week }) => <WeekStrip days={week} label="This week" />}
      </ViewStateSwitch>
    </Card>
  )
}

export function History() {
  const { user } = useAuth()
  return <AccountHistory key={user?.id} owner={user?.id ?? ''} />
}

function AccountHistory({ owner }: { owner: string }) {
  const navigate = useNavigate()
  const progress = useLocation().state?.progress
  const back = typeof progress === 'string'
  const week = useTrainingWeek()
  const [source, setSource] = useState<Source>('all')
  const [editing, edit] = useState<HyroxActivity>()
  const [extra, setExtra] = useState(0)
  const query = useHistoryQuery()
  const session = useOpenHistorySession()
  const [filter, setFilter] = useState<HistoryFilter>('all')

  const training = week.training
  const { entries, hasMore, populated } = useMemo(() => mergedHistory(
    query.state.status === 'ready' ? query.state.data.sessions : [],
    training.status === 'ready' ? training.data.activities : [], week.today,
    source, filter, HISTORY_PAGE_SIZE * (query.pages + extra),
  ), [query.state, training, week.today, source, filter, query.pages, extra])
  const state = query.state.status === 'error' ? viewError(query.state.error)
    : training.status === 'error' ? viewError(training.error)
    : query.state.status !== 'ready' || training.status !== 'ready' ? viewLoading()
    : entries.length ? viewReady(entries) : viewEmpty()
  const filtered = state.status === 'empty' && populated
  function retry() {
    if (query.state.status === 'error') query.refetch()
    if (training.status === 'error') week.refetch()
  }
  function more() {
    if (query.canLoadMore) query.loadMore()
    else setExtra(count => count + 1)
  }

  const moreClear = source !== 'hyrox' && query.canLoadMore
  const footerAction =
    state.status === 'error' ? (
      <Button variant="primary" onClick={retry}>Retry</Button>
    ) : filtered && !moreClear ? (
      <Button variant="primary" onClick={() => { setFilter('all'); setSource('all') }}>
        {HISTORY_NO_MATCH_ACTION}
      </Button>
    ) : (state.status === 'ready' || state.status === 'empty') && (hasMore || moreClear) ? (
      <Button variant="primary" onClick={more}>
        {HISTORY_LOAD_MORE_LABEL}
      </Button>
    ) : state.status === 'empty' ? (
      <Button variant="primary" onClick={() => void navigate(GENERATE_PATH)}>
        {HISTORY_EMPTY_ACTION}
      </Button>
    ) : null

  return (
    <>
      <Screen
        title={SCREEN_TITLE}
        header={{
          actions: (
            <IconButton
              label={back ? 'Back to HYROX' : HISTORY_BACK_LABEL}
              icon={<ArrowLeft size={20} />}
              onClick={() => void navigate(back ? '/hyrox?' + progress : '/')}
            />
          ),
        }}
        pinnedFoot={
          footerAction === null ? null : (
            <PhoneFooter><ActionRow>{footerAction}</ActionRow></PhoneFooter>
          )
        }
      >
        {/* One card for the whole collection, as Home's recents are: the
            filter, the rows and each of the other three states are its
            content, so no state brings a second frame and no row is a card. */}
        <HistoryWeek {...week} />
        <TrainingProgressReport />
        <Card heading={HISTORY_LIST_LABEL}>
          {/* The control belongs to a history that exists. With none, there is
              nothing to narrow, and an inert dropdown above "No workouts yet"
              would be the screen offering an action that cannot do anything. */}
          {populated && (state.status === 'ready' || filtered) && <div className="hy-stack-tight">
            <SegmentedChoice label="Workout source" value={source} onChange={setSource}
              options={[{ value: 'all', label: 'All' }, { value: 'clear', label: 'CLEAR' }, { value: 'hyrox', label: 'HYROX' }]} />
            <Select
              label={HISTORY_FILTER_LABEL}
              value={filter}
              options={[...HISTORY_FILTERS]}
              onChange={(value) => setFilter(historyFilterOf(value))}
            />
          </div>}

          <ViewStateSwitch
            state={state}
            loadingLabel={HISTORY_LOADING_LABEL}
            errorTitle={HISTORY_ERROR_TITLE}
            empty={
              // One statement each; the pinned action is the way on.
              <ListMessage title={filtered ? HISTORY_NO_MATCH_TITLE : HISTORY_EMPTY_TITLE} />
            }
          >
            {(data) => (
              <MergedHistory
                entries={data}
                label={HISTORY_LIST_LABEL}
                edit={edit}
                onOpen={(entry) => void session.open(entry)}
                openingId={session.openingId}
              />
            )}
          </ViewStateSwitch>
        </Card>
        {editing && <HistoryEditor key={editing.id} owner={owner} today={week.today}
          row={editing} close={() => edit(undefined)} />}
      </Screen>
    </>
  )
}
