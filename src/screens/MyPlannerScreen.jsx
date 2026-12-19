import { useCallback, useMemo, useState } from 'react'
import CommitmentSheet from '../components/CommitmentSheet'
import MobileCalendarView from '../components/MobileCalendarView'
import MoveSheet from '../components/MoveSheet'
import ShareVisibilitySheet, { ShareVisibilityPill } from '../components/ShareVisibilitySheet'
import TaskDetailSheet from '../components/TaskDetailSheet'
import {
  DAY_NAMES,
  formatDayLabel,
  formatDue,
  formatLongDate,
  formatMinutes,
  formatTime,
  formatTimeRange,
  isSameDay,
  startOfDay,
  toDateKey,
  WEEK_ORDER,
} from '../utils/dates'
import {
  categoryMeta,
  DEFAULT_ESTIMATE_MINUTES,
  getSubtaskProgress,
  groupTasksByCourse,
  isCarriedOver,
  subtasksForTask,
} from '../utils/taskModel'

function taskAnchorDate(task) {
  const raw = task.scheduledStart || task.dueAt || null
  if (!raw) return null
  const parsed = new Date(raw)
  return Number.isNaN(parsed.getTime()) ? null : parsed
}

/**
 * My Planner Screen (WBS 1.3.2, 1.3.3 & 2.1.2).
 * - Three crisp 48px sub-views:
 *   1. `Calendar` (`[ Week | Month ]` via `MobileCalendarView` + Selected Day Agenda of tasks & recurring classes)
 *   2. `By Course` (grouped by `course_or_subject`, Endowed Progress Step 1 pre-checked)
 *   3. `Classes` (Recurring Commitments CRUD + active/pause toggle)
 * - Single-record Push-to-Share: multi-cue visibility pill on tasks and inside `TaskDetailSheet`.
 * - Implements all 5 mandatory UI states (Empty, Loading skeleton, Offline, Error, Success/Undo).
 */
export default function MyPlannerScreen({
  initialSubView = 'courses',
  status,
  errorMessage,
  isOnline,
  tasks,
  subtasks,
  commitments,
  spaces = [],
  defaultVisibility = 'busy_only',
  onRetry,
  onAddTask,
  onOpenAutoSchedule,
  onOpenSpacesSettings,
  taskActions,
  subtaskActions,
  commitmentActions,
}) {
  const [subView, setSubView] = useState(() => {
    if (initialSubView === 'schedule' || initialSubView === 'calendar') return 'calendar'
    return 'courses'
  })
  const [selectedDate, setSelectedDate] = useState(() => startOfDay(new Date()))
  const [showUnscheduled, setShowUnscheduled] = useState(false)
  const [selectedTaskId, setSelectedTaskId] = useState(null)
  const [moveTargetId, setMoveTargetId] = useState(null)
  const [shareTargetId, setShareTargetId] = useState(null)
  const [commitmentModal, setCommitmentModal] = useState(null)

  const now = useMemo(() => new Date(), [])
  const courseGroups = useMemo(() => groupTasksByCourse(tasks), [tasks])

  // Bucket non-dropped tasks by YYYY-MM-DD for O(1) calendar summary + selected day lookup.
  const { tasksByDateKey, unscheduledTasks } = useMemo(() => {
    const byKey = new Map()
    const undated = []
    for (const task of tasks) {
      if (task.status === 'dropped') continue
      const anchor = taskAnchorDate(task)
      if (!anchor) {
        if (task.status !== 'done') undated.push(task)
        continue
      }
      const key = toDateKey(anchor)
      if (!byKey.has(key)) byKey.set(key, [])
      byKey.get(key).push(task)
    }
    for (const items of byKey.values()) {
      items.sort((a, b) => {
        if ((a.status === 'done') !== (b.status === 'done')) {
          return a.status === 'done' ? 1 : -1
        }
        const aDate = taskAnchorDate(a)
        const bDate = taskAnchorDate(b)
        const aTimed = Boolean(a.scheduledStart || a.hasTime)
        const bTimed = Boolean(b.scheduledStart || b.hasTime)
        if (aTimed && bTimed && aDate && bDate) return aDate - bDate
        if (aTimed !== bTimed) return aTimed ? -1 : 1
        return String(a.createdAt).localeCompare(String(b.createdAt))
      })
    }
    return { tasksByDateKey: byKey, unscheduledTasks: undated }
  }, [tasks])

  const activeCommitmentsByDow = useMemo(() => {
    const map = new Map()
    for (let dow = 0; dow < 7; dow += 1) map.set(dow, [])
    for (const item of commitments) {
      if (!item.isActive) continue
      const dow = Number(item.dayOfWeek) || 0
      map.get(dow)?.push(item)
    }
    for (const list of map.values()) {
      list.sort((a, b) => a.startTime.localeCompare(b.startTime))
    }
    return map
  }, [commitments])

  const getCalendarDaySummary = useCallback(
    (day, dateKey) => {
      const dayTasks = tasksByDateKey.get(dateKey) || []
      const activeTasksOnDay = dayTasks.filter((t) => t.status !== 'done')
      const dayClasses = activeCommitmentsByDow.get(day.getDay()) || []
      return {
        detailCount: activeTasksOnDay.length || (dayTasks.length > 0 ? 1 : 0),
        busyCount: dayClasses.length,
        totalCount: activeTasksOnDay.length + dayClasses.length,
        hasPinned: dayTasks.some((t) => t.isPinned),
      }
    },
    [tasksByDateKey, activeCommitmentsByDow],
  )

  const selectedDateKey = toDateKey(selectedDate)
  const selectedDayTasks = tasksByDateKey.get(selectedDateKey) || []
  const selectedDayClasses = activeCommitmentsByDow.get(selectedDate.getDay()) || []

  const scheduleByDay = useMemo(() => {
    const map = new Map()
    for (const dow of WEEK_ORDER) map.set(dow, [])
    for (const item of commitments) {
      const dow = Number(item.dayOfWeek) || 0
      if (!map.has(dow)) map.set(dow, [])
      map.get(dow).push(item)
    }
    for (const items of map.values()) {
      items.sort((a, b) => a.startTime.localeCompare(b.startTime))
    }
    return WEEK_ORDER.map((dow) => ({
      dayOfWeek: dow,
      dayName: DAY_NAMES[dow],
      items: map.get(dow) || [],
    })).filter((group) => group.items.length > 0)
  }, [commitments])

  const selectedTask = selectedTaskId ? tasks.find((t) => t.id === selectedTaskId) : null
  const selectedTaskSubtasks = useMemo(
    () => (selectedTask ? subtasksForTask(subtasks, selectedTask.id) : []),
    [selectedTask, subtasks],
  )
  const moveTarget = moveTargetId ? tasks.find((t) => t.id === moveTargetId) : null
  const shareTarget = shareTargetId ? tasks.find((t) => t.id === shareTargetId) : null

  const activeCommitmentCount = commitments.filter((c) => c.isActive).length

  const handleAddForSelectedDate = () => {
    const targetIso = startOfDay(selectedDate).toISOString()
    onAddTask({
      dueAt: targetIso,
      hasTime: false,
      slotLabel: formatDayLabel(selectedDate, now),
    })
  }

  if (status === 'loading') {
    return (
      <div className="screen" aria-busy="true">
        <header className="screen-header">
          <div>
            <p className="screen-date">Personal planner</p>
            <h1 className="screen-title">My Planner</h1>
          </div>
        </header>
        <p className="visually-hidden" role="status">
          Loading your planner…
        </p>
        <div className="skeleton skeleton-bar" aria-hidden="true" />
        <div className="skeleton skeleton-row" aria-hidden="true" />
        <div className="skeleton skeleton-row" aria-hidden="true" />
      </div>
    )
  }

  return (
    <div className="screen">
      <header className="screen-header">
        <div>
          <p className="screen-date">Personal planner</p>
          <h1 className="screen-title">My Planner</h1>
        </div>
        {subView === 'schedule' ? (
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => setCommitmentModal({ mode: 'add' })}
          >
            <span aria-hidden="true">+</span> Add block
          </button>
        ) : subView === 'calendar' ? (
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={handleAddForSelectedDate}
          >
            <span aria-hidden="true">+</span> Task
          </button>
        ) : (
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => onAddTask()}
          >
            <span aria-hidden="true">+</span> Task
          </button>
        )}
      </header>

      {/* Top 48px 3-way sub-view switcher */}
      <div className="segmented segmented-3" role="tablist" aria-label="My Planner views">
        <button
          type="button"
          role="tab"
          className="segmented-btn"
          aria-selected={subView === 'calendar'}
          onClick={() => setSubView('calendar')}
        >
          Calendar
        </button>
        <button
          type="button"
          role="tab"
          className="segmented-btn"
          aria-selected={subView === 'courses'}
          onClick={() => setSubView('courses')}
        >
          By Course
        </button>
        <button
          type="button"
          role="tab"
          className="segmented-btn"
          aria-selected={subView === 'schedule'}
          onClick={() => setSubView('schedule')}
        >
          Classes
        </button>
      </div>

      {subView !== 'schedule' && courseGroups.length > 0 && onOpenAutoSchedule && (
        <button
          type="button"
          className="btn btn-secondary btn-block"
          onClick={() =>
            onOpenAutoSchedule(3, subView === 'calendar' ? selectedDate : null)
          }
        >
          <span aria-hidden="true">✨</span> Auto-schedule free time
        </button>
      )}

      {/* State: Offline */}
      {!isOnline && (
        <div className="notice notice-offline" role="status">
          <span className="notice-icon" aria-hidden="true">
            ☁︎
          </span>
          <div>
            <p className="notice-title">You’re offline</p>
            <p>Showing your cached calendar, courses, and weekly schedule. Edits save locally and sync later.</p>
          </div>
        </div>
      )}

      {/* State: Error */}
      {status === 'error' && (
        <div className="notice notice-error" role="alert">
          <span className="notice-icon" aria-hidden="true">
            ⟳
          </span>
          <div>
            <p className="notice-title">Couldn’t refresh your planner</p>
            <p>{errorMessage || 'Check your connection and try again. Local changes are safe.'}</p>
            <button type="button" className="btn btn-secondary btn-sm" onClick={onRetry}>
              Try again
            </button>
          </div>
        </div>
      )}

      {/* ========== SUB-VIEW 1: [ WEEK | MONTH ] CALENDAR + DAY AGENDA ========== */}
      {subView === 'calendar' && (
        <>
          <MobileCalendarView
            selectedDate={selectedDate}
            onSelectDate={setSelectedDate}
            getDaySummary={getCalendarDaySummary}
          />

          <section className="section" aria-labelledby="planner-day-agenda">
            <div className="section-head">
              <div>
                <h2 id="planner-day-agenda" className="section-title">
                  {formatLongDate(selectedDate)}
                  {isSameDay(selectedDate, now) ? ' · Today' : ''}
                </h2>
              </div>
              <button
                type="button"
                className="btn btn-quiet btn-sm"
                onClick={() => setCommitmentModal({ mode: 'add' })}
              >
                + Weekly class
              </button>
            </div>

            {selectedDayClasses.length === 0 && selectedDayTasks.length === 0 ? (
              <div className="card empty-state">
                <span className="empty-illustration" aria-hidden="true">
                  🌤️
                </span>
                <h3 className="empty-title">
                  Open schedule on {formatDayLabel(selectedDate, now)}
                </h3>
                <p className="empty-body">
                  No classes or dated tasks here yet. Add a task for this date or set up your repeating weekly classes.
                </p>
                <div className="notice-actions" style={{ justifyContent: 'center' }}>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={handleAddForSelectedDate}
                  >
                    <span aria-hidden="true">+</span> Add task
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => setCommitmentModal({ mode: 'add' })}
                  >
                    + Add class
                  </button>
                </div>
              </div>
            ) : (
              <>
                {selectedDayClasses.length > 0 && (
                  <div className="today-schedule-strip">
                    {selectedDayClasses.map((item) => {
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
                                  item.location && `📍 ${item.location}`,
                                ]
                                  .filter(Boolean)
                                  .join(' · ')}
                              </p>
                            )}
                          </div>
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            onClick={() => setCommitmentModal({ mode: 'edit', item })}
                            aria-label={`Edit ${item.title}`}
                          >
                            <span aria-hidden="true">{cat.icon}</span> {cat.label}
                          </button>
                        </div>
                      )
                    })}
                  </div>
                )}

                {selectedDayTasks.length > 0 && (
                  <ul className="task-list">
                    {selectedDayTasks.map((task) => (
                      <PlannerTaskCard
                        key={task.id}
                        task={task}
                        subtasks={subtasksForTask(subtasks, task.id)}
                        spaces={spaces}
                        now={now}
                        showCourseBadge
                        onSelectTask={setSelectedTaskId}
                        onShareTask={setShareTargetId}
                        onMoveTask={setMoveTargetId}
                        taskActions={taskActions}
                      />
                    ))}
                  </ul>
                )}
              </>
            )}
          </section>

          {unscheduledTasks.length > 0 && (
            <section className="accordion" aria-labelledby="planner-unscheduled-toggle">
              <button
                type="button"
                id="planner-unscheduled-toggle"
                className="accordion-trigger"
                aria-expanded={showUnscheduled}
                onClick={() => setShowUnscheduled((prev) => !prev)}
              >
                <div>
                  <p className="accordion-title">
                    Anytime / undated tasks ({unscheduledTasks.length})
                  </p>
                  <p className="accordion-summary">
                    Tap to review, schedule onto a date, or break into steps
                  </p>
                </div>
                <span className="qa-chevron" aria-hidden="true">
                  ▾
                </span>
              </button>
              {showUnscheduled && (
                <div className="accordion-panel">
                  <ul className="task-list">
                    {unscheduledTasks.map((task) => (
                      <PlannerTaskCard
                        key={task.id}
                        task={task}
                        subtasks={subtasksForTask(subtasks, task.id)}
                        spaces={spaces}
                        now={now}
                        showCourseBadge
                        onSelectTask={setSelectedTaskId}
                        onShareTask={setShareTargetId}
                        onMoveTask={setMoveTargetId}
                        taskActions={taskActions}
                      />
                    ))}
                  </ul>
                </div>
              )}
            </section>
          )}
        </>
      )}

      {/* ========== SUB-VIEW 2: TASKS BY COURSE ========== */}
      {subView === 'courses' && (
        <>
          {courseGroups.length === 0 ? (
            <section className="card empty-state" aria-labelledby="planner-courses-empty">
              <span className="empty-illustration" aria-hidden="true">
                📚
              </span>
              <h2 id="planner-courses-empty" className="empty-title">
                No active tasks right now
              </h2>
              <p className="empty-body">
                Capture an assignment, reading, or personal errand — Huddle groups them by course automatically (or puts untagged items in General).
              </p>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => onAddTask()}
              >
                <span aria-hidden="true">+</span> Add a task
              </button>
            </section>
          ) : (
            courseGroups.map((group) => (
              <section
                key={group.course}
                className="section"
                aria-labelledby={`course-${group.course}`}
              >
                <div className="section-head">
                  <h2 id={`course-${group.course}`} className="section-title">
                    <span aria-hidden="true"># </span>
                    {group.course}
                  </h2>
                  <span className="badge">
                    {group.tasks.length} {group.tasks.length === 1 ? 'task' : 'tasks'}
                  </span>
                </div>

                <ul className="task-list">
                  {group.tasks.map((task) => (
                    <PlannerTaskCard
                      key={task.id}
                      task={task}
                      subtasks={subtasksForTask(subtasks, task.id)}
                      spaces={spaces}
                      now={now}
                      onSelectTask={setSelectedTaskId}
                      onShareTask={setShareTargetId}
                      onMoveTask={setMoveTargetId}
                      taskActions={taskActions}
                    />
                  ))}
                </ul>
              </section>
            ))
          )}
        </>
      )}

      {/* ========== SUB-VIEW 3: RECURRING COMMITMENTS (CLASSES) ========== */}
      {subView === 'schedule' && (
        <>
          {scheduleByDay.length === 0 ? (
            <section className="card empty-state" aria-labelledby="planner-schedule-empty">
              <span className="empty-illustration" aria-hidden="true">
                🗓️
              </span>
              <h2 id="planner-schedule-empty" className="empty-title">
                Your weekly schedule is open
              </h2>
              <p className="empty-body">
                Add repeating classes, shifts, or org meetings once. Today and your Calendar surface them automatically on the right day.
              </p>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => setCommitmentModal({ mode: 'add' })}
              >
                <span aria-hidden="true">+</span> Add weekly commitment
              </button>
            </section>
          ) : (
            <>
              <p className="qa-hint">
                {activeCommitmentCount} active weekly{' '}
                {activeCommitmentCount === 1 ? 'commitment' : 'commitments'} across your week.
              </p>

              {scheduleByDay.map((group) => (
                <section
                  key={group.dayOfWeek}
                  className="section"
                  aria-labelledby={`dow-${group.dayOfWeek}`}
                >
                  <h2 id={`dow-${group.dayOfWeek}`} className="section-title">
                    {group.dayName}
                  </h2>
                  <ul className="schedule-list">
                    {group.items.map((item) => {
                      const cat = categoryMeta(item.category)
                      return (
                        <li
                          key={item.id}
                          className={`card schedule-card${item.isActive ? '' : ' is-paused'}`}
                        >
                          <div className="schedule-top">
                            <div>
                              <p className="schedule-time">
                                {formatTimeRange(item.startTime, item.endTime)}
                              </p>
                              <p className="schedule-title">{item.title}</p>
                            </div>
                            <span
                              className={`badge ${item.isActive ? 'badge-confirmed' : 'badge-maybe'}`}
                            >
                              <span aria-hidden="true">{item.isActive ? '✓' : '⏸'}</span>{' '}
                              {item.isActive ? 'Active' : 'Paused'}
                            </span>
                          </div>

                          <div className="badge-row">
                            <span className="badge">
                              <span aria-hidden="true">{cat.icon}</span> {cat.label}
                            </span>
                            {item.courseCode && (
                              <span className="badge">
                                <span aria-hidden="true">#</span> {item.courseCode}
                              </span>
                            )}
                            {item.location && (
                              <span className="badge">
                                <span aria-hidden="true">📍</span> {item.location}
                              </span>
                            )}
                          </div>

                          <div className="task-actions">
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              onClick={() => commitmentActions.toggleActive(item.id)}
                            >
                              <span aria-hidden="true">{item.isActive ? '⏸' : '✓'}</span>{' '}
                              {item.isActive ? 'Pause' : 'Activate'}
                            </button>
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              onClick={() => setCommitmentModal({ mode: 'edit', item })}
                            >
                              Edit
                            </button>
                          </div>

                          <div className="task-secondary" style={{ justifyContent: 'flex-end' }}>
                            <button
                              type="button"
                              className="btn btn-quiet"
                              onClick={() => commitmentActions.remove(item.id)}
                            >
                              Delete commitment
                            </button>
                          </div>
                        </li>
                      )
                    })}
                  </ul>
                </section>
              ))}
            </>
          )}
        </>
      )}

      {selectedTask && (
        <TaskDetailSheet
          task={selectedTask}
          subtasks={selectedTaskSubtasks}
          spaces={spaces}
          existingTasks={tasks}
          existingClasses={commitments}
          onClose={() => setSelectedTaskId(null)}
          onSaveTask={taskActions.edit}
          onUpdateShare={taskActions.updateShare}
          onDropTask={taskActions.drop}
          onAddSubtask={subtaskActions.add}
          onToggleSubtask={subtaskActions.toggle}
          onDeleteSubtask={subtaskActions.remove}
          onOpenSpacesSettings={onOpenSpacesSettings}
        />
      )}

      {moveTarget && (
        <MoveSheet
          task={moveTarget}
          onClose={() => setMoveTargetId(null)}
          onMove={(choice) => taskActions.move(moveTarget.id, choice)}
        />
      )}

      {shareTarget && (
        <ShareVisibilitySheet
          taskTitle={shareTarget.title}
          visibility={shareTarget.visibility}
          sharedSpaceId={shareTarget.sharedSpaceId}
          spaces={spaces}
          onClose={() => setShareTargetId(null)}
          onSelect={(choice) => taskActions.updateShare(shareTarget.id, choice)}
          onOpenSpacesSettings={onOpenSpacesSettings}
        />
      )}

      {commitmentModal && (
        <CommitmentSheet
          initialItem={commitmentModal.mode === 'edit' ? commitmentModal.item : null}
          defaultVisibility={defaultVisibility}
          onClose={() => setCommitmentModal(null)}
          onSave={(payload) => commitmentActions.save(payload)}
        />
      )}
    </div>
  )
}

function PlannerTaskCard({
  task,
  subtasks,
  spaces,
  now,
  showCourseBadge = false,
  onSelectTask,
  onShareTask,
  onMoveTask,
  taskActions,
}) {
  const progress = getSubtaskProgress(subtasks)
  const carried = task.status !== 'done' && isCarriedOver(task, now)
  const dueLabel = formatDue(task.dueAt, task.hasTime, now)
  const schedLabel =
    task.scheduledStart && task.scheduledEnd
      ? `${formatTime(new Date(task.scheduledStart))} – ${formatTime(new Date(task.scheduledEnd))}`
      : dueLabel
  const isMaybe = task.certainty === 'maybe'
  const isDone = task.status === 'done'

  return (
    <li className={`card${isDone ? ' schedule-card is-paused' : ''}`}>
      <button
        type="button"
        className="task-open-btn"
        onClick={() => onSelectTask(task.id)}
        aria-label={`Edit or break down ${task.title}`}
      >
        <div className="task-open-head">
          <span
            className="task-title"
            style={isDone ? { textDecoration: 'line-through' } : undefined}
          >
            {task.title}
          </span>
          <span className="task-open-cue">
            {progress ? 'Steps →' : 'Break down →'}
          </span>
        </div>

        <div className="badge-row">
          {isDone && (
            <span className="badge badge-confirmed">
              <span aria-hidden="true">✓</span> Done
            </span>
          )}
          {!isDone && task.status === 'started' && (
            <span className="badge badge-started">
              <span aria-hidden="true">▶</span> In progress
            </span>
          )}
          {carried && dueLabel && (
            <span className="badge badge-carried">
              <span aria-hidden="true">↻</span> Carried over · {dueLabel}
            </span>
          )}
          {!carried && schedLabel && (
            <span className="badge">
              <span aria-hidden="true">📅</span> {schedLabel}
            </span>
          )}
          {showCourseBadge && task.course && (
            <span className="badge">
              <span aria-hidden="true">#</span> {task.course}
            </span>
          )}
          <span className="badge">
            <span aria-hidden="true">⏱</span>{' '}
            {formatMinutes(task.estimatedMinutes || DEFAULT_ESTIMATE_MINUTES)}
          </span>
        </div>

        {progress && (
          <div className="subtask-progress">
            <div className="subtask-progress-row">
              <span>
                <span aria-hidden="true">✓ </span>
                {progress.label}
              </span>
            </div>
            <div className="subtask-progress-track" aria-hidden="true">
              <div
                className="subtask-progress-fill"
                style={{ transform: `scaleX(${progress.ratio})` }}
              />
            </div>
          </div>
        )}
      </button>

      <div className="planner-share-row">
        <ShareVisibilityPill
          visibility={task.visibility}
          sharedSpaceId={task.sharedSpaceId}
          spaces={spaces}
          onClick={() => onShareTask(task.id)}
        />
        <span className={`badge ${isMaybe ? 'badge-maybe' : 'badge-confirmed'}`}>
          <span aria-hidden="true">{isMaybe ? '?' : '✓'}</span>{' '}
          {isMaybe ? 'Maybe' : 'Confirmed'}
        </span>
      </div>

      {!isDone && (
        <div className="task-actions">
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => taskActions.done(task.id)}
          >
            <span aria-hidden="true">✓</span> Done
          </button>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => onMoveTask(task.id)}
          >
            <span aria-hidden="true">→</span> Move
          </button>
          <button
            type="button"
            className={`btn btn-sm btn-certainty ${isMaybe ? 'is-confirmed' : 'is-maybe'}`}
            onClick={() => taskActions.toggleCertainty(task.id)}
            aria-label={isMaybe ? 'Currently Maybe — tap to confirm' : 'Currently Confirmed — tap to mark as maybe'}
          >
            <span aria-hidden="true">{isMaybe ? '✓' : '?'}</span>{' '}
            {isMaybe ? 'Confirm' : 'Mark Maybe'}
          </button>
        </div>
      )}
    </li>
  )
}
