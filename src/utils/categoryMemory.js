/**
 * Huddle — Lightweight local activity category metadata & user-correction memory.
 *
 * Guardrails (AGENTS.md & SECURITY.md):
 * - Zero extra API calls, zero paid storage: simple keyword -> category counts live strictly
 *   in device `localStorage`, scoped to the signed-in user ID (or `'local'` in offline preview)
 *   and wiped on sign-out.
 * - Multi-cue accessibility: every category pairs a distinct icon + plain-language label +
 *   WCAG 4.5:1 foreground/background CSS custom properties across `sage`, `slate`, `sand`, and `night`.
 */

import { readJSON, removeKey, STORAGE_KEYS, writeJSON } from './storage.js'

export const DEFAULT_TASK_CATEGORY = 'task'

export const TASK_CATEGORIES = [
  { id: 'study', label: 'Study', icon: '📖', cssVar: '--cat-study' },
  { id: 'submit', label: 'Submit', icon: '📤', cssVar: '--cat-submit' },
  { id: 'meeting', label: 'Meeting', icon: '🤝', cssVar: '--cat-meeting' },
  { id: 'chore', label: 'Chore', icon: '🧹', cssVar: '--cat-chore' },
  { id: 'task', label: 'To-do', icon: '☑️', cssVar: '--cat-task' },
  { id: 'personal', label: 'Personal', icon: '🌿', cssVar: '--cat-personal' },
]

const VALID_CATEGORY_IDS = new Set(TASK_CATEGORIES.map((item) => item.id))

const MAX_STORED_KEYWORDS = 60
const MAX_TOKENS_PER_TITLE = 4
const MAX_HINTS_FOR_API = 20

// Ignore conversational filler, articles, and relative time words across English, Taglish, and Cebuano.
const STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'from', 'that', 'this', 'into', 'onto', 'over', 'under',
  'need', 'needs', 'have', 'make', 'finish', 'start', 'open', 'check', 'about', 'like',
  'today', 'tomorrow', 'tonight', 'next', 'week', 'month', 'morning', 'afternoon', 'evening', 'night',
  'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday',
  'ang', 'mga', 'para', 'natin', 'nami', 'namin', 'ko', 'mo', 'niya', 'nila', 'yung', 'ung',
  'lang', 'muna', 'pala', 'baka', 'basin', 'siguro', 'kailangan', 'kelangan', 'dapat',
  'bukas', 'mamaya', 'ngayon', 'ugma', 'karon', 'karong', 'sunod', 'linggo', 'semana',
  'umaga', 'tanghali', 'hapon', 'gabi', 'gabii', 'buntag', 'udto',
  'lunes', 'martes', 'miyerkules', 'huwebes', 'biyernes', 'sabado',
])

let activeUserScope = 'local'

export function setCategoryMemoryUser(user) {
  const uid = typeof user === 'string' ? user.trim() : typeof user?.id === 'string' ? user.id.trim() : ''
  activeUserScope = uid || 'local'
}

function resolveStorageKey(userId) {
  const scope =
    typeof userId === 'string' && userId.trim() ? userId.trim() : activeUserScope || 'local'
  return `${STORAGE_KEYS.categoryMemoryPrefix}:${scope}`
}

export function clearCategoryMemory(userId) {
  if (typeof userId === 'string' && userId.trim()) {
    removeKey(`${STORAGE_KEYS.categoryMemoryPrefix}:${userId.trim()}`)
  }
  removeKey(resolveStorageKey())
}

export function normalizeTaskCategory(value, fallback = DEFAULT_TASK_CATEGORY) {
  if (typeof value === 'string') {
    const clean = value.trim().toLowerCase()
    if (VALID_CATEGORY_IDS.has(clean)) return clean
  }
  return fallback
}

export function getTaskCategoryMeta(category) {
  const id = normalizeTaskCategory(category, DEFAULT_TASK_CATEGORY)
  return TASK_CATEGORIES.find((entry) => entry.id === id) ?? TASK_CATEGORIES[4]
}

export function extractCategoryKeywords(title) {
  if (typeof title !== 'string' || !title.trim()) return []
  const rawTokens = title
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]+/gu, ' ')
    .split(/\s+/)
    .map((tok) => tok.replace(/^-+|-+$/g, ''))
    .filter(
      (tok) =>
        tok.length >= 3 &&
        tok.length <= 32 &&
        !/^\d+$/.test(tok) &&
        !STOPWORDS.has(tok),
    )

  const unique = []
  for (const tok of rawTokens) {
    if (!unique.includes(tok)) unique.push(tok)
    if (unique.length >= MAX_TOKENS_PER_TITLE) break
  }
  return unique
}

function readMemoryStore() {
  const raw = readJSON(resolveStorageKey(), null)
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  return raw
}

function resolveWinningCategory(entry) {
  if (!entry || typeof entry !== 'object' || typeof entry.counts !== 'object') return null
  let bestCat = null
  let bestCount = 0
  let runnerUpCount = 0
  let total = 0

  for (const [cat, rawCount] of Object.entries(entry.counts)) {
    if (!VALID_CATEGORY_IDS.has(cat)) continue
    const count = Math.max(0, Math.floor(Number(rawCount) || 0))
    if (count === 0) continue
    total += count
    if (count > bestCount) {
      runnerUpCount = bestCount
      bestCount = count
      bestCat = cat
    } else if (count > runnerUpCount) {
      runnerUpCount = count
    }
  }

  if (!bestCat || bestCount <= runnerUpCount) return null
  return {
    category: bestCat,
    winCount: bestCount,
    lead: bestCount - runnerUpCount,
    total,
    updatedAt: Number(entry.updatedAt) || 0,
  }
}

/**
 * Records a user's manual category change in scoped `localStorage`, keeping at most 60 keywords.
 */
export function learnCategoryCorrection(title, newCategory) {
  const category = normalizeTaskCategory(newCategory, null)
  if (!category) return false
  const keywords = extractCategoryKeywords(title)
  if (keywords.length === 0) return false

  const store = { ...readMemoryStore() }
  const now = Date.now()

  for (const kw of keywords) {
    const existing =
      store[kw] && typeof store[kw] === 'object' && typeof store[kw].counts === 'object'
        ? store[kw]
        : { counts: {}, updatedAt: now }
    const nextCounts = { ...existing.counts }
    nextCounts[category] = Math.min(99, (Math.floor(Number(nextCounts[category]) || 0)) + 1)
    store[kw] = {
      counts: nextCounts,
      updatedAt: now,
    }
  }

  // Cap stored entries so localStorage stays tiny.
  const entries = Object.entries(store)
  if (entries.length > MAX_STORED_KEYWORDS) {
    entries.sort(([, a], [, b]) => {
      const aTotal = Object.values(a?.counts || {}).reduce((s, n) => s + (Number(n) || 0), 0)
      const bTotal = Object.values(b?.counts || {}).reduce((s, n) => s + (Number(n) || 0), 0)
      if (bTotal !== aTotal) return bTotal - aTotal
      return (Number(b?.updatedAt) || 0) - (Number(a?.updatedAt) || 0)
    })
    const pruned = Object.fromEntries(entries.slice(0, MAX_STORED_KEYWORDS))
    writeJSON(resolveStorageKey(), pruned)
    return true
  }

  writeJSON(resolveStorageKey(), store)
  return true
}

/**
 * Applies strong local category matches to an extracted item when the user has previously
 * corrected similar wording on this device.
 */
export function applyCategoryHints(item) {
  if (!item || typeof item !== 'object') return item
  const fallbackCat = normalizeTaskCategory(item.category, DEFAULT_TASK_CATEGORY)
  const keywords = extractCategoryKeywords(item.title)
  if (keywords.length === 0) {
    return {
      ...item,
      category: fallbackCat,
      category_is_estimate: true,
    }
  }

  const store = readMemoryStore()
  const scoreByCat = new Map()

  for (const kw of keywords) {
    const winner = resolveWinningCategory(store[kw])
    if (!winner) continue
    scoreByCat.set(winner.category, (scoreByCat.get(winner.category) || 0) + winner.lead)
  }

  let bestCat = null
  let bestScore = 0
  let tied = false
  for (const [cat, score] of scoreByCat.entries()) {
    if (score > bestScore) {
      bestCat = cat
      bestScore = score
      tied = false
    } else if (score === bestScore && score > 0) {
      tied = true
    }
  }

  return {
    ...item,
    category: !tied && bestCat ? bestCat : fallbackCat,
    category_is_estimate: true,
  }
}

/**
 * Returns up to `limit` (max 20) `{ keyword, category }` pairs from the user's past corrections
 * for inclusion in `POST /api/parse`.
 */
export function getTopCategoryHints(limit = MAX_HINTS_FOR_API) {
  const safeLimit = Math.min(MAX_HINTS_FOR_API, Math.max(0, Math.floor(Number(limit) || MAX_HINTS_FOR_API)))
  if (safeLimit === 0) return []

  const store = readMemoryStore()
  const ranked = []

  for (const [keyword, entry] of Object.entries(store)) {
    if (!keyword || keyword.length < 2 || keyword.length > 48) continue
    const winner = resolveWinningCategory(entry)
    if (!winner) continue
    ranked.push({
      keyword,
      category: winner.category,
      lead: winner.lead,
      winCount: winner.winCount,
      updatedAt: winner.updatedAt,
    })
  }

  ranked.sort((a, b) => {
    if (b.lead !== a.lead) return b.lead - a.lead
    if (b.winCount !== a.winCount) return b.winCount - a.winCount
    return b.updatedAt - a.updatedAt
  })

  return ranked.slice(0, safeLimit).map(({ keyword, category }) => ({ keyword, category }))
}
