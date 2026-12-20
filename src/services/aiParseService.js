/**
 * Huddle — Client-side Messenger-to-JSON AI Parse Service (WBS 2.2.1).
 *
 * SECURITY.md & AGENTS.md boundaries:
 * - Posts only to Huddle's same-origin serverless proxy (`/api/parse`).
 * - Zero API keys in `VITE_*` variables or client bundles.
 * - Single explicit request per user action: NO retries, NO background polling loops.
 * - Friendly timeout and calm, plain-language error messages; never logs raw pasted chat text.
 */

import {
  applyCategoryHints,
  getTopCategoryHints,
  normalizeTaskCategory,
} from '../utils/categoryMemory'

export const AI_PARSE_ENDPOINT = '/api/parse'
export const AI_PARSE_MAX_CHARS = 6000
export const AI_PARSE_MAX_IMAGE_BASE64_CHARS = 2500000
export const AI_PARSE_ALLOWED_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp']
export const AI_PARSE_TIMEOUT_MS = 22000
export const AI_PARSE_IMAGE_TIMEOUT_MS = 28000

const DEFAULT_TIMEZONE = 'Asia/Manila'
const DEFAULT_ESTIMATED_MINUTES = 30

export class AiParseError extends Error {
  constructor(message, { code = 'PARSE_FAILED', status = null } = {}) {
    super(message)
    this.name = 'AiParseError'
    this.code = code
    this.status = status
  }
}

function detectBrowserTimezone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || DEFAULT_TIMEZONE
  } catch {
    return DEFAULT_TIMEZONE
  }
}

function normalizeReferenceDateInput(value) {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.toISOString()
  }
  if (typeof value === 'string' && value.trim()) {
    const parsed = new Date(value.trim())
    if (!Number.isNaN(parsed.getTime())) return parsed.toISOString()
  }
  return new Date().toISOString()
}

function sanitizeServerErrorMessage(rawMessage) {
  if (typeof rawMessage !== 'string') return ''
  const cleaned = rawMessage.replace(/\s+/g, ' ').trim()
  // Reject overly long or stack-trace-like strings so only plain-language messages surface.
  if (!cleaned || cleaned.length > 260 || cleaned.includes('at ') || cleaned.includes('https://')) {
    return ''
  }
  return cleaned
}

function mapHttpError(status, serverMessage) {
  const safeServerMsg = sanitizeServerErrorMessage(serverMessage)

  if (status === 400 || status === 422) {
    return new AiParseError(
      safeServerMsg || 'Huddle couldn’t extract tasks from that message. Try editing the text or using Quick Add.',
      { code: 'INVALID_INPUT', status },
    )
  }
  if (status === 404 || status === 405) {
    return new AiParseError(
      'AI parsing isn’t available in this environment right now. You can still add tasks with Quick Add.',
      { code: 'UNAVAILABLE', status },
    )
  }
  if (status === 413) {
    return new AiParseError(
      safeServerMsg ||
        `That pasted chat is a bit too long (over ${AI_PARSE_MAX_CHARS.toLocaleString()} characters). Try pasting a shorter chunk of messages.`,
      { code: 'TOO_LONG', status },
    )
  }
  if (status === 429) {
    return new AiParseError(
      safeServerMsg || 'Huddle’s free AI parser is taking a quick breather due to traffic. Try again in a moment, or use Quick Add.',
      { code: 'RATE_LIMITED', status },
    )
  }
  if (status === 503) {
    return new AiParseError(
      safeServerMsg || 'AI parsing isn’t configured on this server yet. You can still add tasks with Quick Add.',
      { code: 'UNCONFIGURED', status },
    )
  }
  if (status === 504) {
    return new AiParseError(
      safeServerMsg || 'The AI parser took too long to respond. Try pasting a shorter snippet or try again shortly.',
      { code: 'TIMEOUT', status },
    )
  }
  return new AiParseError(
    safeServerMsg || 'Huddle couldn’t reach the AI parser right now. Check your connection or add your task with Quick Add.',
    { code: 'SERVER_ERROR', status },
  )
}

function normalizeClientItem(item) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return null
  const title = typeof item.title === 'string' ? item.title.trim() : ''
  if (!title) return null

  const courseOrSubject =
    typeof item.course_or_subject === 'string' && item.course_or_subject.trim()
      ? item.course_or_subject.trim()
      : null

  const rawDue = typeof item.due_at_iso === 'string' ? item.due_at_iso.trim() : ''
  const dueAtIso = rawDue && !Number.isNaN(Date.parse(rawDue)) ? rawDue : null
  const dueIsFact = dueAtIso !== null && item.due_is_fact === true

  const parsedMinutes = Number(item.estimated_minutes)
  const hasValidMinutes = Number.isFinite(parsedMinutes) && parsedMinutes > 0
  const estimatedMinutes = hasValidMinutes ? Math.round(parsedMinutes) : DEFAULT_ESTIMATED_MINUTES
  const durationIsEstimate = hasValidMinutes && item.duration_is_estimate === false ? false : true

  const certainty = item.certainty === 'maybe' ? 'maybe' : 'confirmed'

  const starterStepText =
    typeof item.starter_step_text === 'string' && item.starter_step_text.trim()
      ? item.starter_step_text.trim()
      : `Open "${title}" and spend 15 minutes on the first small step`

  const subtasks = Array.isArray(item.subtasks)
    ? item.subtasks
        .filter((step) => typeof step === 'string' && step.trim().length > 0)
        .map((step) => step.trim())
    : []

  const notes = typeof item.notes === 'string' && item.notes.trim() ? item.notes.trim() : null
  const category = normalizeTaskCategory(item.category)
  const categoryIsEstimate = item.category_is_estimate !== false

  return applyCategoryHints({
    title,
    category,
    category_is_estimate: categoryIsEstimate,
    course_or_subject: courseOrSubject,
    due_at_iso: dueAtIso,
    due_is_fact: dueIsFact,
    estimated_minutes: estimatedMinutes,
    duration_is_estimate: durationIsEstimate,
    certainty,
    starter_step_text: starterStepText,
    subtasks,
    notes,
  })
}

const ALLOWED_COMMITMENT_CATEGORIES = new Set(['class', 'shift', 'org', 'other'])
const ALLOWED_DELIVERY_MODES = new Set(['in_person', 'online', 'hybrid', ''])
const ALLOWED_SOURCE_TYPES = new Set([
  'table',
  'grid_calendar',
  'poster_flyer',
  'chat_screenshot',
  'handwritten_note',
  'mixed',
  'text',
])

function normalizeHHMM(value) {
  if (typeof value !== 'string') return ''
  const match = value.trim().match(/^([01]?\d|2[0-3]):([0-5]\d)(?::[0-5]\d)?$/)
  if (!match) return ''
  return `${String(Number(match[1])).padStart(2, '0')}:${match[2]}`
}

function normalizeClientRecurringClass(entry) {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return null
  const courseCode = typeof entry.course_code === 'string' ? entry.course_code.trim() : ''
  const title =
    (typeof entry.title === 'string' ? entry.title.trim() : '') || courseCode
  if (!title) return null

  const rawCat = typeof entry.category === 'string' ? entry.category.trim().toLowerCase() : ''
  const category = ALLOWED_COMMITMENT_CATEGORIES.has(rawCat) ? rawCat : 'class'

  const rawDay = Number(entry.day_of_week)
  const dayOfWeek = Number.isInteger(rawDay) && rawDay >= 0 && rawDay <= 6 ? rawDay : 1

  const startTime = normalizeHHMM(entry.start_time)
  const endTime = normalizeHHMM(entry.end_time)
  if (!startTime || !endTime) return null

  const location = typeof entry.location === 'string' ? entry.location.trim() : ''
  const rawDelivery =
    typeof entry.delivery_mode === 'string' ? entry.delivery_mode.trim().toLowerCase() : ''
  const deliveryMode = ALLOWED_DELIVERY_MODES.has(rawDelivery) ? rawDelivery : ''

  return {
    course_code: courseCode,
    title,
    category,
    day_of_week: dayOfWeek,
    start_time: startTime,
    end_time: endTime,
    location,
    delivery_mode: deliveryMode,
    time_is_estimate: entry.time_is_estimate !== false,
  }
}

function normalizeClientPayload(payload) {
  const rawSourceType =
    typeof payload?.source_type === 'string' ? payload.source_type.trim().toLowerCase() : ''
  const sourceType = ALLOWED_SOURCE_TYPES.has(rawSourceType) ? rawSourceType : 'text'

  const items = Array.isArray(payload?.items)
    ? payload.items.map(normalizeClientItem).filter(Boolean)
    : []
  const recurringClasses = Array.isArray(payload?.recurring_classes)
    ? payload.recurring_classes.map(normalizeClientRecurringClass).filter(Boolean)
    : []
  const warnings = Array.isArray(payload?.warnings)
    ? payload.warnings
        .filter((warning) => typeof warning === 'string' && warning.trim().length > 0)
        .map((warning) => warning.trim())
    : []
  return {
    source_type: sourceType,
    items,
    recurring_classes: recurringClasses,
    warnings,
  }
}

/**
 * Sends pasted Messenger / announcement text and/or a resized screenshot image to
 * `POST /api/parse` and returns `{ items, warnings }` separating extracted facts from AI estimates.
 *
 * Accepts either `parseTextWithAi({ text?, image?, timezone?, referenceDate?, signal?, timeoutMs? })`
 * or `parseTextWithAi(text, { image?, timezone?, referenceDate?, signal?, timeoutMs? })`.
 */
export async function parseTextWithAi(input, options = {}) {
  const params =
    typeof input === 'string'
      ? { ...options, text: input }
      : { ...(input && typeof input === 'object' ? input : {}) }

  const rawText = typeof params.text === 'string' ? params.text : ''
  if (rawText.length > AI_PARSE_MAX_CHARS) {
    throw new AiParseError(
      `That pasted chat is a bit too long (over ${AI_PARSE_MAX_CHARS.toLocaleString()} characters). Try pasting a shorter chunk of messages.`,
      { code: 'TOO_LONG', status: 413 },
    )
  }

  const trimmedText = rawText.trim()

  let imagePayload = null
  if (params.image && typeof params.image === 'object') {
    const mimeType = typeof params.image.mimeType === 'string' ? params.image.mimeType.trim().toLowerCase() : ''
    const rawData = typeof params.image.data === 'string' ? params.image.data : typeof params.image.base64Data === 'string' ? params.image.base64Data : ''
    const cleanData = rawData.replace(/\s+/g, '')
    if (!AI_PARSE_ALLOWED_IMAGE_TYPES.includes(mimeType)) {
      throw new AiParseError(
        'Unsupported image format. Please choose a JPG, PNG, or WebP screenshot or photo.',
        { code: 'INVALID_IMAGE', status: 400 },
      )
    }
    if (!cleanData) {
      throw new AiParseError(
        'That screenshot appears empty. Please select another image.',
        { code: 'INVALID_IMAGE', status: 400 },
      )
    }
    if (cleanData.length > AI_PARSE_MAX_IMAGE_BASE64_CHARS) {
      throw new AiParseError(
        'That screenshot is too large even after resizing. Try cropping it or choosing a smaller image.',
        { code: 'TOO_LONG', status: 413 },
      )
    }
    imagePayload = {
      mimeType,
      data: cleanData,
    }
  }

  if (!trimmedText && !imagePayload) {
    throw new AiParseError(
      'Paste a message or attach a screenshot first so Huddle has something to extract.',
      { code: 'EMPTY_TEXT', status: 400 },
    )
  }

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new AiParseError(
      'You appear to be offline. AI extraction needs an internet connection, or you can use Quick Add right now.',
      { code: 'OFFLINE' },
    )
  }

  const timezone =
    typeof params.timezone === 'string' && params.timezone.trim()
      ? params.timezone.trim()
      : detectBrowserTimezone()
  const referenceDate = normalizeReferenceDateInput(params.referenceDate)
  const defaultTimeout = imagePayload ? AI_PARSE_IMAGE_TIMEOUT_MS : AI_PARSE_TIMEOUT_MS
  const timeoutMs =
    Number.isFinite(Number(params.timeoutMs)) && Number(params.timeoutMs) > 0
      ? Number(params.timeoutMs)
      : defaultTimeout

  const controller = new AbortController()
  let timedOut = false

  const externalSignal = params.signal
  const onExternalAbort = () => controller.abort()
  if (externalSignal) {
    if (externalSignal.aborted) {
      throw new AiParseError('Parsing was cancelled.', { code: 'CANCELLED' })
    }
    externalSignal.addEventListener('abort', onExternalAbort, { once: true })
  }

  const timeoutId = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, timeoutMs)

  const requestBody = {
    timezone,
    referenceDate,
  }
  if (trimmedText) requestBody.text = trimmedText
  if (imagePayload) requestBody.image = imagePayload

  const categoryHints = Array.isArray(params.userCategoryHints)
    ? params.userCategoryHints.slice(0, 20)
    : getTopCategoryHints(20)
  if (categoryHints.length > 0) {
    requestBody.userCategoryHints = categoryHints
  }

  let response
  try {
    response = await fetch(AI_PARSE_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(requestBody),
      signal: controller.signal,
    })
  } catch (err) {
    if (timedOut) {
      throw new AiParseError(
        'Parsing is taking longer than usual on this connection. Try a shorter message snippet, or add your task with Quick Add.',
        { code: 'TIMEOUT' },
      )
    }
    if (externalSignal?.aborted || err?.name === 'AbortError') {
      throw new AiParseError('Parsing was cancelled.', { code: 'CANCELLED' })
    }
    const isOfflineNow = typeof navigator !== 'undefined' && navigator.onLine === false
    throw new AiParseError(
      isOfflineNow
        ? 'Your connection dropped while contacting the AI parser. Reconnect to try again, or use Quick Add offline.'
        : 'Huddle couldn’t reach the AI parser right now. Check your connection or use Quick Add.',
      { code: isOfflineNow ? 'OFFLINE' : 'NETWORK_ERROR' },
    )
  } finally {
    clearTimeout(timeoutId)
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort)
    }
  }

  const contentType = (response.headers.get('content-type') || '').toLowerCase()
  const isJsonResponse = contentType.includes('application/json')

  let payload = null
  if (isJsonResponse) {
    try {
      payload = await response.json()
    } catch {
      payload = null
    }
  }

  if (!response.ok) {
    throw mapHttpError(response.status, payload?.error)
  }

  if (!isJsonResponse || !payload || typeof payload !== 'object') {
    throw new AiParseError(
      'AI parsing isn’t reachable in this preview mode right now. Run with Cloudflare Pages Functions enabled, or use Quick Add.',
      { code: 'UNAVAILABLE', status: response.status },
    )
  }

  return normalizeClientPayload(payload)
}
