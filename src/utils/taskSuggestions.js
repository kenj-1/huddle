/**
 * Huddle — ₱0 offline-only smart task suggestion helper.
 *
 * PRIVACY & COST GUARDRAILS (AGENTS.md & SECURITY.md):
 * - Zero network calls: never hits `/api/parse` or any external AI API on keystrokes.
 * - Strictly scoped to the current user's own loaded `existingTasks` and `existingClasses`.
 * - Pure deterministic helper designed to be memoized inside components.
 */

const FILLER_PREFIX_RE =
  /^(?:(?:i\s+)?(?:really\s+)?(?:need\s+to|needs\s+to|have\s+to|has\s+to|gotta|got\s+to|should|must|gonna|going\s+to)|pls|please|kindly|remember\s+to|don'?t\s+forget\s+to|try\s+to|maybe)\b[\s,:;-]*/i

const STOP_WORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'from',
  'that',
  'this',
  'about',
  'into',
  'onto',
  'your',
  'our',
  'my',
  'some',
  'just',
  'need',
  'have',
  'gotta',
  'should',
  'must',
  'pls',
  'please',
  'remember',
  'task',
  'stuff',
  'thing',
  'things',
  'work',
  'class',
  'general',
  'due',
  'tomorrow',
  'today',
  'tonight',
  'week',
  'next',
  'this',
])

const CATEGORY_PATTERNS = [
  {
    id: 'study',
    test: /\b(study|review|revise|exam|quiz|midterm|finals?|reviewer|practice)\b/i,
    stripLeadVerb: /^(?:study|review|revise|practice)(?:\s+(?:for|on|about))?\s+/i,
    buildTitles: (topic, hasTopic) =>
      hasTopic ? [`Review ${topic}`, `Study ${topic}`, `Practice ${topic}`] : [],
    buildDescription: (topic, hasTopic) => {
      if (hasTopic && /\b(math|calc|calculus|algebra|stat|stats|trig|geometry|discrete|linear)\b/i.test(topic)) {
        return 'Review core formulas, check weak topics, and solve a few practice problems.'
      }
      if (hasTopic && /\b(chem|chemistry|phys|physics|bio|biology|econ|accounting|finance)\b/i.test(topic)) {
        return 'Skim key concepts, check worked examples, and try a few practice questions.'
      }
      return 'Skim your notes, flag the trickiest topics, and walk through a few quick examples.'
    },
  },
  {
    id: 'submit',
    test: /\b(submit|turn\s+in|upload|hand\s+in|pass|send\s+in)\b/i,
    stripLeadVerb: /^(?:submit|turn\s+in|upload|hand\s+in|pass|send\s+in)(?:\s+(?:my|the|our))?\s+/i,
    buildTitles: (topic, hasTopic) =>
      hasTopic
        ? [`Submit ${topic}`, `Finalize & submit ${topic}`, `Review & turn in ${topic}`]
        : [],
    buildDescription: () =>
      'Do a quick final check against the instructions, confirm the file format, and submit calmly.',
  },
  {
    id: 'code',
    test: /\b(code|coding|build|debug|implement|program|refactor|fix\s+bug)\b/i,
    stripLeadVerb: /^(?:code|build|debug|implement|program|refactor|fix)(?:\s+(?:my|the|our|a))?\s+/i,
    buildTitles: (topic, hasTopic) =>
      hasTopic ? [`Code ${topic}`, `Build ${topic}`, `Debug ${topic}`] : [],
    buildDescription: () =>
      'Open the project, break off the smallest working piece first, and test it before moving on.',
  },
  {
    id: 'read',
    test: /\b(read|reading|chapter|article|paper|module|handout|pages?)\b/i,
    stripLeadVerb: /^(?:read|finish\s+reading|skim)(?:\s+(?:my|the|our))?\s+/i,
    buildTitles: (topic, hasTopic) =>
      hasTopic ? [`Read ${topic}`, `Skim & read ${topic}`, `Notes on ${topic}`] : [],
    buildDescription: () =>
      'Skim the headings first, read just the opening pages, and jot down one key takeaway.',
  },
  {
    id: 'meeting',
    test: /\b(meeting|sync|call|huddle|meet|check-?in|catch\s+up)\b/i,
    stripLeadVerb: /^(?:have\s+a\s+|do\s+a\s+|join\s+|attend\s+)?(?:meeting|sync|call|huddle|meet)(?:\s+(?:with|about|for|on))?\s+/i,
    buildTitles: (topic, hasTopic) =>
      hasTopic ? [`Sync: ${topic}`, `Meeting: ${topic}`, `Prep for ${topic}`] : [],
    buildDescription: () =>
      'Jot down 2–3 quick talking points beforehand so everyone stays aligned without overthinking.',
  },
  {
    id: 'errand',
    test: /\b(buy|errand|pick\s+up|groceries|print|pay|renew)\b/i,
    stripLeadVerb: /^(?:buy|pick\s+up|print|pay|renew)(?:\s+(?:some|the|my|a))?\s+/i,
    buildTitles: (topic, hasTopic) =>
      hasTopic ? [`Buy ${topic}`, `Pick up ${topic}`, `Errand: ${topic}`] : [],
    buildDescription: () =>
      'Keep a short checklist ready so you can knock it out cleanly in one quick trip.',
  },
]

function capitalizeFirst(text) {
  const s = String(text || '').trim()
  if (!s) return ''
  return s.charAt(0).toUpperCase() + s.slice(1)
}

function normalizeWhitespace(text) {
  return String(text || '').replace(/\s+/g, ' ').trim()
}

function stripFillerPrefixes(rawText) {
  let cleaned = normalizeWhitespace(rawText)
  for (let i = 0; i < 4; i += 1) {
    const next = cleaned.replace(FILLER_PREFIX_RE, '').trim()
    if (next === cleaned) break
    cleaned = next
  }
  return cleaned
}

function tokenize(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]+/g, ' ')
    .split(/\s+/)
    .filter((token) => token.length >= 3 && !STOP_WORDS.has(token))
}

function tokenMatchScore(haystackTokens, needleTokens) {
  if (haystackTokens.length === 0 || needleTokens.length === 0) return 0
  let score = 0
  for (const needle of needleTokens) {
    for (const hay of haystackTokens) {
      if (hay === needle) {
        score += 3
        break
      }
      if (needle.length >= 4 && hay.length >= 4 && (hay.startsWith(needle) || needle.startsWith(hay))) {
        score += 2
        break
      }
    }
  }
  return score
}

/**
 * Generates offline title, starter description, and course suggestions derived strictly
 * from typing patterns and the current user's own loaded tasks & classes.
 */
export function getTaskSuggestions({
  rawTitle = '',
  existingTasks = [],
  existingClasses = [],
  courseOrSubject = '',
} = {}) {
  const trimmedRaw = normalizeWhitespace(rawTitle)
  if (trimmedRaw.length < 3) {
    return {
      titleSuggestions: [],
      descriptionSuggestion: '',
      courseSuggestion: null,
      matchedCategory: null,
    }
  }

  const rawLower = trimmedRaw.toLowerCase()
  const cleaned = stripFillerPrefixes(trimmedRaw)
  const hadFiller = cleaned.toLowerCase() !== rawLower && cleaned.length > 0
  const baseText = cleaned || trimmedRaw
  const baseCapitalized = capitalizeFirst(baseText)
  const inputTokens = tokenize(baseText)

  const matchedCategory =
    CATEGORY_PATTERNS.find((cat) => cat.test.test(baseText)) ?? null

  // Collect weighted history signals strictly from this user's loaded tasks & classes.
  const titleFreq = new Map()
  const courseStats = new Map()

  const safeTasks = Array.isArray(existingTasks) ? existingTasks : []
  for (const task of safeTasks) {
    if (!task || typeof task !== 'object') continue
    const tTitle = normalizeWhitespace(task.title)
    if (tTitle) {
      const key = tTitle.toLowerCase()
      const existing = titleFreq.get(key)
      titleFreq.set(key, {
        label: tTitle,
        count: (existing?.count ?? 0) + 1,
        tokens: existing?.tokens ?? tokenize(tTitle),
      })
    }

    const tCourse = normalizeWhitespace(task.course || task.course_or_subject)
    if (tCourse && tCourse.toLowerCase() !== 'general') {
      const cKey = tCourse.toLowerCase()
      const prev = courseStats.get(cKey)
      courseStats.set(cKey, {
        label: prev?.label ?? tCourse,
        count: (prev?.count ?? 0) + 1,
        tokens: prev?.tokens ?? new Set(tokenize(tCourse)),
        codeTokens: prev?.codeTokens ?? new Set(tokenize(tCourse)),
      })
      if (tTitle) {
        const entry = courseStats.get(cKey)
        for (const tok of tokenize(tTitle)) entry.tokens.add(tok)
      }
    }
  }

  const safeClasses = Array.isArray(existingClasses) ? existingClasses : []
  for (const cls of safeClasses) {
    if (!cls || typeof cls !== 'object') continue
    const code = normalizeWhitespace(cls.courseCode || cls.course_code)
    const label = code || normalizeWhitespace(cls.title)
    if (!label || label.toLowerCase() === 'general') continue
    const cKey = label.toLowerCase()
    const prev = courseStats.get(cKey)
    const entry = prev ?? {
      label,
      count: 0,
      tokens: new Set(),
      codeTokens: new Set(),
    }
    entry.count += 1
    for (const tok of tokenize(code)) {
      entry.codeTokens.add(tok)
      entry.tokens.add(tok)
    }
    for (const tok of tokenize(cls.title)) {
      entry.tokens.add(tok)
    }
    courseStats.set(cKey, entry)
  }

  // Score candidate title suggestions (history matches + pattern-cleaned phrasing).
  const candidateMap = new Map()
  const addCandidate = (label, score) => {
    const cleanLabel = normalizeWhitespace(label)
    if (!cleanLabel) return
    const key = cleanLabel.toLowerCase()
    if (key === rawLower) return
    const prev = candidateMap.get(key)
    if (!prev || score > prev.score) {
      candidateMap.set(key, { label: cleanLabel, score })
    }
  }

  // 1) Past tasks with overlapping keywords (weighted by repeat frequency).
  for (const entry of titleFreq.values()) {
    const overlap = tokenMatchScore(entry.tokens, inputTokens)
    if (overlap >= 3) {
      addCandidate(entry.label, 40 + overlap * 4 + Math.min(entry.count, 5) * 6)
    }
  }

  // 2) Pattern-cleaned & category-framed titles.
  let descriptionSuggestion = ''

  if (matchedCategory) {
    const strippedTopic = normalizeWhitespace(
      baseText.replace(matchedCategory.stripLeadVerb, ''),
    )
    const hasTopic = strippedTopic.length >= 2 && strippedTopic.toLowerCase() !== baseText.toLowerCase()
    const topicText = hasTopic ? strippedTopic : baseText
    const patternTitles = matchedCategory.buildTitles(topicText, hasTopic)
    patternTitles.forEach((candidate, idx) => {
      // Slightly prefer the first title, and boost cleaned versions when filler was removed.
      addCandidate(candidate, (hadFiller ? 38 : 28) - idx * 3)
    })
    descriptionSuggestion = matchedCategory.buildDescription(topicText, hasTopic)
  } else if (hadFiller || (baseCapitalized && baseCapitalized !== trimmedRaw)) {
    addCandidate(baseCapitalized, hadFiller ? 34 : 18)
  }

  // Ensure filler-stripped base title is also available when distinct from category titles.
  if (hadFiller && baseCapitalized.toLowerCase() !== rawLower) {
    addCandidate(baseCapitalized, 35)
  }

  const titleSuggestions = Array.from(candidateMap.values())
    .sort((a, b) => b.score - a.score)
    .slice(0, 3)
    .map((item) => item.label)

  // Match courseSuggestion only when the user's Course field is currently blank.
  let courseSuggestion = null
  const currentCourseBlank = normalizeWhitespace(courseOrSubject).length === 0
  if (currentCourseBlank && inputTokens.length > 0) {
    let best = null
    for (const entry of courseStats.values()) {
      const codeScore = tokenMatchScore(Array.from(entry.codeTokens), inputTokens)
      const fullScore = tokenMatchScore(Array.from(entry.tokens), inputTokens)
      const directSubstring =
        entry.label.length >= 3 && rawLower.includes(entry.label.toLowerCase()) ? 6 : 0
      const total = directSubstring + codeScore * 2 + fullScore + Math.min(entry.count, 4)
      if ((directSubstring > 0 || codeScore > 0 || fullScore >= 3) && (!best || total > best.score)) {
        best = { label: entry.label, score: total }
      }
    }
    courseSuggestion = best?.label ?? null
  }

  return {
    titleSuggestions,
    descriptionSuggestion,
    courseSuggestion,
    matchedCategory: matchedCategory?.id ?? null,
  }
}
