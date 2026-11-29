import { useMemo, useState } from 'react'
import CommitmentSheet from '../components/CommitmentSheet'
import MoveSheet from '../components/MoveSheet'
import ShareVisibilitySheet, { ShareVisibilityPill } from '../components/ShareVisibilitySheet'
import TaskDetailSheet from '../components/TaskDetailSheet'
import { DAY_NAMES, formatDue, formatMinutes, formatTimeRange, WEEK_ORDER } from '../utils/dates'
import {
  categoryMeta,
  DEFAULT_ESTIMATE_MINUTES,
  getSubtaskProgress,
  groupTasksByCourse,
  isCarriedOver,
  subtasksForTask,
} from '../utils/taskModel'

/**
 * My Planner Screen (WBS 1.3.2, 1.3.3 & 2.1.2).
 * - Two clean sub-views: "Tasks by Course" and "Weekly Schedule" (Recurring Commitments).
 * - Respects `initialSubView` ('schedule' when Default Landing View is Calendar).
 * - Single-record Push-to-Share: displays multi-cue visibility pill on tasks and inside `TaskDetailSheet`.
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
  onOpenSpacesSettings,
  taskActions,
  subtaskActions,
  commitmentActions,
}) {
  const [subView, setSubView] = useState(
    initialSubView === 'schedule' ? 'schedule' : 'courses',
  )
  const [selectedTaskId, setSelectedTaskId] = useState(null)
  const [moveTargetId, setMoveTargetId] = useState(null)
  const [shareTargetId, setShareTargetId] = useState(null)
  const [commitmentModal, setCommitmentModal] = useState(null)

  const now = useMemo(() => new Date(), [])
  const courseGroups = useMemo(() => groupTasksByCourse(tasks), [tasks])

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
        ) : (
          <button type="button" className="btn btn-secondary btn-sm" onClick={onAddTask}>
            <span aria-hidden="true">+</span> Task
          </button>
        )}
      </header>

      {/* Two clean sub-views at the top */}
      <div className="segmented" role="tablist" aria-label="My Planner views">
        <button
          type="button"
          role="tab"
          className="segmented-btn"
          aria-selected={subView === 'courses'}
          onClick={() => setSubView('courses')}
        >
          Tasks by Course
        </button>
        <button
          type="button"
          role="tab"
          className="segmented-btn"
          aria-selected={subView === 'schedule'}
          onClick={() => setSubView('schedule')}
        >
          Weekly Schedule
        </button>
      </div>

      {/* State: Offline */}
      {!isOnline && (
        <div className="notice notice-offline" role="status">
          <span className="notice-icon" aria-hidden="true">
            ☁︎
          </span>
          <div>
            <p className="notice-title">You’re offline</p>
            <p>Showing your cached courses and weekly schedule. Edits save locally and sync later.</p>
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

      {/* ========== SUB-VIEW 1: TASKS BY COURSE ========== */}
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
              <button type="button" className="btn btn-primary" onClick={onAddTask}>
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
                  {group.tasks.map((task) => {
                    const taskSteps = subtasksForTask(subtasks, task.id)
                    const progress = getSubtaskProgress(taskSteps)
                    const carried = isCarriedOver(task, now)
                    const dueLabel = formatDue(task.dueAt, task.hasTime, now)
                    const isMaybe = task.certainty === 'maybe'

                    return (
                      <li key={task.id} className="card">
                        <button
                          type="button"
                          className="task-open-btn"
                          onClick={() => setSelectedTaskId(task.id)}
                          aria-label={`Edit or break down ${task.title}`}
                        >
                          <div className="task-open-head">
                            <span className="task-title">{task.title}</span>
                            <span className="task-open-cue">
                              {progress ? 'Steps →' : 'Break down →'}
                            </span>
                          </div>

                          <div className="badge-row">
                            {task.status === 'started' && (
                              <span className="badge badge-started">
                                <span aria-hidden="true">▶</span> In progress
                              </span>
                            )}
                            {carried && dueLabel && (
                              <span className="badge badge-carried">
                                <span aria-hidden="true">↻</span> Carried over · {dueLabel}
                              </span>
                            )}
                            {!carried && dueLabel && (
                              <span className="badge">
                                <span aria-hidden="true">📅</span> {dueLabel}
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

                        {/* Sibling visibility row (avoids nesting <button> inside .task-open-btn) */}
                        <div className="planner-share-row">
                          <ShareVisibilityPill
                            visibility={task.visibility}
                            sharedSpaceId={task.sharedSpaceId}
                            spaces={spaces}
                            onClick={() => setShareTargetId(task.id)}
                          />
                        </div>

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
                            onClick={() => setMoveTargetId(task.id)}
                          >
                            <span aria-hidden="true">→</span> Move
                          </button>
                          <button
                            type="button"
                            className={`btn btn-sm btn-certainty ${isMaybe ? 'is-maybe' : 'is-confirmed'}`}
                            onClick={() => taskActions.toggleCertainty(task.id)}
                          >
                            <span aria-hidden="true">{isMaybe ? '?' : '✓'}</span>{' '}
                            {isMaybe ? 'Maybe' : 'Confirmed'}
                          </button>
                        </div>
                      </li>
                    )
                  })}
                </ul>
              </section>
            ))
          )}
        </>
      )}

      {/* ========== SUB-VIEW 2: WEEKLY SCHEDULE (RECURRING COMMITMENTS) ========== */}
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
                Add repeating classes, shifts, or org meetings once. Today will surface them automatically on the right day.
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
