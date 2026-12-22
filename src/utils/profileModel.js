import { normalizeClockTime } from './dates.js'

/**
 * Huddle "My Place" profile model & smart defaults (AGENTS.md §4 + WBS 1.1.3).
 * Pre-loaded defaults: Busy Only sharing, Level 1 Soft roughness, 25m starter blocks.
 */
export const THEME_OPTIONS = [
  { id: 'sage', label: 'Sage', swatch: '#2e6f40' },
  { id: 'slate', label: 'Slate', swatch: '#33526e' },
  { id: 'sand', label: 'Sand', swatch: '#7a4e1f' },
  { id: 'night', label: 'Night', swatch: '#121714' },
]

export const PLATE_EMOJIS = ['🌿', '📚', '☕', '🌙', '⚡', '🎧', '🪴', '✨']

export const ROUGHNESS_LEVELS = [
  {
    level: 0,
    short: 'Silent',
    label: 'Level 0 · Silent',
    icon: '🔕',
    description: 'Zero nudges. Your plan stays quiet until you open Huddle.',
  },
  {
    level: 1,
    short: 'Soft',
    label: 'Level 1 · Soft',
    icon: '🌱',
    description: 'Gentle check-ins with zero pressure — easy to snooze or move.',
  },
  {
    level: 2,
    short: 'Steady',
    label: 'Level 2 · Steady',
    icon: '🔔',
    description: 'Clear, timely heads-up before classes and starter blocks.',
  },
  {
    level: 3,
    short: 'Direct',
    label: 'Level 3 · Direct',
    icon: '⚡',
    description: 'Crisp, structured prompts when deadlines are close — still zero shame.',
  },
]

export const VISIBILITY_OPTIONS = [
  { id: 'private', label: 'Private', icon: '🔒', hint: 'Visible only to you' },
  { id: 'busy_only', label: 'Busy Only', icon: '🕒', hint: 'Shows only “Busy” time in Hub' },
  { id: 'details', label: 'Details', icon: '👁', hint: 'Shares title & time in linked Spaces' },
]

/** WBS 1.1.3 — which screen Huddle opens on. `today` is the zero-ceremony smart default. */
export const LANDING_VIEW_OPTIONS = [
  { id: 'today', label: 'Today', icon: '☀️', hint: 'Opens on your Suggested Next Action (Smart Default).' },
  { id: 'calendar', label: 'Calendar', icon: '🗓️', hint: 'Opens on My Planner’s Weekly Schedule.' },
]

/** 1-tap Vibe Plate presets updating theme, layout density, and roughness together. */
export const VIBE_PRESETS = [
  {
    id: 'chill',
    label: 'Chill',
    emoji: '🌿',
    summary: 'Sage · Cozy · Soft',
    patch: {
      theme: 'sage',
      layoutDensity: 'cozy',
      roughnessLevel: 1,
      plateEmoji: '🌿',
    },
  },
  {
    id: 'exam_grind',
    label: 'Exam Grind',
    emoji: '⚡',
    summary: 'Slate · Compact · Steady',
    patch: {
      theme: 'slate',
      layoutDensity: 'compact',
      roughnessLevel: 2,
      plateEmoji: '⚡',
    },
  },
  {
    id: 'night_owl',
    label: 'Night Owl',
    emoji: '🌙',
    summary: 'Night · Cozy · Silent',
    patch: {
      theme: 'night',
      layoutDensity: 'cozy',
      roughnessLevel: 0,
      plateEmoji: '🌙',
    },
  },
]

export const DEFAULT_PROFILE = {
  placeName: 'My Place',
  plateEmoji: '🌿',
  theme: 'sage',
  layoutDensity: 'cozy',
  roughnessLevel: 1,
  defaultVisibility: 'busy_only',
  autoBusyClassSync: true,
  sleepStart: '23:00',
  sleepEnd: '07:00',
  maxDailyWorkloadMinutes: 240,
  preferredSessionMinutes: 25,
  breakBufferMinutes: 10,
  quietHoursEnabled: true,
  quietHoursStart: '22:00',
  quietHoursEnd: '08:00',
  remindersEnabled: false,
  dailyNudgeCap: 3,
  dailySummaryTime: '08:30',
  defaultLandingView: 'today',
}

function validLandingView(value) {
  return value === 'calendar' ? 'calendar' : 'today'
}

function clampRoughness(value) {
  const num = Number(value)
  if (Number.isNaN(num)) return DEFAULT_PROFILE.roughnessLevel
  return Math.min(3, Math.max(0, Math.round(num)))
}

function validTheme(value) {
  return THEME_OPTIONS.some((t) => t.id === value) ? value : DEFAULT_PROFILE.theme
}

function validDensity(value) {
  return value === 'compact' ? 'compact' : 'cozy'
}

function validVisibility(value) {
  return VISIBILITY_OPTIONS.some((v) => v.id === value) ? value : DEFAULT_PROFILE.defaultVisibility
}

export function normalizeProfile(raw = {}) {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_PROFILE }
  return {
    placeName:
      String(raw.placeName ?? raw.place_name ?? DEFAULT_PROFILE.placeName).trim() ||
      DEFAULT_PROFILE.placeName,
    plateEmoji:
      String(raw.plateEmoji ?? raw.plate_emoji ?? DEFAULT_PROFILE.plateEmoji).trim() ||
      DEFAULT_PROFILE.plateEmoji,
    theme: validTheme(raw.theme ?? raw.theme_preset ?? raw.active_theme),
    layoutDensity: validDensity(raw.layoutDensity ?? raw.layout_density ?? raw.density),
    roughnessLevel: clampRoughness(
      raw.roughnessLevel ?? raw.default_roughness ?? raw.roughness_level ?? raw.reminder_roughness,
    ),
    defaultVisibility: validVisibility(
      raw.defaultVisibility ?? raw.default_visibility ?? raw.sharing_default,
    ),
    autoBusyClassSync:
      typeof (raw.autoBusyClassSync ?? raw.auto_busy_class_sync) === 'boolean'
        ? Boolean(raw.autoBusyClassSync ?? raw.auto_busy_class_sync)
        : DEFAULT_PROFILE.autoBusyClassSync,
    sleepStart: normalizeClockTime(raw.sleepStart ?? raw.sleep_start, DEFAULT_PROFILE.sleepStart),
    sleepEnd: normalizeClockTime(raw.sleepEnd ?? raw.sleep_end, DEFAULT_PROFILE.sleepEnd),
    maxDailyWorkloadMinutes:
      Math.max(60, Number(raw.maxDailyWorkloadMinutes ?? raw.max_daily_workload_minutes) || 0) ||
      DEFAULT_PROFILE.maxDailyWorkloadMinutes,
    preferredSessionMinutes:
      Math.max(10, Number(raw.preferredSessionMinutes ?? raw.preferred_session_minutes) || 0) ||
      DEFAULT_PROFILE.preferredSessionMinutes,
    breakBufferMinutes:
      Math.max(0, Number(raw.breakBufferMinutes ?? raw.break_buffer_minutes ?? DEFAULT_PROFILE.breakBufferMinutes)),
    quietHoursEnabled:
      typeof (raw.quietHoursEnabled ?? raw.quiet_hours_enabled) === 'boolean'
        ? Boolean(raw.quietHoursEnabled ?? raw.quiet_hours_enabled)
        : DEFAULT_PROFILE.quietHoursEnabled,
    quietHoursStart: normalizeClockTime(
      raw.quietHoursStart ?? raw.quiet_hours_start,
      DEFAULT_PROFILE.quietHoursStart,
    ),
    quietHoursEnd: normalizeClockTime(
      raw.quietHoursEnd ?? raw.quiet_hours_end,
      DEFAULT_PROFILE.quietHoursEnd,
    ),
    remindersEnabled:
      typeof (raw.remindersEnabled ?? raw.reminders_enabled) === 'boolean'
        ? Boolean(raw.remindersEnabled ?? raw.reminders_enabled)
        : DEFAULT_PROFILE.remindersEnabled,
    dailyNudgeCap: [1, 2, 3, 5].includes(Number(raw.dailyNudgeCap ?? raw.daily_nudge_cap))
      ? Number(raw.dailyNudgeCap ?? raw.daily_nudge_cap)
      : DEFAULT_PROFILE.dailyNudgeCap,
    dailySummaryTime: normalizeClockTime(
      raw.dailySummaryTime ?? raw.daily_summary_time,
      DEFAULT_PROFILE.dailySummaryTime,
    ),
    defaultLandingView: validLandingView(raw.defaultLandingView ?? raw.default_landing_view),
  }
}

/** Converts UI profile keys to snake_case columns for the Neon `profiles` table. */
export function toRemoteProfileRow(profile) {
  const clean = normalizeProfile(profile)
  return {
    place_name: clean.placeName,
    plate_emoji: clean.plateEmoji,
    theme: clean.theme,
    layout_density: clean.layoutDensity,
    default_roughness: clean.roughnessLevel,
    roughness_level: clean.roughnessLevel,
    default_visibility: clean.defaultVisibility,
    auto_busy_class_sync: clean.autoBusyClassSync,
    sleep_start: clean.sleepStart,
    sleep_end: clean.sleepEnd,
    max_daily_workload_minutes: clean.maxDailyWorkloadMinutes,
    preferred_session_minutes: clean.preferredSessionMinutes,
    break_buffer_minutes: clean.breakBufferMinutes,
    quiet_hours_enabled: clean.quietHoursEnabled,
    quiet_hours_start: clean.quietHoursStart,
    quiet_hours_end: clean.quietHoursEnd,
    reminders_enabled: clean.remindersEnabled,
    daily_nudge_cap: clean.dailyNudgeCap,
    daily_summary_time: clean.dailySummaryTime,
    default_landing_view: clean.defaultLandingView,
    updated_at: new Date().toISOString(),
  }
}

export function activeVibeId(profile) {
  const match = VIBE_PRESETS.find(
    (preset) =>
      preset.patch.theme === profile.theme &&
      preset.patch.layoutDensity === profile.layoutDensity &&
      preset.patch.roughnessLevel === profile.roughnessLevel,
  )
  return match?.id ?? null
}
