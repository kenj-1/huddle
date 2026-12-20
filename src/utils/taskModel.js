import { normalizeTaskCategory } from './categoryMemory.js'
import { addDays, isSameDay, normalizeClockTime, startOfDay } from './dates.js'
import { normalizeShare } from './spaceModel.js'

export const DEFAULT_ESTIMATE_MINUTES = 25 // AGENTS.md smart default: 25m starter blocks
export const STARTER_MINUTES = 15 // 10–20m Implementation Intention starter step
export const DAILY_CAPACITY_MINUTES = 240 // gentle "about 4 focused hours" ceiling
export const DEFAULT_VISIBILITY = 'busy_only' // AGENTS.md smart default: Busy Only sharing
export const DEFAULT_COURSE = 'General'
export const ENDOWED_STEP_TITLE = 'Plan captured'

export const COMMITMENT_CATEGORIES = [
  { id: 'class', label: 'Class', icon: '🎓' },
  { id: 'shift', label: 'Shift', icon: '💼' },
  { id: 'org', label: 'Org meeting', icon: '🤝' },
  { id: 'other', label: 'Routine', icon: '📌' },
]

/** Always returns a valid RFC4122 v4 UUID so local IDs work directly as Postgres UUID primary keys. */
export function newId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID()
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (ch) => {
    const r = (Math.random() * 16) | 0
    const v = ch === 'x' ? r : (r & 0x3) | 0x8
    return v.toString(16)
  })
}

export function isUuid(value) {
  return typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)
}

export function createLocalTask({
  title,
  category = null,
  dueAt = null,
  hasTime = false,
  course = null,
  notes = '',
  starterStepText = '',
  estimatedMinutes = DEFAULT_ESTIMATE_MINUTES,
  certainty = 'confirmed',
  visibility = 'private',
  sharedSpaceId = null,
  scheduledStart = null,
  scheduledEnd = null,
}) {
  const stamp = new Date().toISOString()
  const cleanCourse = typeof course === 'string' && course.trim() ? course.trim() : null
  const cleanCategory = category ? normalizeTaskCategory(category, null) : null
  const cleanStarter = typeof starterStepText === 'string' ? starterStepText.trim() : ''
  const share = normalizeShare({ visibility, sharedSpaceId })
  return {
    id: newId(),
    title: String(title || '').trim() || 'Untitled task',
    category: cleanCategory,
    dueAt,
    hasTime: Boolean(hasTime),
    course: cleanCourse,
    notes: typeof notes === 'string' ? notes.trim() : '',
    starterStepText: cleanStarter,
    estimatedMinutes: Number(estimatedMinutes) || DEFAULT_ESTIMATE_MINUTES,
    certainty: certainty === 'maybe' ? 'maybe' : 'confirmed',
    status: 'open',
    visibility: share.visibility,
    sharedSpaceId: share.sharedSpaceId,
    isPinned: false,
    scheduledStart,
    scheduledEnd,
    createdAt: stamp,
    updatedAt: stamp,
    completedAt: null,
    localOnly: true,
  }
}

function mapStatus(value) {
  const status = String(value ?? '').toLowerCase()
  if (['done', 'completed', 'complete'].includes(status)) return 'done'
  if (['dropped', 'not_doing', 'cancelled', 'canceled', 'archived'].includes(status)) return 'dropped'
  if (['started', 'in_progress', 'doing'].includes(status)) return 'started'
  return 'open'
}

/** Defensive mapping from a Neon `tasks` row (snake_case) to the UI model. */
export function normalizeRemoteTask(row) {
  const dueValue = row.due_at ?? row.due_date ?? null
  let hasTime = false
  if (typeof row.has_time === 'boolean') hasTime = row.has_time
  else if (dueValue) {
    const due = new Date(dueValue)
    hasTime = !Number.isNaN(due.getTime()) && (due.getHours() !== 0 || due.getMinutes() !== 0)
  }
  const rawCourse = row.course_or_subject ?? row.course_or_tag ?? row.course ?? null
  const cleanCategory = row.category ? normalizeTaskCategory(row.category, null) : null
  return {
    id: String(row.id),
    title: row.title || 'Untitled task',
    category: cleanCategory,
    dueAt: dueValue,
    hasTime,
    course: typeof rawCourse === 'string' && rawCourse.trim() ? rawCourse.trim() : null,
    notes: typeof row.notes === 'string' ? row.notes : typeof row.description === 'string' ? row.description : '',
    starterStepText:
      typeof row.starter_step_text === 'string'
        ? row.starter_step_text.trim()
        : typeof row.starterStepText === 'string'
          ? row.starterStepText.trim()
          : '',
    estimatedMinutes: Number(row.estimated_minutes) || DEFAULT_ESTIMATE_MINUTES,
    certainty: row.certainty === 'maybe' ? 'maybe' : 'confirmed',
    status: mapStatus(row.status),
    ...normalizeShare({ visibility: row.visibility, sharedSpaceId: row.shared_space_id }),
    isPinned: Boolean(row.is_pinned),
    scheduledStart: row.scheduled_start ?? null,
    scheduledEnd: row.scheduled_end ?? null,
    createdAt: row.created_at ?? null,
    updatedAt: row.updated_at ?? null,
    completedAt: row.completed_at ?? null,
    localOnly: false,
  }
}

/**
 * Maps a UI task to a `tasks` row. Privacy-safe: a task without a Shared Space is always written as
 * `private` with `shared_space_id = null`. `is_pinned` is intentionally omitted — only Space Admins
 * change it via the `toggle_pin_space_task` RPC, so an owner's stale copy can never unpin it.
 */
export function toRemoteTaskRow(task, userId) {
  const cleanCourse = typeof task.course === 'string' && task.course.trim() ? task.course.trim() : null
  const cleanCategory = task.category ? normalizeTaskCategory(task.category, null) : null
  const share = normalizeShare(task)
  const row = {
    id: isUuid(task.id) ? task.id : newId(),
    owner_id: userId,
    title: task.title,
    course_or_subject: cleanCourse,
    course_or_tag: cleanCourse,
    notes: task.notes || null,
    starter_step_text:
      typeof task.starterStepText === 'string' && task.starterStepText.trim()
        ? task.starterStepText.trim()
        : null,
    due_at: task.dueAt || null,
    due_date: task.dueAt || null,
    has_time: Boolean(task.hasTime),
    estimated_minutes: Number(task.estimatedMinutes) || DEFAULT_ESTIMATE_MINUTES,
    certainty: task.certainty === 'maybe' ? 'maybe' : 'confirmed',
    status: task.status === 'open' ? 'todo' : task.status,
    visibility: share.visibility,
    shared_space_id: share.sharedSpaceId,
    scheduled_start: task.scheduledStart || null,
    scheduled_end: task.scheduledEnd || null,
    completed_at: task.completedAt || null,
    updated_at: task.updatedAt || new Date().toISOString(),
  }
  if (cleanCategory) {
    row.category = cleanCategory
  }
  return row
}

/** Remote rows win unless the item has un-synced local changes; local-only items are kept. */
export function mergeEntities(localItems, remoteItems, pendingIds = new Set()) {
  const localById = new Map(localItems.map((item) => [item.id, item]))
  const remoteIds = new Set(remoteItems.map((item) => item.id))
  const merged = remoteItems.map((remote) => {
    const local = localById.get(remote.id)
    if (pendingIds.has(remote.id) && local) return local
    // Preserve optional local `category` when `public.tasks` doesn't store a `category` column yet.
    if (local && remote.category === null && local.category) {
      return { ...remote, category: local.category }
    }
    return remote
  })
  const localOnly = localItems.filter(
    (item) => !remoteIds.has(item.id) && (item.localOnly || pendingIds.has(item.id)),
  )
  return [...localOnly, ...merged]
}

export const mergeTasks = mergeEntities

/* ---------- Subtasks & Endowed Progress (WBS 1.3.3) ---------- */

export function createLocalSubtask({
  taskId,
  title,
  completed = false,
  sortOrder = 0,
  origin = 'user',
}) {
  const stamp = new Date().toISOString()
  return {
    id: newId(),
    taskId: String(taskId),
    title: String(title || '').trim() || 'Small step',
    completed: Boolean(completed),
    sortOrder: Number(sortOrder) || 0,
    origin,
    createdAt: stamp,
    localOnly: true,
  }
}

/**
 * Endowed Progress rule (AGENTS.md §4):
 * The first time a user breaks a task into subtasks, automatically create and
 * pre-check Step 1 ("Plan captured") before their custom step(s).
 */
export function createEndowedBreakdown(taskId, firstCustomTitles = []) {
  const cleanTitles = firstCustomTitles.map((t) => String(t || '').trim()).filter(Boolean)
  const step1 = createLocalSubtask({
    taskId,
    title: ENDOWED_STEP_TITLE,
    completed: true,
    sortOrder: 0,
    origin: 'system',
  })
  const customSteps = cleanTitles.map((title, index) =>
    createLocalSubtask({
      taskId,
      title,
      completed: false,
      sortOrder: index + 1,
      origin: 'user',
    }),
  )
  return [step1, ...customSteps]
}

export function normalizeRemoteSubtask(row) {
  return {
    id: String(row.id),
    taskId: String(row.task_id),
    title: row.title || 'Step',
    completed: Boolean(row.is_completed ?? row.completed ?? row.is_done ?? false),
    sortOrder: Number(row.sort_order ?? row.position ?? row.step_order ?? 0),
    origin: row.origin || 'user',
    createdAt: row.created_at ?? null,
    localOnly: false,
  }
}

export function toRemoteSubtaskRow(subtask, userId) {
  return {
    id: isUuid(subtask.id) ? subtask.id : newId(),
    task_id: subtask.taskId,
    owner_id: userId,
    title: subtask.title,
    is_completed: Boolean(subtask.completed),
    completed: Boolean(subtask.completed),
    sort_order: Number(subtask.sortOrder) || 0,
    origin: subtask.origin || 'user',
  }
}

export function subtasksForTask(subtasks, taskId) {
  return subtasks
    .filter((item) => item.taskId === taskId)
    .sort((a, b) => a.sortOrder - b.sortOrder || String(a.createdAt).localeCompare(String(b.createdAt)))
}

export function getSubtaskProgress(taskSubtasks) {
  const total = taskSubtasks.length
  if (total === 0) return null
  const done = taskSubtasks.filter((step) => step.completed).length
  return {
    done,
    total,
    ratio: Math.min(1, done / total),
    label: `${done} of ${total} ${total === 1 ? 'step' : 'steps'} done`,
  }
}

/** Groups active tasks by `course_or_subject` (defaulting to "General"). */
export function groupTasksByCourse(tasks) {
  const active = tasks.filter((task) => task.status === 'open' || task.status === 'started')
  const groups = new Map()
  for (const task of active) {
    const key = task.course && task.course.trim() ? task.course.trim() : DEFAULT_COURSE
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(task)
  }

  const entries = Array.from(groups.entries()).map(([course, items]) => {
    items.sort((a, b) => {
      if (a.status !== b.status) return a.status === 'started' ? -1 : 1
      if (a.dueAt && b.dueAt) return new Date(a.dueAt) - new Date(b.dueAt)
      if (a.dueAt) return -1
      if (b.dueAt) return 1
      return String(a.createdAt).localeCompare(String(b.createdAt))
    })
    return { course, tasks: items }
  })

  entries.sort((a, b) => {
    if (a.course === DEFAULT_COURSE) return 1
    if (b.course === DEFAULT_COURSE) return -1
    return a.course.localeCompare(b.course)
  })
  return entries
}

/* ---------- Recurring Commitments (WBS 1.3.2) ---------- */

export function categoryMeta(category) {
  return (
    COMMITMENT_CATEGORIES.find((item) => item.id === category) ?? COMMITMENT_CATEGORIES[0]
  )
}

export function createLocalCommitment({
  title,
  category = 'class',
  courseCode = null,
  dayOfWeek = 1,
  startTime = '09:00',
  endTime = '10:30',
  location = null,
  isActive = true,
  visibility = DEFAULT_VISIBILITY,
}) {
  const stamp = new Date().toISOString()
  return {
    id: newId(),
    title: String(title || '').trim() || 'Class',
    category: COMMITMENT_CATEGORIES.some((c) => c.id === category) ? category : 'class',
    courseCode: typeof courseCode === 'string' && courseCode.trim() ? courseCode.trim() : null,
    dayOfWeek: Math.min(6, Math.max(0, Number(dayOfWeek) || 0)),
    startTime: normalizeClockTime(startTime, '09:00'),
    endTime: normalizeClockTime(endTime, '10:30'),
    location: typeof location === 'string' && location.trim() ? location.trim() : null,
    isActive: Boolean(isActive),
    visibility: ['private', 'busy_only', 'details'].includes(visibility) ? visibility : DEFAULT_VISIBILITY,
    createdAt: stamp,
    updatedAt: stamp,
    localOnly: true,
  }
}

export function normalizeRemoteCommitment(row) {
  return {
    id: String(row.id),
    title: row.title || 'Recurring item',
    category: COMMITMENT_CATEGORIES.some((c) => c.id === row.category) ? row.category : 'class',
    courseCode: row.course_code ? String(row.course_code).trim() : null,
    dayOfWeek: Math.min(6, Math.max(0, Number(row.day_of_week ?? 0))),
    startTime: normalizeClockTime(row.start_time, '09:00'),
    endTime: normalizeClockTime(row.end_time, '10:30'),
    location: row.location ? String(row.location).trim() : null,
    isActive: typeof row.is_active === 'boolean' ? row.is_active : row.active !== false,
    visibility: row.visibility ?? DEFAULT_VISIBILITY,
    createdAt: row.created_at ?? null,
    updatedAt: row.updated_at ?? null,
    localOnly: false,
  }
}

export function toRemoteCommitmentRow(item, userId) {
  return {
    id: isUuid(item.id) ? item.id : newId(),
    owner_id: userId,
    title: item.title,
    category: item.category || 'class',
    course_code: item.courseCode || null,
    day_of_week: Number(item.dayOfWeek) || 0,
    start_time: normalizeClockTime(item.startTime, '09:00'),
    end_time: normalizeClockTime(item.endTime, '10:30'),
    location: item.location || null,
    is_active: Boolean(item.isActive),
    visibility: item.visibility || DEFAULT_VISIBILITY,
    updated_at: item.updatedAt || new Date().toISOString(),
  }
}

export function getTodayCommitments(commitments, now = new Date()) {
  const todayDow = now.getDay()
  return commitments
    .filter((item) => item.isActive && Number(item.dayOfWeek) === todayDow)
    .sort((a, b) => a.startTime.localeCompare(b.startTime))
}

/* ---------- Today Plan & Cognitive Framing ---------- */

export function isCarriedOver(task, now = new Date()) {
  if (!task?.dueAt) return false
  const due = new Date(task.dueAt)
  return !Number.isNaN(due.getTime()) && due < startOfDay(now)
}

function todaySortTimestamp(task) {
  if (task.scheduledStart) {
    const sched = new Date(task.scheduledStart)
    if (!Number.isNaN(sched.getTime())) return sched.getTime()
  }
  if (task.hasTime && task.dueAt) {
    const due = new Date(task.dueAt)
    if (!Number.isNaN(due.getTime())) return due.getTime()
  }
  return null
}

function compareDueToday(a, b) {
  const aTs = todaySortTimestamp(a)
  const bTs = todaySortTimestamp(b)
  if (aTs !== null && bTs !== null && aTs !== bTs) return aTs - bTs
  if ((aTs !== null) !== (bTs !== null)) return aTs !== null ? -1 : 1
  if (a.certainty !== b.certainty) return a.certainty === 'maybe' ? 1 : -1
  return String(a.createdAt).localeCompare(String(b.createdAt))
}

/** Splits tasks into Today buckets and picks ONE Suggested Next Action. */
export function buildTodayPlan(tasks, now = new Date()) {
  const todayStart = startOfDay(now)
  const tomorrowStart = addDays(todayStart, 1)
  const dueToday = []
  const carried = []
  const anytime = []
  let upcomingCount = 0
  let doneToday = 0

  for (const task of tasks) {
    if (task.status === 'done') {
      if (task.completedAt && isSameDay(new Date(task.completedAt), now)) doneToday += 1
      continue
    }
    if (task.status === 'dropped') continue
    const sched = task.scheduledStart ? new Date(task.scheduledStart) : null
    const isScheduledToday =
      sched && !Number.isNaN(sched.getTime()) && sched >= todayStart && sched < tomorrowStart

    const due = task.dueAt ? new Date(task.dueAt) : null
    if (isScheduledToday) dueToday.push(task)
    else if (!due || Number.isNaN(due.getTime())) anytime.push(task)
    else if (due < todayStart) carried.push(task)
    else if (due < tomorrowStart) dueToday.push(task)
    else upcomingCount += 1
  }

  dueToday.sort(compareDueToday)
  carried.sort((a, b) => new Date(a.dueAt) - new Date(b.dueAt))
  anytime.sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)))

  const candidates = [...dueToday, ...carried, ...anytime]
  const suggested =
    candidates.find((task) => task.status === 'started') ??
    candidates.find((task) => task.certainty !== 'maybe') ??
    candidates[0] ??
    null

  const planned = [...dueToday, ...carried]
  if (suggested && !planned.includes(suggested)) planned.push(suggested)
  const plannedMinutes = planned.reduce(
    (sum, task) => sum + (Number(task.estimatedMinutes) || DEFAULT_ESTIMATE_MINUTES),
    0,
  )

  return {
    suggested,
    todayList: [...dueToday, ...carried].filter((task) => task !== suggested),
    anytimeList: anytime.filter((task) => task !== suggested),
    plannedMinutes,
    doneToday,
    upcomingCount,
  }
}

const STARTER_RULES = [
  [/\b(essay|paper|reflection|write|draft|thesis|journal)\b/i, 'Open the doc and jot 3 rough bullet points.'],
  [/\b(slides?|ppt|presentation|deck|pitch)\b/i, 'Make the title slide and outline 3 slide headings.'],
  [/\b(read|reading|chapter|article|module|book)\b/i, 'Read just the first 2 pages and note one idea.'],
  [/\b(review|study|exam|quiz|test|midterm|finals?|reviewer)\b/i, 'Skim your notes and list 3 things to review.'],
  [/\b(lab|experiment|code|coding|program|project|report)\b/i, 'Open the files and set up the first heading or section.'],
  [/\b(email|message|reply|call|ask|text)\b/i, 'Write the first two lines of the message.'],
  [/\b(pay|buy|submit|upload|send|print|enroll)\b/i, 'Gather what you need and do the very first click.'],
]

export function starterStepFor(title = '') {
  const rule = STARTER_RULES.find(([pattern]) => pattern.test(title))
  return rule ? rule[1] : 'Open it and do the smallest visible first step.'
}

/** "If–Then" transition cue anchored to the time of day (or next finishing class). */
export function implementationIntention(task, now = new Date(), todayCommitments = []) {
  const nowHHMM = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`
  const activeOrRecentClass = todayCommitments.find(
    (item) => item.startTime <= nowHHMM && item.endTime >= nowHHMM,
  )
  if (activeOrRecentClass) {
    return `If “${activeOrRecentClass.title}” wraps up, then I’ll open “${task.title}” for just ${STARTER_MINUTES} minutes.`
  }

  const hour = now.getHours()
  let cue = 'If I’ve settled in for the evening'
  if (hour < 11) cue = 'If I’ve finished my morning routine'
  else if (hour < 14) cue = 'If I’ve just finished lunch'
  else if (hour < 18) cue = 'If my current class or task wraps up'
  return `${cue}, then I’ll open “${task.title}” for just ${STARTER_MINUTES} minutes.`
}
