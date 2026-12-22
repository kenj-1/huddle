import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import {
  AlertIcon,
  BrandMarkIcon,
  CalendarIcon,
  CategoryIcon,
  CheckIcon,
  ClockIcon,
  CloudIcon,
} from '../components/Icons'
import MoveSheet from '../components/MoveSheet'
import ShareVisibilitySheet, { ShareVisibilityPill } from '../components/ShareVisibilitySheet'
import TaskDetailSheet from '../components/TaskDetailSheet'
import { hasActiveOverlay } from '../hooks/useBackToClose'
import {
  clockMinutesBetween,
  formatClockTime,
  formatDue,
  formatLongDate,
  formatMinutes,
  formatTime,
  formatTimeRange,
  isSameDay,
} from '../utils/dates'
import { ROUGHNESS_LEVELS } from '../utils/profileModel'
import {
  buildTodayPlan,
  categoryMeta,
  DAILY_CAPACITY_MINUTES,
  DEFAULT_ESTIMATE_MINUTES,
  getSubtaskProgress,
  getTodayCommitments,
  implementationIntention,
  isCarriedOver,
  STARTER_MINUTES,
  starterStepFor,
  subtasksForTask,
} from '../utils/taskModel'

const DESKTOP_SPLIT_QUERY = '(min-width: 1024px)'

function subscribeDesktopSplit(callback) {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return () => {}
  const mql = window.matchMedia(DESKTOP_SPLIT_QUERY)
  mql.addEventListener('change', callback)
  return () => mql.removeEventListener('change', callback)
}

function getDesktopSplitSnapshot() {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
  return window.matchMedia(DESKTOP_SPLIT_QUERY).matches
}

function useDesktopSplit() {
  return useSyncExternalStore(subscribeDesktopSplit, getDesktopSplitSnapshot, () => false)
}

/**
 * Zero-ceremony Today view.
 * - Surfaces today's active `recurring_commitments` cleanly alongside flexible tasks.
 * - Highlights ONE Suggested Next Action anchored to an Implementation Intention + 15m starter.
 * - Displays subtle multi-cue visibility badges (`Private`, `Busy · <Space>`, `Shared · <Space>`);
 *   tapping opens `ShareVisibilitySheet` and updates the single `tasks` row optimistically with 5s Undo.
 * - Mandatory 5 UI states: Empty · Loading (skeleton) · Offline · Error · Success/Undo.
 * - Anti-shame: no red, no "OVERDUE", no broken-streak counters.
 */
export default function TodayScreen({
  status,
  errorMessage,
  tasks,
  subtasks = [],
  commitments = [],
  spaces = [],
  profile = null,
  maxDailyMinutes = DAILY_CAPACITY_MINUTES,
  isOnline,
  showAuthBanner = false,
  onOpenAuth,
  onDismissAuthBanner,
  onOpenSchedule,
  onOpenAutoSchedule,
  onOpenSpacesSettings,
  onRetry,
  onAdd,
  actions,
  subtaskActions,
}) {
  const [now, setNow] = useState(() => new Date())
  const [moveTargetId, setMoveTargetId] = useState(null)
  const [detailTaskId, setDetailTaskId] = useState(null)
  const [shareTargetId, setShareTargetId] = useState(null)
  const isDesktopSplit = useDesktopSplit()

  // Refresh "today" when the app returns to the foreground (event-driven, no polling).
  useEffect(() => {
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') setNow(new Date())
    }
    document.addEventListener('visibilitychange', handleVisibility)
    return () => document.removeEventListener('visibilitychange', handleVisibility)
  }, [])

  const plan = useMemo(() => buildTodayPlan(tasks, now), [tasks, now])
  const todayCommitments = useMemo(() => getTodayCommitments(commitments, now), [commitments, now])
  const commitmentMinutes = useMemo(
    () =>
      todayCommitments.reduce(
        (sum, item) => sum + clockMinutesBetween(item.startTime, item.endTime),
        0,
      ),
    [todayCommitments],
  )

  const moveTarget = moveTargetId ? tasks.find((task) => task.id === moveTargetId) : null
  const detailTask = detailTaskId ? tasks.find((task) => task.id === detailTaskId) : null
  const shareTarget = shareTargetId ? tasks.find((task) => task.id === shareTargetId) : null
  const detailSubtasks = useMemo(
    () => (detailTask ? subtasksForTask(subtasks, detailTask.id) : []),
    [detailTask, subtasks],
  )

  // Allow Escape to clear the inline desktop right-pane task detail when no modal sheet is open.
  useEffect(() => {
    if (!isDesktopSplit || !detailTaskId || moveTargetId || shareTargetId) return undefined
    const handleKeyDown = (event) => {
      if (event.key !== 'Escape' || hasActiveOverlay()) return
      const target = event.target
      if (
        target instanceof HTMLElement &&
        (target.isContentEditable || target.closest('input, textarea, select, [contenteditable="true"]'))
      ) {
        return
      }
      event.preventDefault()
      setDetailTaskId(null)
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [isDesktopSplit, detailTaskId, moveTargetId, shareTargetId])

  if (status === 'loading') return <TodaySkeleton now={now} />

  const hasActive = Boolean(plan.suggested)
  const showEmpty = !hasActive && !(status === 'error' && tasks.length === 0)
  const cap = Math.max(60, Number(maxDailyMinutes) || DAILY_CAPACITY_MINUTES)
  const overMinutes = Math.max(0, plan.plannedMinutes - cap)

  return (
    <div className="screen">
      <ScreenHeader now={now} overMinutes={hasActive ? overMinutes : 0} />

      {!isOnline && (
        <div className="notice notice-offline" role="status">
          <span className="notice-icon" aria-hidden="true">
            <CloudIcon />
          </span>
          <div>
            <p className="notice-title">You’re offline</p>
            <p>Showing your saved plan. New changes are kept on this device.</p>
          </div>
        </div>
      )}

      {status === 'error' && (
        <div className="notice notice-error" role="alert">
          <span className="notice-icon" aria-hidden="true">
            ⟳
          </span>
          <div>
            <p className="notice-title">We couldn’t refresh your plan</p>
            <p>
              {errorMessage ||
                'Check your connection and try again. Everything saved on this device is safe.'}
            </p>
            <button type="button" className="btn btn-secondary btn-sm" onClick={onRetry}>
              Try again
            </button>
          </div>
        </div>
      )}

      {showAuthBanner && isOnline && (
        <div className="card" role="region" aria-label="Cloud backup">
          <p className="switch-title">Local preview active</p>
          <p className="switch-desc">
            Everything works offline right now. Sign in anytime to sync across devices.
          </p>
          <div className="notice-actions">
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => onOpenAuth?.('signin')}
            >
              Sign in
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={onDismissAuthBanner}
            >
              Continue offline
            </button>
          </div>
        </div>
      )}

      {/* Today's Recurring Commitments (WBS 1.3.2 — shown inline below 1024px; shown in right pane on >=1024px) */}
      {!isDesktopSplit && todayCommitments.length > 0 && (
        <TodayScheduleSection
          todayCommitments={todayCommitments}
          onOpenSchedule={onOpenSchedule}
        />
      )}

      <div className={isDesktopSplit ? 'today-desktop-grid' : 'today-single-col'}>
        <div className="today-primary-pane">
          {hasActive && (
            <>
              <CapacityBar
                plannedMinutes={plan.plannedMinutes}
                commitmentMinutes={commitmentMinutes}
                maxDailyMinutes={maxDailyMinutes}
                onOpenAutoSchedule={onOpenAutoSchedule ? () => onOpenAutoSchedule(1) : null}
              />
              <SuggestedCard
                task={plan.suggested}
                subtasks={subtasksForTask(subtasks, plan.suggested.id)}
                spaces={spaces}
                todayCommitments={todayCommitments}
                now={now}
                isSelected={isDesktopSplit && detailTask?.id === plan.suggested.id}
                actions={actions}
                onMoveRequest={setMoveTargetId}
                onOpenDetails={setDetailTaskId}
                onShareRequest={setShareTargetId}
              />

              {plan.todayList.length > 0 && (
                <section className="section" aria-labelledby="today-also">
                  <h2 id="today-also" className="section-title">
                    Also today
                  </h2>
                  <ul className="task-list">
                    {plan.todayList.map((task) => (
                      <TaskRow
                        key={task.id}
                        task={task}
                        subtasks={subtasksForTask(subtasks, task.id)}
                        spaces={spaces}
                        now={now}
                        isSelected={isDesktopSplit && detailTask?.id === task.id}
                        actions={actions}
                        onMoveRequest={setMoveTargetId}
                        onOpenDetails={setDetailTaskId}
                        onShareRequest={setShareTargetId}
                      />
                    ))}
                  </ul>
                </section>
              )}

              {plan.anytimeList.length > 0 && (
                <section className="section" aria-labelledby="today-anytime">
                  <h2 id="today-anytime" className="section-title">
                    Anytime
                  </h2>
                  <ul className="task-list">
                    {plan.anytimeList.map((task) => (
                      <TaskRow
                        key={task.id}
                        task={task}
                        subtasks={subtasksForTask(subtasks, task.id)}
                        spaces={spaces}
                        now={now}
                        isSelected={isDesktopSplit && detailTask?.id === task.id}
                        actions={actions}
                        onMoveRequest={setMoveTargetId}
                        onOpenDetails={setDetailTaskId}
                        onShareRequest={setShareTargetId}
                      />
                    ))}
                  </ul>
                </section>
              )}

              {plan.doneToday > 0 && (
                <p className="done-summary">
                  <CheckIcon /> {plan.doneToday} done today
                </p>
              )}
            </>
          )}

          {showEmpty && (
            <EmptyState
              doneToday={plan.doneToday}
              upcomingCount={plan.upcomingCount}
              onAdd={onAdd}
              onOpenAutoSchedule={
                plan.upcomingCount > 0 && onOpenAutoSchedule ? () => onOpenAutoSchedule(3) : null
              }
            />
          )}
        </div>

        {isDesktopSplit && (
          <aside className="today-detail-pane" aria-label="Task details and daily overview">
            {detailTask && subtaskActions ? (
              <TaskDetailSheet
                key={detailTask.id}
                inline
                task={detailTask}
                subtasks={detailSubtasks}
                spaces={spaces}
                existingTasks={tasks}
                existingClasses={commitments}
                onClose={() => setDetailTaskId(null)}
                onSaveTask={actions.edit}
                onUpdateShare={actions.updateShare}
                onDropTask={actions.drop}
                onAddSubtask={subtaskActions.add}
                onToggleSubtask={subtaskActions.toggle}
                onDeleteSubtask={subtaskActions.remove}
                onOpenSpacesSettings={onOpenSpacesSettings}
              />
            ) : (
              <TodayDesktopOverview
                todayCommitments={todayCommitments}
                profile={profile}
                suggestedTask={plan.suggested}
                onSelectTask={setDetailTaskId}
                onOpenSchedule={onOpenSchedule}
              />
            )}
          </aside>
        )}
      </div>

      {moveTarget && (
        <MoveSheet
          task={moveTarget}
          onClose={() => setMoveTargetId(null)}
          onMove={(choice) => actions.move(moveTarget.id, choice)}
        />
      )}

      {shareTarget && (
        <ShareVisibilitySheet
          taskTitle={shareTarget.title}
          visibility={shareTarget.visibility}
          sharedSpaceId={shareTarget.sharedSpaceId}
          spaces={spaces}
          onClose={() => setShareTargetId(null)}
          onSelect={(choice) => actions.updateShare(shareTarget.id, choice)}
          onOpenSpacesSettings={onOpenSpacesSettings}
        />
      )}

      {!isDesktopSplit && detailTask && subtaskActions && (
        <TaskDetailSheet
          task={detailTask}
          subtasks={detailSubtasks}
          spaces={spaces}
          existingTasks={tasks}
          existingClasses={commitments}
          onClose={() => setDetailTaskId(null)}
          onSaveTask={actions.edit}
          onUpdateShare={actions.updateShare}
          onDropTask={actions.drop}
          onAddSubtask={subtaskActions.add}
          onToggleSubtask={subtaskActions.toggle}
          onDeleteSubtask={subtaskActions.remove}
          onOpenSpacesSettings={onOpenSpacesSettings}
        />
      )}
    </div>
  )
}

function TodayScheduleSection({ todayCommitments, onOpenSchedule }) {
  return (
    <section className="section" aria-labelledby="today-fixed-schedule">
      <div className="section-head">
        <h2 id="today-fixed-schedule" className="section-title">
          Today’s schedule ({todayCommitments.length})
        </h2>
        {onOpenSchedule && (
          <button type="button" className="btn btn-quiet btn-sm" onClick={onOpenSchedule}>
            Weekly view
          </button>
        )}
      </div>
      <div className="today-schedule-strip">
        {todayCommitments.map((item) => {
          const cat = categoryMeta(item.category)
          return (
            <div key={item.id} className="today-schedule-row">
              <div>
                <p className="schedule-time">
                  {formatTimeRange(item.startTime, item.endTime)}
                </p>
                <p className="schedule-title">{item.title}</p>
                {(item.courseCode || item.location) && (
                  <p className="today-schedule-meta">
                    {[
                      item.courseCode && `# ${item.courseCode}`,
                      item.location,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                )}
              </div>
              <span className="badge">
                <CategoryIcon id={item.category} /> {cat.label}
              </span>
            </div>
          )
        })}
      </div>
    </section>
  )
}

function TodayDesktopOverview({
  todayCommitments,
  profile,
  suggestedTask,
  onSelectTask,
  onOpenSchedule,
}) {
  const roughness =
    ROUGHNESS_LEVELS.find((item) => item.level === Number(profile?.roughnessLevel ?? 1)) ??
    ROUGHNESS_LEVELS[1]

  return (
    <div className="today-overview-stack">
      <section className="card today-overview-card" aria-labelledby="desktop-detail-placeholder">
        <p className="eyebrow">Task breakdown & details</p>
        <h2 id="desktop-detail-placeholder" className="section-title">
          Select a task to break it into steps
        </h2>
        <p className="qa-hint" style={{ marginTop: 0 }}>
          Click any task title or “Break into steps” on the left to edit subtasks, notes, or Hub sharing side by side.
        </p>
        {suggestedTask && onSelectTask && (
          <div>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => onSelectTask(suggestedTask.id)}
            >
              Open Suggested Next
            </button>
          </div>
        )}
      </section>

      <section className="card today-overview-card" aria-labelledby="desktop-today-classes">
        <div className="section-head">
          <h2 id="desktop-today-classes" className="section-title">
            Today’s classes & commitments ({todayCommitments.length})
          </h2>
          {onOpenSchedule && (
            <button type="button" className="btn btn-quiet btn-sm" onClick={onOpenSchedule}>
              Weekly view
            </button>
          )}
        </div>
        {todayCommitments.length === 0 ? (
          <p className="qa-hint" style={{ marginTop: 0 }}>
            No fixed classes or recurring shifts today — open focus blocks all day.
          </p>
        ) : (
          <div className="today-schedule-strip">
            {todayCommitments.map((item) => {
              const cat = categoryMeta(item.category)
              return (
                <div key={item.id} className="today-schedule-row">
                  <div>
                    <p className="schedule-time">
                      {formatTimeRange(item.startTime, item.endTime)}
                    </p>
                    <p className="schedule-title">{item.title}</p>
                    {(item.courseCode || item.location) && (
                      <p className="today-schedule-meta">
                        {[
                          item.courseCode && `# ${item.courseCode}`,
                          item.location,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </p>
                    )}
                  </div>
                  <span className="badge">
                    <CategoryIcon id={item.category} /> {cat.label}
                  </span>
                </div>
              )
            })}
          </div>
        )}
      </section>

      {profile && (
        <section className="card today-overview-card" aria-labelledby="desktop-reminder-style">
          <h2 id="desktop-reminder-style" className="section-title">
            Focus & reminder style
          </h2>
          <div className="badge-row">
            <span className="badge badge-confirmed">
              <CheckIcon /> {roughness.label}
            </span>
            <span className="badge">
              <ClockIcon /> {profile.preferredSessionMinutes || 25}m focus blocks
            </span>
            {profile.quietHoursEnabled && (
              <span className="badge">
                Quiet {formatClockTime(profile.quietHoursStart)}–{formatClockTime(profile.quietHoursEnd)}
              </span>
            )}
          </div>
          <p className="qa-hint" style={{ marginTop: 0 }}>
            {roughness.description}
          </p>
        </section>
      )}
    </div>
  )
}

function ScreenHeader({ now, overMinutes = 0 }) {
  return (
    <header className="screen-header">
      <div>
        <p className="screen-date">{formatLongDate(now)}</p>
        <h1 className="screen-title">Today</h1>
      </div>
      {overMinutes > 0 && (
        <span className="auto-overload-pill" role="status">
          <AlertIcon /> Heavy pace · +{formatMinutes(overMinutes)}
        </span>
      )}
    </header>
  )
}

function TodaySkeleton({ now }) {
  return (
    <div className="screen" aria-busy="true">
      <ScreenHeader now={now} />
      <p className="visually-hidden" role="status">
        Loading your day…
      </p>
      <div className="skeleton skeleton-bar" aria-hidden="true" />
      <div className="skeleton skeleton-card" aria-hidden="true" />
      <div className="skeleton skeleton-row" aria-hidden="true" />
      <div className="skeleton skeleton-row" aria-hidden="true" />
    </div>
  )
}

function CapacityBar({
  plannedMinutes,
  commitmentMinutes,
  maxDailyMinutes,
  onOpenAutoSchedule,
}) {
  const cap = Math.max(60, Number(maxDailyMinutes) || DAILY_CAPACITY_MINUTES)
  const ratio = Math.min(plannedMinutes / cap, 1)
  const isFull = plannedMinutes > cap
  const valueText = `${formatMinutes(plannedMinutes)} planned of about ${formatMinutes(cap)}`
  return (
    <section className="card capacity" aria-label="Today’s capacity">
      <div className="capacity-row">
        <span>
          Planned focus
          {commitmentMinutes > 0 ? ` (+${formatMinutes(commitmentMinutes)} in class)` : ''}
        </span>
        <span>
          {formatMinutes(plannedMinutes)} of ~{formatMinutes(cap)}
        </span>
      </div>
      <div
        className={`capacity-track${isFull ? ' is-full' : ''}`}
        role="meter"
        aria-valuemin={0}
        aria-valuemax={cap}
        aria-valuenow={Math.min(plannedMinutes, cap)}
        aria-valuetext={valueText}
      >
        <div className="capacity-fill" style={{ transform: `scaleX(${ratio})` }} />
      </div>
      {isFull && (
        <p className="capacity-note">
          That’s a full day. Moving one thing to tomorrow is a smart call, not a failure.
        </p>
      )}
      {onOpenAutoSchedule && (
        <button
          type="button"
          className="btn btn-secondary btn-block"
          style={{ marginTop: 'var(--space-2)' }}
          onClick={onOpenAutoSchedule}
        >
          Auto-schedule free time
        </button>
      )}
    </section>
  )
}

function TaskBadges({ task, spaces, now, onShareRequest }) {
  const carried = isCarriedOver(task, now)
  const dueLabel = formatDue(task.dueAt, task.hasTime, now)
  const isMaybe = task.certainty === 'maybe'
  const schedStart = task.scheduledStart ? new Date(task.scheduledStart) : null
  const schedEnd = task.scheduledEnd ? new Date(task.scheduledEnd) : null
  const scheduledSlotLabel =
    schedStart &&
    schedEnd &&
    !Number.isNaN(schedStart.getTime()) &&
    !Number.isNaN(schedEnd.getTime())
      ? `${isSameDay(schedStart, now) ? '' : `${formatDue(schedStart, false, now)} · `}${formatTime(schedStart)} – ${formatTime(schedEnd)}`
      : null
  return (
    <div className="badge-row badge-row-align">
      {task.status === 'started' && (
        <span className="badge badge-started">
          <span aria-hidden="true">▶</span> In progress
        </span>
      )}
      {scheduledSlotLabel && (
        <span className="badge badge-confirmed">
          <ClockIcon /> {scheduledSlotLabel}
        </span>
      )}
      {carried && (
        <span className="badge badge-carried">
          <span aria-hidden="true">↻</span> Carried over · {dueLabel}
        </span>
      )}
      {!carried && dueLabel && (
        <span className="badge">
          <CalendarIcon /> {dueLabel}
        </span>
      )}
      {task.course && (
        <span className="badge">
          <span aria-hidden="true">#</span> {task.course}
        </span>
      )}
      <span className="badge">
        <ClockIcon /> {formatMinutes(task.estimatedMinutes || DEFAULT_ESTIMATE_MINUTES)}
      </span>
      <ShareVisibilityPill
        visibility={task.visibility}
        sharedSpaceId={task.sharedSpaceId}
        spaces={spaces}
        onClick={() => onShareRequest?.(task.id)}
      />
      <span className={`badge ${isMaybe ? 'badge-maybe' : 'badge-confirmed'}`}>
        {isMaybe ? <span aria-hidden="true">?</span> : <CheckIcon />}{' '}
        {isMaybe ? 'Maybe' : 'Confirmed'}
      </span>
    </div>
  )
}

function SubtaskCompactBar({ subtasks }) {
  const progress = getSubtaskProgress(subtasks)
  if (!progress) return null
  return (
    <div className="subtask-progress">
      <div className="subtask-progress-row">
        <span>{progress.label}</span>
      </div>
      <div className="subtask-progress-track" aria-hidden="true">
        <div
          className="subtask-progress-fill"
          style={{ transform: `scaleX(${progress.ratio})` }}
        />
      </div>
    </div>
  )
}

function TaskActions({ task, actions, onMoveRequest, onOpenDetails, hasSubtasks, offerStart = false }) {
  const isMaybe = task.certainty === 'maybe'
  const showStart = offerStart && task.status !== 'started'
  return (
    <>
      <div className="task-actions">
        {showStart && (
          <button type="button" className="btn btn-primary" onClick={() => actions.start(task.id)}>
            Start {STARTER_MINUTES}m
          </button>
        )}
        <button
          type="button"
          className={`btn ${showStart ? 'btn-secondary' : 'btn-primary'}`}
          onClick={() => actions.done(task.id)}
        >
          Done
        </button>
        <button type="button" className="btn btn-secondary" onClick={() => onMoveRequest(task.id)}>
          Move
        </button>
        <button
          type="button"
          className={`btn btn-certainty ${isMaybe ? 'is-confirmed' : 'is-maybe'}`}
          onClick={() => actions.toggleCertainty(task.id)}
          aria-label={isMaybe ? 'Currently Maybe — tap to confirm' : 'Currently Confirmed — tap to mark as maybe'}
        >
          {isMaybe ? 'Confirm' : 'Mark Maybe'}
        </button>
      </div>
      <div className="task-secondary">
        {onOpenDetails ? (
          <button type="button" className="btn btn-quiet" onClick={() => onOpenDetails(task.id)}>
            {hasSubtasks ? 'Steps & details' : 'Break into steps'}
          </button>
        ) : (
          <span />
        )}
        <button type="button" className="btn btn-quiet" onClick={() => actions.drop(task.id)}>
          Not doing this anymore
        </button>
      </div>
    </>
  )
}

function SuggestedCard({
  task,
  subtasks,
  spaces,
  todayCommitments,
  now,
  isSelected = false,
  actions,
  onMoveRequest,
  onOpenDetails,
  onShareRequest,
}) {
  const nextUnfinishedStep = subtasks.find((step) => !step.completed)
  const hasCompletedCustomStep = subtasks.some(
    (step) => step.origin !== 'system' && step.completed,
  )
  const starterCopy =
    task.starterStepText && !hasCompletedCustomStep
      ? task.starterStepText
      : nextUnfinishedStep
        ? nextUnfinishedStep.title
        : starterStepFor(task.title)
  return (
    <section
      className={`card card-suggested${isSelected ? ' is-selected-card' : ''}`}
      aria-labelledby="suggested-title"
    >
      <p className="eyebrow">Suggested next</p>
      <h2 id="suggested-title" className="suggested-title">
        {onOpenDetails ? (
          <button
            type="button"
            className="task-title-btn"
            onClick={() => onOpenDetails(task.id)}
          >
            {task.title}
          </button>
        ) : (
          task.title
        )}
      </h2>
      <TaskBadges task={task} spaces={spaces} now={now} onShareRequest={onShareRequest} />
      <SubtaskCompactBar subtasks={subtasks} />

      <div className="intention">
        <p className="intention-label">If–Then plan</p>
        <p>{implementationIntention(task, now, todayCommitments)}</p>
      </div>

      <div className="starter">
        <span className="starter-time" aria-hidden="true">
          {STARTER_MINUTES}m
        </span>
        <p>
          <strong>{STARTER_MINUTES}-minute starter:</strong> {starterCopy}
        </p>
      </div>

      <TaskActions
        task={task}
        actions={actions}
        onMoveRequest={onMoveRequest}
        onOpenDetails={onOpenDetails}
        hasSubtasks={subtasks.length > 0}
        offerStart
      />
    </section>
  )
}

function TaskRow({
  task,
  subtasks,
  spaces,
  now,
  isSelected = false,
  actions,
  onMoveRequest,
  onOpenDetails,
  onShareRequest,
}) {
  return (
    <li className={`card${isSelected ? ' is-selected-card' : ''}`}>
      <p className="task-title">
        {onOpenDetails ? (
          <button
            type="button"
            className="task-title-btn"
            onClick={() => onOpenDetails(task.id)}
          >
            {task.title}
          </button>
        ) : (
          task.title
        )}
      </p>
      <TaskBadges task={task} spaces={spaces} now={now} onShareRequest={onShareRequest} />
      <SubtaskCompactBar subtasks={subtasks} />
      <TaskActions
        task={task}
        actions={actions}
        onMoveRequest={onMoveRequest}
        onOpenDetails={onOpenDetails}
        hasSubtasks={subtasks.length > 0}
      />
    </li>
  )
}

function EmptyState({ doneToday, upcomingCount, onAdd, onOpenAutoSchedule }) {
  const wrappedUp = doneToday > 0
  return (
    <section className="card empty-state" aria-labelledby="today-empty-title">
      <span className="empty-illustration" aria-hidden="true">
        <BrandMarkIcon />
      </span>
      <h2 id="today-empty-title" className="empty-title">
        {wrappedUp ? 'You’ve wrapped up today' : 'A clear day — nice'}
      </h2>
      <p className="empty-body">
        {wrappedUp
          ? `${doneToday} done. Rest counts too — or add one more small thing if you feel like it.`
          : 'Add one thing you’d like to move forward. Just a title is enough.'}
      </p>
      {upcomingCount > 0 && (
        <p className="empty-body">
          {upcomingCount} {upcomingCount === 1 ? 'thing is' : 'things are'} planned for later days.
        </p>
      )}
      <div className="notice-actions" style={{ justifyContent: 'center' }}>
        <button type="button" className="btn btn-primary" onClick={onAdd}>
          Add a task
        </button>
        {onOpenAutoSchedule && (
          <button type="button" className="btn btn-secondary" onClick={onOpenAutoSchedule}>
            Auto-schedule free time
          </button>
        )}
      </div>
    </section>
  )
}
