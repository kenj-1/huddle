/**
 * Huddle — Non-blocking client-side Messenger Paste-to-JSON queue (WBS 2.2.1 & 2.2.3).
 *
 * Design & Privacy Guardrails (AGENTS.md & SECURITY.md):
 * - Non-blocking: users can paste text, tap "Extract Plan", and keep navigating Today, My Planner,
 *   or Hub while `POST /api/parse` completes in the background.
 * - Zero polling loops: pure Promise resolution + external store pub/sub (`useSyncExternalStore`).
 * - Refresh-safe: pending, errored, and ready review drafts (including user edits) persist in
 *   `localStorage` on this device only, and are wiped immediately once saved or discarded.
 * - Never logs raw pasted Messenger text or sends it anywhere other than Huddle's `/api/parse` proxy.
 */

import { AI_PARSE_MAX_CHARS, parseTextWithAi } from './aiParseService'
import { applyCategoryHints, normalizeTaskCategory } from '../utils/categoryMemory'
import { toDateInputValue, toTimeInputValue } from '../utils/dates'
import { normalizeShare } from '../utils/spaceModel'
import { readJSON, removeKey, STORAGE_KEYS, writeJSON } from '../utils/storage'
import { DEFAULT_ESTIMATE_MINUTES, ENDOWED_STEP_TITLE, newId } from '../utils/taskModel'

const MAX_DRAFTS = 5

const listeners = new Set()
const activeControllers = new Map()
// Strictly in-memory only — base64 images are NEVER persisted to localStorage.
const ephemeralImages = new Map()

let initialized = false
let draftsState = []
let cachedSnapshot = null

function makeSnippetPreview(text, { hasImage = false, maxLen = 54 } = {}) {
  const oneLine = String(text || '').replace(/\s+/g, ' ').trim()
  if (!oneLine) return hasImage ? 'Screenshot scan' : 'Pasted message'
  const prefix = hasImage ? 'Screenshot · ' : ''
  const avail = Math.max(16, maxLen - prefix.length)
  const body = oneLine.length > avail ? `${oneLine.slice(0, avail - 1)}…` : oneLine
  return `${prefix}${body}`
}

function normalizeEphemeralImage(image) {
  if (!image || typeof image !== 'object') return null
  const mimeType = typeof image.mimeType === 'string' ? image.mimeType.trim().toLowerCase() : ''
  const data =
    typeof image.data === 'string'
      ? image.data
      : typeof image.base64Data === 'string'
        ? image.base64Data
        : ''
  if (!mimeType || !data) return null
  return {
    mimeType,
    data,
    approxBytes: Number.isFinite(Number(image.approxBytes)) ? Math.round(Number(image.approxBytes)) : null,
  }
}

function splitDueIsoToInputs(dueAtIso) {
  if (typeof dueAtIso !== 'string' || !dueAtIso.trim()) {
    return { dateValue: '', timeValue: '' }
  }
  const trimmed = dueAtIso.trim()
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return { dateValue: trimmed, timeValue: '' }
  }
  const hasExplicitClock = /[T\s]\d{2}:\d{2}/.test(trimmed)
  const dateValue = toDateInputValue(trimmed)
  const timeValue = dateValue && hasExplicitClock ? toTimeInputValue(trimmed, true) : ''
  return { dateValue, timeValue }
}

function cleanSubtaskList(rawList) {
  if (!Array.isArray(rawList)) return []
  const loweredEndowed = ENDOWED_STEP_TITLE.toLowerCase()
  return rawList
    .map((entry) => (typeof entry === 'string' ? entry.trim() : ''))
    .filter((entry) => entry.length > 0 && entry.toLowerCase() !== loweredEndowed)
    .slice(0, 8)
}

export function toEditableReviewItem(rawItem, defaultMinutes = DEFAULT_ESTIMATE_MINUTES) {
  const hintedItem = rawItem?.categoryEdited ? rawItem : applyCategoryHints(rawItem || {})
  const title = typeof hintedItem?.title === 'string' ? hintedItem.title.trim() : ''
  const category = normalizeTaskCategory(hintedItem?.category)
  const initialCategory = normalizeTaskCategory(
    hintedItem?.initialCategory ?? rawItem?.initialCategory ?? category,
  )
  const categoryIsEstimate =
    typeof hintedItem?.categoryIsEstimate === 'boolean'
      ? hintedItem.categoryIsEstimate
      : hintedItem?.category_is_estimate !== false
  const course =
    typeof hintedItem?.course_or_subject === 'string' && hintedItem.course_or_subject.trim()
      ? hintedItem.course_or_subject.trim()
      : typeof hintedItem?.course === 'string' && hintedItem.course.trim()
        ? hintedItem.course.trim()
        : ''
  const hasIsoInput = 'dateValue' in (rawItem || {})
  const { dateValue, timeValue } = hasIsoInput
    ? {
        dateValue: typeof rawItem.dateValue === 'string' ? rawItem.dateValue : '',
        timeValue: typeof rawItem.timeValue === 'string' ? rawItem.timeValue : '',
      }
    : splitDueIsoToInputs(rawItem?.due_at_iso)

  const parsedMins = Number(rawItem?.estimated_minutes ?? rawItem?.estimatedMinutes)
  const estimatedMinutes =
    Number.isFinite(parsedMins) && parsedMins >= 5 && parsedMins <= 480
      ? Math.round(parsedMins)
      : Number(defaultMinutes) || DEFAULT_ESTIMATE_MINUTES

  const durationIsEstimate =
    typeof rawItem?.durationIsEstimate === 'boolean'
      ? rawItem.durationIsEstimate
      : rawItem?.duration_is_estimate !== false

  const dueIsFact =
    typeof rawItem?.dueIsFact === 'boolean'
      ? rawItem.dueIsFact
      : Boolean(dateValue) && rawItem?.due_is_fact === true

  const certainty = rawItem?.certainty === 'maybe' ? 'maybe' : 'confirmed'

  const starterStepText =
    typeof rawItem?.starterStepText === 'string'
      ? rawItem.starterStepText
      : typeof rawItem?.starter_step_text === 'string'
        ? rawItem.starter_step_text.trim()
        : ''

  const notes =
    typeof rawItem?.notes === 'string' ? rawItem.notes.trim() : ''

  const shareOverride = rawItem?.shareOverride ? normalizeShare(rawItem.shareOverride) : null

  return {
    id: typeof rawItem?.id === 'string' && rawItem.id ? rawItem.id : newId(),
    included: rawItem?.included !== false,
    title,
    titleEdited: Boolean(rawItem?.titleEdited),
    category,
    initialCategory,
    categoryIsEstimate,
    categoryEdited: Boolean(rawItem?.categoryEdited),
    course,
    courseIsFact:
      typeof rawItem?.courseIsFact === 'boolean' ? rawItem.courseIsFact : Boolean(course),
    courseEdited: Boolean(rawItem?.courseEdited),
    dateValue,
    timeValue,
    dueIsFact,
    dueEdited: Boolean(rawItem?.dueEdited),
    estimatedMinutes,
    durationIsEstimate,
    durationEdited: Boolean(rawItem?.durationEdited),
    certainty,
    certaintyEdited: Boolean(rawItem?.certaintyEdited),
    starterStepText,
    starterEdited: Boolean(rawItem?.starterEdited),
    subtasks: cleanSubtaskList(rawItem?.subtasks),
    subtasksEdited: Boolean(rawItem?.subtasksEdited),
    notes,
    shareOverride,
  }
}

export function toEditableRecurringClass(rawItem) {
  const courseCode =
    typeof rawItem?.courseCode === 'string'
      ? rawItem.courseCode.trim()
      : typeof rawItem?.course_code === 'string'
        ? rawItem.course_code.trim()
        : ''
  const title =
    (typeof rawItem?.title === 'string' ? rawItem.title.trim() : '') || courseCode
  if (!title) return null

  const validCats = new Set(['class', 'shift', 'org', 'other'])
  const rawCat = typeof rawItem?.category === 'string' ? rawItem.category.trim().toLowerCase() : ''
  const category = validCats.has(rawCat) ? rawCat : 'class'

  const rawDay = Number(rawItem?.dayOfWeek ?? rawItem?.day_of_week)
  const dayOfWeek = Number.isInteger(rawDay) && rawDay >= 0 && rawDay <= 6 ? rawDay : 1

  const startTime =
    typeof rawItem?.startTime === 'string'
      ? rawItem.startTime.trim()
      : typeof rawItem?.start_time === 'string'
        ? rawItem.start_time.trim()
        : '09:00'
  const endTime =
    typeof rawItem?.endTime === 'string'
      ? rawItem.endTime.trim()
      : typeof rawItem?.end_time === 'string'
        ? rawItem.end_time.trim()
        : '10:30'

  const location = typeof rawItem?.location === 'string' ? rawItem.location.trim() : ''
  const deliveryMode =
    typeof rawItem?.deliveryMode === 'string'
      ? rawItem.deliveryMode.trim()
      : typeof rawItem?.delivery_mode === 'string'
        ? rawItem.delivery_mode.trim()
        : ''

  const timeIsEstimate =
    typeof rawItem?.timeIsEstimate === 'boolean'
      ? rawItem.timeIsEstimate
      : rawItem?.time_is_estimate !== false

  return {
    id: typeof rawItem?.id === 'string' && rawItem.id ? rawItem.id : newId(),
    included: rawItem?.included !== false,
    courseCode,
    title,
    category,
    dayOfWeek,
    startTime,
    endTime,
    location,
    deliveryMode,
    timeIsEstimate,
    edited: Boolean(rawItem?.edited),
  }
}

function normalizeStoredDraft(raw) {
  if (!raw || typeof raw !== 'object' || !raw.id) return null
  const validStatuses = new Set(['parsing', 'ready', 'error'])
  const status = validStatuses.has(raw.status) ? raw.status : 'error'
  const sourceText =
    typeof raw.sourceText === 'string' ? raw.sourceText.slice(0, AI_PARSE_MAX_CHARS) : ''
  const items = Array.isArray(raw.items)
    ? raw.items.map((item) => toEditableReviewItem(item, raw.defaultMinutes)).filter(Boolean)
    : []
  const recurringClasses = Array.isArray(raw.recurringClasses)
    ? raw.recurringClasses.map(toEditableRecurringClass).filter(Boolean)
    : Array.isArray(raw.recurring_classes)
      ? raw.recurring_classes.map(toEditableRecurringClass).filter(Boolean)
      : []
  const sourceType =
    typeof raw.sourceType === 'string' && raw.sourceType.trim()
      ? raw.sourceType.trim()
      : typeof raw.source_type === 'string' && raw.source_type.trim()
        ? raw.source_type.trim()
        : 'text'
  const warnings = Array.isArray(raw.warnings)
    ? raw.warnings.filter((w) => typeof w === 'string' && w.trim()).map((w) => w.trim())
    : []
  const share = normalizeShare(raw.share || { visibility: 'private', sharedSpaceId: null })

  // If the page reloaded while a fetch was in-flight, transition cleanly to an actionable retry state.
  const isOrphanedParsing = status === 'parsing' && !activeControllers.has(String(raw.id))
  const hasImage = Boolean(raw.hasImage)
  const imageApproxBytes =
    Number.isFinite(Number(raw.imageApproxBytes)) && Number(raw.imageApproxBytes) > 0
      ? Math.round(Number(raw.imageApproxBytes))
      : null

  return {
    id: String(raw.id),
    status: isOrphanedParsing ? 'error' : status,
    sourceText,
    hasImage,
    imageApproxBytes,
    snippetPreview:
      typeof raw.snippetPreview === 'string' && raw.snippetPreview.trim()
        ? raw.snippetPreview.trim()
        : makeSnippetPreview(sourceText, { hasImage }),
    defaultMinutes: Number(raw.defaultMinutes) || DEFAULT_ESTIMATE_MINUTES,
    createdAt: raw.createdAt || new Date().toISOString(),
    updatedAt: raw.updatedAt || new Date().toISOString(),
    error: isOrphanedParsing
      ? hasImage
        ? 'Page refreshed before scanning finished. Re-select your screenshot to try again.'
        : 'Page refreshed before extraction finished. Tap Try again to resume.'
      : typeof raw.error === 'string'
        ? raw.error
        : null,
    errorCode: isOrphanedParsing
      ? 'INTERRUPTED'
      : typeof raw.errorCode === 'string'
        ? raw.errorCode
        : null,
    sourceType,
    warnings,
    share,
    items,
    recurringClasses,
  }
}

function buildSnapshot(drafts) {
  const parsingDrafts = drafts.filter((d) => d.status === 'parsing')
  const readyDrafts = drafts.filter((d) => d.status === 'ready')
  const errorDrafts = drafts.filter((d) => d.status === 'error')
  const primaryDraft = readyDrafts[0] ?? parsingDrafts[0] ?? errorDrafts[0] ?? null
  return {
    drafts,
    parsingDrafts,
    readyDrafts,
    errorDrafts,
    primaryDraft,
  }
}

function persistDrafts(nextDrafts) {
  draftsState = nextDrafts.slice(0, MAX_DRAFTS)
  cachedSnapshot = buildSnapshot(draftsState)
  if (draftsState.length === 0) {
    removeKey(STORAGE_KEYS.aiParseQueue)
  } else {
    writeJSON(STORAGE_KEYS.aiParseQueue, draftsState)
  }
  notifyListeners()
}

function notifyListeners() {
  for (const listener of listeners) {
    try {
      listener()
    } catch {
      /* Broken listener must never break the queue. */
    }
  }
}

function ensureInitialized() {
  if (initialized) return
  initialized = true
  const rawList = readJSON(STORAGE_KEYS.aiParseQueue, [])
  const loaded = Array.isArray(rawList)
    ? rawList.map(normalizeStoredDraft).filter(Boolean).slice(0, MAX_DRAFTS)
    : []
  const hadOrphaned =
    Array.isArray(rawList) &&
    rawList.some((entry) => entry?.status === 'parsing' && !activeControllers.has(String(entry.id)))
  draftsState = loaded
  cachedSnapshot = buildSnapshot(draftsState)
  if (hadOrphaned) {
    writeJSON(STORAGE_KEYS.aiParseQueue, draftsState)
  }

  if (typeof window !== 'undefined') {
    window.addEventListener('storage', (event) => {
      if (event.key !== STORAGE_KEYS.aiParseQueue) return
      const external = readJSON(STORAGE_KEYS.aiParseQueue, [])
      draftsState = Array.isArray(external)
        ? external.map(normalizeStoredDraft).filter(Boolean).slice(0, MAX_DRAFTS)
        : []
      cachedSnapshot = buildSnapshot(draftsState)
      notifyListeners()
    })
  }
}

export function getAiParseSnapshot() {
  ensureInitialized()
  return cachedSnapshot
}

export function getAiDraftById(draftId) {
  ensureInitialized()
  if (!draftId) return null
  return draftsState.find((d) => d.id === String(draftId)) ?? null
}

export function subscribeAiParseQueue(listener) {
  ensureInitialized()
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function runBackgroundParse(draftId, text, image, defaultMinutes) {
  const existingController = activeControllers.get(draftId)
  if (existingController) existingController.abort()

  const controller = new AbortController()
  activeControllers.set(draftId, controller)

  const normalizedImage = normalizeEphemeralImage(image)
  if (normalizedImage) {
    ephemeralImages.set(draftId, {
      mimeType: normalizedImage.mimeType,
      data: normalizedImage.data,
    })
  } else {
    ephemeralImages.delete(draftId)
  }

  const imageForRequest = ephemeralImages.get(draftId) ?? null

  parseTextWithAi({
    text,
    image: imageForRequest,
    signal: controller.signal,
  })
    .then((result) => {
      if (activeControllers.get(draftId) !== controller) return
      activeControllers.delete(draftId)
      // Always clear raw image data from memory once parsed.
      ephemeralImages.delete(draftId)
      const nowIso = new Date().toISOString()
      const reviewItems = result.items.map((item) => toEditableReviewItem(item, defaultMinutes))
      const reviewClasses = (result.recurring_classes || [])
        .map(toEditableRecurringClass)
        .filter(Boolean)
      const totalExtracted = reviewItems.length + reviewClasses.length
      const next = draftsState.map((draft) =>
        draft.id === draftId
          ? {
              ...draft,
              status: 'ready',
              sourceType: result.source_type || (draft.hasImage ? 'mixed' : 'text'),
              // Retain sourceText only when 0 items/classes were found so user can edit & retry;
              // drop raw chat text immediately once actionable entries are ready for review.
              sourceText: totalExtracted === 0 ? draft.sourceText : '',
              updatedAt: nowIso,
              error: null,
              errorCode: null,
              warnings: result.warnings,
              items: reviewItems,
              recurringClasses: reviewClasses,
            }
          : draft,
      )
      persistDrafts(next)
    })
    .catch((err) => {
      if (activeControllers.get(draftId) !== controller) return
      activeControllers.delete(draftId)
      // Clear ephemeral base64 copy from queue memory; SmartPasteSheet holds its own preview if user retries.
      ephemeralImages.delete(draftId)
      if (controller.signal.aborted || err?.code === 'CANCELLED') return
      const nowIso = new Date().toISOString()
      const message =
        err?.message ||
        'Huddle couldn’t extract tasks from that message right now. Try again or use Quick Add.'
      const next = draftsState.map((draft) =>
        draft.id === draftId
          ? {
              ...draft,
              status: 'error',
              updatedAt: nowIso,
              error: message,
              errorCode: err?.code || 'PARSE_FAILED',
            }
          : draft,
      )
      persistDrafts(next)
    })
}

/**
 * Enqueues a non-blocking AI extraction job and starts `POST /api/parse` in the background.
 * Image data is kept strictly in memory while parsing and never written to `localStorage`.
 * Returns the created `draftId`.
 */
export function startAiParse({ text = '', image = null, defaultMinutes = DEFAULT_ESTIMATE_MINUTES } = {}) {
  ensureInitialized()
  const rawText = typeof text === 'string' ? text : ''
  const trimmed = rawText.trim()
  const normalizedImage = normalizeEphemeralImage(image)
  const hasImage = Boolean(normalizedImage)
  const nowIso = new Date().toISOString()
  const id = newId()

  // Replace stale errored drafts when starting a fresh parse so old errors don't linger in the banner.
  const keptDrafts = draftsState.filter((d) => d.status !== 'error')

  const draft = {
    id,
    status: 'parsing',
    sourceText: trimmed.slice(0, AI_PARSE_MAX_CHARS),
    hasImage,
    imageApproxBytes: normalizedImage?.approxBytes ?? null,
    snippetPreview: makeSnippetPreview(trimmed, { hasImage }),
    defaultMinutes: Number(defaultMinutes) || DEFAULT_ESTIMATE_MINUTES,
    createdAt: nowIso,
    updatedAt: nowIso,
    error: null,
    errorCode: null,
    sourceType: hasImage ? 'mixed' : 'text',
    warnings: [],
    share: { visibility: 'private', sharedSpaceId: null },
    items: [],
    recurringClasses: [],
  }

  removeKey(STORAGE_KEYS.smartPasteDraft)
  persistDrafts([draft, ...keptDrafts])
  runBackgroundParse(id, rawText, normalizedImage, draft.defaultMinutes)
  return id
}

/**
 * Explicitly retries an existing draft (optionally with updated pasted text and/or screenshot).
 */
export function retryAiParse(draftId, { text, image = null, defaultMinutes } = {}) {
  ensureInitialized()
  const existing = draftsState.find((d) => d.id === String(draftId))
  if (!existing) {
    return startAiParse({ text, image, defaultMinutes })
  }

  const nextText = typeof text === 'string' ? text : existing.sourceText
  const trimmed = String(nextText || '').trim()
  const normalizedImage = normalizeEphemeralImage(image)
  const hasImage = Boolean(normalizedImage)
  const mins = Number(defaultMinutes) || existing.defaultMinutes || DEFAULT_ESTIMATE_MINUTES
  const nowIso = new Date().toISOString()

  const updatedDraft = {
    ...existing,
    status: 'parsing',
    sourceText: trimmed.slice(0, AI_PARSE_MAX_CHARS),
    hasImage,
    imageApproxBytes: normalizedImage?.approxBytes ?? null,
    snippetPreview: makeSnippetPreview(trimmed, { hasImage }),
    defaultMinutes: mins,
    updatedAt: nowIso,
    error: null,
    errorCode: null,
  }

  removeKey(STORAGE_KEYS.smartPasteDraft)
  persistDrafts(draftsState.map((d) => (d.id === existing.id ? updatedDraft : d)))
  runBackgroundParse(existing.id, nextText, normalizedImage, mins)
  return existing.id
}

/**
 * Cancels an in-flight parse request and removes the draft, returning its preserved `sourceText`
 * so `SmartPasteSheet` can put the user's text right back into the input box.
 */
export function cancelAiParse(draftId) {
  ensureInitialized()
  const id = String(draftId || '')
  const existing = draftsState.find((d) => d.id === id)
  const controller = activeControllers.get(id)
  if (controller) {
    activeControllers.delete(id)
    controller.abort()
  }
  ephemeralImages.delete(id)
  const preservedText = existing?.sourceText || ''
  if (preservedText) {
    writeJSON(STORAGE_KEYS.smartPasteDraft, preservedText)
  }
  persistDrafts(draftsState.filter((d) => d.id !== id))
  return preservedText
}

/**
 * Updates editable review items or share visibility on a ready draft and persists to `localStorage`.
 */
export function updateAiDraft(draftId, patchOrUpdater) {
  ensureInitialized()
  const id = String(draftId || '')
  const target = draftsState.find((d) => d.id === id)
  if (!target) return null

  const patch =
    typeof patchOrUpdater === 'function' ? patchOrUpdater(target) : patchOrUpdater
  if (!patch || typeof patch !== 'object') return target

  const updated = {
    ...target,
    ...patch,
    share: patch.share ? normalizeShare(patch.share) : target.share,
    updatedAt: new Date().toISOString(),
  }
  persistDrafts(draftsState.map((d) => (d.id === id ? updated : d)))
  return updated
}

/**
 * Removes a draft from the queue and clears it from `localStorage`.
 * Returns the removed draft snapshot so callers can offer a 5-second Undo restore.
 */
export function removeAiDraft(draftId) {
  ensureInitialized()
  const id = String(draftId || '')
  const controller = activeControllers.get(id)
  if (controller) {
    activeControllers.delete(id)
    controller.abort()
  }
  ephemeralImages.delete(id)
  const removed = draftsState.find((d) => d.id === id) ?? null
  if (removed) {
    persistDrafts(draftsState.filter((d) => d.id !== id))
  }
  return removed
}

/**
 * Restores a previously removed ready draft snapshot (used by 5-second Undo after Save or Discard).
 */
export function restoreAiDraft(draftSnapshot) {
  ensureInitialized()
  const normalized = normalizeStoredDraft(draftSnapshot)
  if (!normalized) return null
  const withoutDuplicate = draftsState.filter((d) => d.id !== normalized.id)
  persistDrafts([normalized, ...withoutDuplicate])
  return normalized
}
