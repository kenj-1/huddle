/**
 * Offline natural-language date extraction for Quick Add (runs 100% in the browser).
 *
 * parseQuickAdd('Submit lab report by Fri 5pm')
 *   → { cleanTitle: 'Submit lab report', parsedDate: Date(Fri 17:00), matchedText: 'Fri 5pm', hasTime: true }
 */
import * as chrono from 'chrono-node/en'

// Connector words left dangling once the date phrase is removed ("Submit essay due by").
const TRAILING_CONNECTOR = /(?:^|\s)(?:by|on|at|due|before|until|till|til|for|from|this|next|in|@)\s*$/i
const LEADING_PUNCTUATION = /^[\s,;:.\-–—]+/
const TRAILING_PUNCTUATION = /[\s,;:\-–—]+$/

function collapseSpaces(value) {
  return value.replace(/\s+/g, ' ').trim()
}

function stripTrailingConnectors(value) {
  let result = value
  for (let i = 0; i < 3; i += 1) {
    const next = result.replace(TRAILING_CONNECTOR, '')
    if (next === result) break
    result = next
  }
  return result
}

/**
 * @param {string} input Raw Quick Add text.
 * @param {{ referenceDate?: Date, ignoredText?: string[] }} [options]
 *   ignoredText: phrases the user dismissed via the date chip (case-insensitive).
 * @returns {{ cleanTitle: string, parsedDate: Date|null, matchedText: string|null, hasTime: boolean }}
 */
export function parseQuickAdd(input, options = {}) {
  const { referenceDate = new Date(), ignoredText = [] } = options
  const text = collapseSpaces(typeof input === 'string' ? input : '')
  const noDate = { cleanTitle: text, parsedDate: null, matchedText: null, hasTime: false }
  if (!text) return noDate

  const ignored = new Set(ignoredText.map((phrase) => String(phrase).trim().toLowerCase()))

  let results
  try {
    results = chrono.parse(text, referenceDate, { forwardDate: true })
  } catch {
    return noDate
  }

  const match = results.find((result) => !ignored.has(result.text.trim().toLowerCase()))
  if (!match) return noDate

  const before = stripTrailingConnectors(text.slice(0, match.index))
  const after = text.slice(match.index + match.text.length).replace(LEADING_PUNCTUATION, '')
  const cleanTitle = collapseSpaces(`${before} ${after}`)
    .replace(TRAILING_PUNCTUATION, '')
    .replace(LEADING_PUNCTUATION, '')

  const hasTime = match.start.isCertain('hour')
  const parsedDate = match.start.date()
  if (!hasTime) parsedDate.setHours(0, 0, 0, 0) // date-only → local start of day

  return {
    // Title is the only required field: if the text was *only* a date ("tomorrow"), keep it as the title.
    cleanTitle: cleanTitle || text,
    parsedDate,
    matchedText: match.text,
    hasTime,
  }
}
