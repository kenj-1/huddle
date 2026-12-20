/**
 * Offline natural-language & Bisaya / Tagalog / Taglish date + time-range extraction
 * for Quick Add (runs 100% in the browser with zero network or AI calls).
 *
 * Examples:
 *   parseQuickAdd('Submit lab report by Fri 5pm')
 *     → { cleanTitle: 'Submit lab report', parsedDate: Date(Fri 17:00), matchedText: 'Fri 5pm', hasTime: true, estimatedMinutes: null }
 *
 *   parseQuickAdd('mag gym ko ugma sa alas 7-8am')
 *     → { cleanTitle: 'mag gym ko', parsedDate: Date(Tomorrow 07:00), matchedText: 'ugma sa alas 7-8am', hasTime: true, estimatedMinutes: 60 }
 */
import * as chrono from 'chrono-node/en'

const MIN_DURATION_MINUTES = 5
const MAX_DURATION_MINUTES = 480

// Connector words left dangling once the date/time phrase is removed ("Submit essay due by", "mag gym ko sa").
const TRAILING_CONNECTOR =
  /(?:^|\s)(?:by|on|at|due|before|until|till|til|for|from|this|next|in|sa\s+alas|ng\s+alas|nang\s+alas|alas|sa|ng|nang|karong|ngayong|inig|ig|@)\s*$/i
const LEADING_CONNECTOR =
  /^\s*(?:sa\s+alas|ng\s+alas|alas)\b\s*/i
const LEADING_PUNCTUATION = /^[\s,;:.\-–—]+/
const TRAILING_PUNCTUATION = /[\s,;:\-–—]+$/

const WEEKDAY_MAP = {
  lunes: 'Monday',
  martes: 'Tuesday',
  miyerkules: 'Wednesday',
  mierkules: 'Wednesday',
  huwebes: 'Thursday',
  jueves: 'Thursday',
  biyernes: 'Friday',
  byernes: 'Friday',
  viernes: 'Friday',
  sabado: 'Saturday',
  domingo: 'Sunday',
  linggo: 'Sunday',
}

const WEEKDAY_PATTERN =
  'lunes|martes|miyerkules|mierkules|huwebes|jueves|biyernes|byernes|viernes|sabado|domingo'

const MERIDIEM_PHRASE =
  '(?:a\\.?m\\.?|p\\.?m\\.?|(?:(?:ng|sa)\\s+)?(?:umaga|buntag|tanghali|udto|hapon|gabi|gabii))'

const TIME_RANGE_REGEX = new RegExp(
  `(?:^|(?<=[\\s,;(@]))` +
    `(?<prefix>(?:(?:sa|ng|nang)\\s+alas|alas|sa|ng|nang|at|from)\\s+)?` +
    `(?<h1>\\d{1,2})(?::(?<m1>[0-5]\\d))?\\s*(?<mer1>${MERIDIEM_PHRASE})?` +
    `\\s*(?:-|–|—|\\bto\\b|\\bhanggang\\b|\\bkutob\\b)\\s*` +
    `(?<h2>\\d{1,2})(?::(?<m2>[0-5]\\d))?\\s*(?<mer2>${MERIDIEM_PHRASE})?` +
    `(?=$|[\\s,;.)!?])`,
  'gi',
)

const ALAS_SINGLE_TIME_REGEX = new RegExp(
  `\\b(?:(?:sa|ng|nang)\\s+)?alas\\s+(?<h>\\d{1,2})(?::(?<m>[0-5]\\d))?(?:\\s*(?<mer>${MERIDIEM_PHRASE}))?(?=$|[\\s,;.)!?])`,
  'gi',
)

const LOCAL_MERIDIEM_TIME_REGEX = new RegExp(
  `(?:\\b(?:sa|ng|nang)\\s+)?\\b(?<h>\\d{1,2})(?::(?<m>[0-5]\\d))?\\s*(?<mer>(?:(?:ng|sa)\\s+)(?:umaga|buntag|tanghali|udto|hapon|gabi|gabii)|\\b(?:buntag|udto|hapon|gabii))(?=$|[\\s,;.)!?])`,
  'gi',
)

const SA_BEFORE_AMPM_REGEX =
  /\b(?:sa|ng|nang)\s+(?=\d{1,2}(?::[0-5]\d)?\s*(?:a\.?m\.?|p\.?m\.?)(?=$|[\s,;.)!?]))/gi

function collapseSpaces(value) {
  return value.replace(/\s+/g, ' ').trim()
}

function stripTrailingConnectors(value) {
  let result = value
  for (let i = 0; i < 4; i += 1) {
    const next = result.replace(TRAILING_CONNECTOR, '')
    if (next === result) break
    result = next
  }
  return result
}

function classifyMeridiem(rawMer) {
  if (!rawMer) return null
  const clean = rawMer.toLowerCase().replace(/\./g, '').replace(/\s+/g, ' ').trim()
  if (!clean) return null
  if (clean === 'am' || clean.endsWith('umaga') || clean.endsWith('buntag')) return 'am'
  if (clean.endsWith('tanghali') || clean.endsWith('udto')) return 'noon'
  if (clean.endsWith('gabi') || clean.endsWith('gabii')) return 'evening'
  if (clean === 'pm' || clean.endsWith('hapon')) return 'pm'
  return null
}

function to24Hour(hour, merKind) {
  if (hour >= 13 || !merKind) return hour
  if (merKind === 'am') return hour === 12 ? 0 : hour
  if (merKind === 'evening') return hour === 12 ? 0 : hour + 12
  // 'pm' or 'noon'
  return hour === 12 ? 12 : hour + 12
}

function formatNormalizedClock(totalMinutes, includeAmPm = true) {
  const minsInDay = ((totalMinutes % 1440) + 1440) % 1440
  const hour24 = Math.floor(minsInDay / 60)
  const min = minsInDay % 60
  const mm = String(min).padStart(2, '0')
  if (!includeAmPm) {
    return `${hour24}:${mm}`
  }
  const suffix = hour24 >= 12 ? 'pm' : 'am'
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12
  return `${hour12}:${mm} ${suffix}`
}

function mapTimeOfDayWord(raw) {
  const clean = raw.toLowerCase()
  if (clean.includes('umaga') || clean.includes('buntag')) return 'morning'
  if (clean.includes('hapon') || clean.includes('tanghali') || clean.includes('udto')) {
    return 'afternoon'
  }
  return 'evening'
}

/**
 * Applies a regex replacement pass to `{ text, origins }` while preserving character-exact
 * `{ start, end }` origin coordinates back into the original user input.
 */
function runMappedPass(state, regex, replacer) {
  const { text, origins } = state
  regex.lastIndex = 0
  let cursor = 0
  let nextText = ''
  const nextOrigins = []
  let changed = false

  for (const match of text.matchAll(regex)) {
    const full = match[0]
    const start = match.index ?? 0
    const end = start + full.length
    if (end <= start) continue

    const replacement = replacer(match, start, end, text, origins)
    if (typeof replacement !== 'string' || replacement === full) continue
    const safeRep = replacement.length > 0 ? replacement : ' '

    if (start > cursor) {
      nextText += text.slice(cursor, start)
      for (let i = cursor; i < start; i += 1) nextOrigins.push(origins[i])
    }

    const origSpanStart = origins[start].start
    const origSpanEnd = origins[end - 1].end
    nextText += safeRep
    for (let i = 0; i < safeRep.length; i += 1) {
      nextOrigins.push({ start: origSpanStart, end: origSpanEnd })
    }

    cursor = end
    changed = true
  }

  if (!changed) return state
  if (cursor < text.length) {
    nextText += text.slice(cursor)
    for (let i = cursor; i < text.length; i += 1) nextOrigins.push(origins[i])
  }
  return { text: nextText, origins: nextOrigins }
}

function normalizeForChrono(sourceText) {
  let state = {
    text: sourceText,
    origins: Array.from({ length: sourceText.length }, (_, i) => ({
      start: i,
      end: i + 1,
    })),
  }

  const detectedRanges = []

  // Pass 1: Time ranges (e.g. `sa alas 7-8am`, `7am-8am`, `2-3:30pm`, `7:30-9am`, `6-8 ng gabi`).
  state = runMappedPass(state, TIME_RANGE_REGEX, (match, start, end, working, origins) => {
    const groups = match.groups || {}
    const h1 = Number(groups.h1)
    const h2 = Number(groups.h2)
    const min1 = groups.m1 !== undefined ? Number(groups.m1) : 0
    const min2 = groups.m2 !== undefined ? Number(groups.m2) : 0
    if (h1 > 23 || h2 > 23 || min1 > 59 || min2 > 59) return null

    // Skip ISO-like date chains such as `2026-12-20`.
    if (working[end] === '-') return null

    const prefix = groups.prefix || ''
    const mer1Kind = classifyMeridiem(groups.mer1)
    const mer2Kind = classifyMeridiem(groups.mer2)
    const hasExplicitClockCue = Boolean(
      mer1Kind ||
        mer2Kind ||
        groups.m1 !== undefined ||
        groups.m2 !== undefined ||
        /\b(?:alas|at)\b/i.test(prefix),
    )
    if (!hasExplicitClockCue) return null
    if ((h1 === 0 && mer1Kind) || (h2 === 0 && mer2Kind)) return null

    const effMer2 = mer2Kind || mer1Kind
    const effMer1 = mer1Kind || mer2Kind
    const isExplicit24h = h1 >= 13 || h2 >= 13
    const hasMeridiemOr24h = Boolean(effMer1 || effMer2 || isExplicit24h)

    let startTotal = to24Hour(h1, effMer1) * 60 + min1
    let endTotal = to24Hour(h2, effMer2) * 60 + min2

    // Handle ranges crossing noon when first meridiem was omitted (e.g. `11-1pm`, `10-12pm`).
    if (
      !mer1Kind &&
      !isExplicit24h &&
      (effMer2 === 'pm' || effMer2 === 'noon' || effMer2 === 'evening') &&
      endTotal <= startTotal
    ) {
      const amStart = to24Hour(h1, 'am') * 60 + min1
      if (endTotal > amStart && endTotal - amStart <= 720) {
        startTotal = amStart
      }
    }

    if (endTotal <= startTotal) {
      endTotal += 1440
    }

    const rawDiff = endTotal - startTotal
    const estimatedMinutes = Math.min(
      MAX_DURATION_MINUTES,
      Math.max(MIN_DURATION_MINUTES, rawDiff),
    )

    const origSpanStart = origins[start].start
    const origSpanEnd = origins[end - 1].end
    detectedRanges.push({
      origStart: origSpanStart,
      origEnd: origSpanEnd,
      estimatedMinutes,
    })

    const clockText = hasMeridiemOr24h
      ? formatNormalizedClock(startTotal, true)
      : `${h1}:${String(min1).padStart(2, '0')}`
    return `at ${clockText}`
  })

  // Pass 2A: Single `alas` / `sa alas` times (e.g. `sa alas 7 sa buntag`, `alas 3pm`, `sa alas 8`).
  state = runMappedPass(state, ALAS_SINGLE_TIME_REGEX, (match) => {
    const groups = match.groups || {}
    const h = Number(groups.h)
    const min = groups.m !== undefined ? Number(groups.m) : 0
    if (h > 23 || min > 59) return null
    const merKind = classifyMeridiem(groups.mer)
    if (h === 0 && merKind) return null
    if (merKind || h >= 13) {
      return `at ${formatNormalizedClock(to24Hour(h, merKind) * 60 + min, true)}`
    }
    return `at ${h}:${String(min).padStart(2, '0')}`
  })

  // Pass 2B: Clock number + Tagalog/Bisaya time-of-day without `alas` (`6 ng gabi`, `7 sa buntag`).
  state = runMappedPass(state, LOCAL_MERIDIEM_TIME_REGEX, (match) => {
    const groups = match.groups || {}
    const h = Number(groups.h)
    const min = groups.m !== undefined ? Number(groups.m) : 0
    const merKind = classifyMeridiem(groups.mer)
    if (!merKind || h > 23 || min > 59 || (h === 0 && merKind)) return null
    return `at ${formatNormalizedClock(to24Hour(h, merKind) * 60 + min, true)}`
  })

  // Pass 2C: `sa 7am` / `ng 5pm` -> `at 7am` / `at 5pm`.
  state = runMappedPass(state, SA_BEFORE_AMPM_REGEX, () => 'at ')

  // Pass 3: Multi-word & single-word Bisaya / Tagalog / Taglish date & weekday phrases.
  const dateRules = [
    [/(?:\b(?:sa|inig|ig)\s+)?\bsunod\s+(?:nga\s+)?semana\b/gi, () => 'next week'],
    [/(?:\bsa\s+)?\b(?:susunod|sunod)\s+(?:na\s+)?linggo\b/gi, () => 'next week'],
    [/\b(?:karong\s+semanaha|ngayong\s+linggo)\b/gi, () => 'this week'],
    [/\b(?:karong\s+adlawa|ngayong\s+araw|ngayon\s+araw)\b/gi, () => 'today'],
    [/\b(?:karong|ngayong|mamayang)\s+(?:gabii|gabi)\b/gi, () => 'tonight'],
    [/\b(?:karong|ngayong|mamayang)\s+(?:buntag|umaga)\b/gi, () => 'this morning'],
    [/\b(?:karong|ngayong|mamayang)\s+hapon\b/gi, () => 'this afternoon'],
    [
      /(?:\b(?:sa|inig|ig)\s+)?\b(?:ugma|bukas)\s+(?:ng|sa)\s+(umaga|buntag|tanghali|udto|hapon|gabi|gabii)\b/gi,
      (m) => `tomorrow ${mapTimeOfDayWord(m[1])}`,
    ],
    [/(?:\b(?:sa|inig|ig)\s+)?\b(?:ugma|bukas)\b/gi, () => 'tomorrow'],
    [/(?:\b(?:sa|inig|ig)\s+)?\bsamakalawa\b/gi, () => 'in 2 days'],
    [
      new RegExp(
        `\\b(?:sunod(?:\\s+nga)?|susunod\\s+na)\\s+(${WEEKDAY_PATTERN}|linggo)(?:\\s+(?:ng|sa)\\s+(umaga|buntag|hapon|gabi|gabii))?\\b`,
        'gi',
      ),
      (m) => {
        const day = WEEKDAY_MAP[m[1].toLowerCase()]
        return m[2] ? `next ${day} ${mapTimeOfDayWord(m[2])}` : `next ${day}`
      },
    ],
    [
      new RegExp(
        `\\b(?:karong|ngayong)\\s+(${WEEKDAY_PATTERN})(?:\\s+(?:ng|sa)\\s+(umaga|buntag|hapon|gabi|gabii))?\\b`,
        'gi',
      ),
      (m) => {
        const day = WEEKDAY_MAP[m[1].toLowerCase()]
        return m[2] ? `this ${day} ${mapTimeOfDayWord(m[2])}` : `this ${day}`
      },
    ],
    [
      new RegExp(
        `\\b(?:sa|inig|ig)\\s+(${WEEKDAY_PATTERN}|linggo)(?:\\s+(?:ng|sa)\\s+(umaga|buntag|hapon|gabi|gabii))?\\b`,
        'gi',
      ),
      (m) => {
        const day = WEEKDAY_MAP[m[1].toLowerCase()]
        return m[2] ? `on ${day} ${mapTimeOfDayWord(m[2])}` : `on ${day}`
      },
    ],
    [
      new RegExp(
        `\\b(${WEEKDAY_PATTERN})(?:\\s+(?:ng|sa)\\s+(umaga|buntag|hapon|gabi|gabii))?\\b`,
        'gi',
      ),
      (m) => {
        const day = WEEKDAY_MAP[m[1].toLowerCase()]
        return m[2] ? `${day} ${mapTimeOfDayWord(m[2])}` : day
      },
    ],
    [/\b(?:mamaya|karon)\b/gi, () => 'today'],
  ]

  for (const [pattern, replacer] of dateRules) {
    state = runMappedPass(state, pattern, replacer)
  }

  return {
    normalizedText: state.text,
    origins: state.origins,
    detectedRanges,
  }
}

function mapMatchToOriginalSpan(result, origins, sourceText) {
  const normStart = result.index
  const normEnd = result.index + result.text.length
  const origStart = origins[normStart]?.start ?? 0
  const origEnd = origins[Math.max(normStart, normEnd - 1)]?.end ?? sourceText.length
  return {
    origStart,
    origEnd,
    origText: sourceText.slice(origStart, origEnd).trim(),
  }
}

function hasExplicitDay(component) {
  return Boolean(
    component &&
      (component.isCertain('day') ||
        component.isCertain('weekday') ||
        component.isCertain('month')),
  )
}

function removeSpansFromTitle(sourceText, spans) {
  const ordered = [...spans].sort((a, b) => a.origStart - b.origStart)
  const parts = []
  let cursor = 0

  for (const span of ordered) {
    const rawSegment = sourceText.slice(cursor, span.origStart)
    const cleanedSegment = stripTrailingConnectors(rawSegment)
    if (cleanedSegment.trim()) parts.push(cleanedSegment.trim())
    cursor = span.origEnd
  }

  const tail = sourceText
    .slice(cursor)
    .replace(LEADING_PUNCTUATION, '')
    .replace(LEADING_CONNECTOR, '')
  if (tail.trim()) parts.push(tail.trim())

  return collapseSpaces(parts.join(' '))
    .replace(TRAILING_PUNCTUATION, '')
    .replace(LEADING_PUNCTUATION, '')
}

/**
 * @param {string} input Raw Quick Add text.
 * @param {{ referenceDate?: Date, ignoredText?: string[] }} [options]
 *   ignoredText: phrases the user dismissed via the date chip (case-insensitive).
 * @returns {{
 *   cleanTitle: string,
 *   parsedDate: Date|null,
 *   matchedText: string|null,
 *   hasTime: boolean,
 *   estimatedMinutes: number|null,
 * }}
 */
export function parseQuickAdd(input, options = {}) {
  const { referenceDate = new Date(), ignoredText = [] } = options
  const text = collapseSpaces(typeof input === 'string' ? input : '')
  const noDate = {
    cleanTitle: text,
    parsedDate: null,
    matchedText: null,
    hasTime: false,
    estimatedMinutes: null,
  }
  if (!text) return noDate

  const ignored = new Set(ignoredText.map((phrase) => String(phrase).trim().toLowerCase()))
  const { normalizedText, origins, detectedRanges } = normalizeForChrono(text)

  let results
  try {
    results = chrono.parse(normalizedText, referenceDate, { forwardDate: true })
  } catch {
    return noDate
  }

  const candidates = results
    .map((result) => ({
      result,
      span: mapMatchToOriginalSpan(result, origins, text),
    }))
    .filter(
      ({ result, span }) =>
        !ignored.has(span.origText.toLowerCase()) &&
        !ignored.has(result.text.trim().toLowerCase()),
    )

  if (candidates.length === 0) return noDate

  const primary = candidates[0]
  const activeSpans = [primary.span]
  let hasTime = primary.result.start.isCertain('hour')
  const parsedDate = primary.result.start.date()

  // If date and time sit on opposite ends of the phrase ("Ugma mag gym ko sa alas 7-8am"),
  // merge the complementary date-only and time-only matches cleanly.
  if (candidates.length > 1) {
    const primaryHasDay = hasExplicitDay(primary.result.start)
    if (primaryHasDay && !hasTime) {
      const timePartner = candidates
        .slice(1)
        .find(({ result }) => result.start.isCertain('hour') && !hasExplicitDay(result.start))
      if (timePartner) {
        const partnerDate = timePartner.result.start.date()
        parsedDate.setHours(partnerDate.getHours(), partnerDate.getMinutes(), 0, 0)
        hasTime = true
        activeSpans.push(timePartner.span)
      }
    } else if (hasTime && !primaryHasDay) {
      const dayPartner = candidates
        .slice(1)
        .find(({ result }) => hasExplicitDay(result.start) && !result.start.isCertain('hour'))
      if (dayPartner) {
        const dayDate = dayPartner.result.start.date()
        parsedDate.setFullYear(dayDate.getFullYear(), dayDate.getMonth(), dayDate.getDate())
        activeSpans.push(dayPartner.span)
      }
    }
  }

  if (!hasTime) {
    parsedDate.setHours(0, 0, 0, 0) // date-only → local start of day
  }

  // Match any detected time-range duration overlapping the active matched span(s).
  const matchedRange = detectedRanges.find((range) =>
    activeSpans.some(
      (span) => range.origStart < span.origEnd && range.origEnd > span.origStart,
    ),
  )
  const estimatedMinutes = matchedRange ? matchedRange.estimatedMinutes : null

  const cleanTitle = removeSpansFromTitle(text, activeSpans)
  const matchedText = activeSpans.map((s) => s.origText).join(' ')
  if (ignored.has(matchedText.toLowerCase())) {
    return noDate
  }

  return {
    // Title is the only required field: if the text was *only* a date ("tomorrow"), keep it as the title.
    cleanTitle: cleanTitle || text,
    parsedDate,
    matchedText,
    hasTime,
    estimatedMinutes,
  }
}

export const parseQuickAddText = parseQuickAdd
