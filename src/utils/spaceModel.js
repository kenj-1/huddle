/**
 * Huddle — Shared Spaces & single-record "Push to Share" model helpers (WBS 2.1.1–2.1.2).
 *
 * SECURITY.md privacy model: a task is ONE row with `visibility` + `shared_space_id`.
 *  - private   → visible only to the owner (shared_space_id is always cleared)
 *  - busy_only → space members see an anonymous "Busy" block (title hidden at the DB/RLS layer)
 *  - details   → space members see title, time, and status
 * These helpers only shape UI state; enforcement lives in PostgreSQL RLS.
 */
import { THEME_OPTIONS } from './profileModel.js'

export const SPACE_EMOJIS = ['👥', '📚', '🧪', '🎨', '⚽', '🎧', '🌿', '✨']
export const SPACE_MEMBER_CAP_MIN = 2
export const SPACE_MEMBER_CAP_MAX = 20
export const SPACE_MEMBER_CAP_DEFAULT = 10
export const INVITE_CODE_LENGTH = 6

/** 1-tap Vibe Plate preset for new spaces. */
export const SQUAD_HUB_PRESET = {
  id: 'squad_hub',
  label: 'Squad Hub',
  emoji: '👥',
  theme: 'slate',
  name: 'Squad Hub',
  defaultVisibility: 'busy_only',
  memberCap: SPACE_MEMBER_CAP_DEFAULT,
  summary: 'Slate · 👥 · Busy Only · 10 members',
}

/** Space-level default sharing (Private is per-item, never a space default). */
export const SPACE_VISIBILITY_OPTIONS = [
  {
    id: 'busy_only',
    label: 'Busy Only',
    icon: '🕒',
    hint: 'Friends see an anonymous “Busy” block — titles stay hidden.',
    smartDefault: true,
  },
  {
    id: 'details',
    label: 'Share Details',
    icon: '👥',
    hint: 'Friends see title, time, and status.',
  },
]

/** Per-item share choices shown in ShareVisibilitySheet. */
export const SHARE_OPTIONS = [
  { id: 'private', icon: '🔒', label: 'Private', hint: 'Only you — never shown in any Space.' },
  {
    id: 'busy_only',
    icon: '🕒',
    label: 'Busy Only',
    hint: 'Friends see an anonymous “Busy” time block only. Title stays hidden.',
  },
  { id: 'details', icon: '👥', label: 'Share Details', hint: 'Friends see the title, time, and status.' },
]

export const ROLE_META = {
  creator: { id: 'creator', icon: '👑', label: 'Creator', tone: 'creator' },
  admin: { id: 'admin', icon: '🛡️', label: 'Admin', tone: 'admin' },
  member: { id: 'member', icon: '👤', label: 'Member', tone: 'member' },
}

const ADMIN_ROLES = new Set(['admin', 'creator', 'owner', 'co_admin', 'coadmin'])

export function normalizeRole(rawRole, { isCreator = false } = {}) {
  if (isCreator) return 'creator'
  const role = String(rawRole ?? '').toLowerCase()
  if (role === 'creator' || role === 'owner') return 'creator'
  if (ADMIN_ROLES.has(role)) return 'admin'
  return 'member'
}

export function isAdminRole(role) {
  return role === 'admin' || role === 'creator'
}

export function clampMemberCap(value, minimum = SPACE_MEMBER_CAP_MIN) {
  const num = Math.round(Number(value))
  const floor = Math.max(SPACE_MEMBER_CAP_MIN, Number(minimum) || SPACE_MEMBER_CAP_MIN)
  if (Number.isNaN(num)) return Math.max(floor, SPACE_MEMBER_CAP_DEFAULT)
  return Math.min(SPACE_MEMBER_CAP_MAX, Math.max(floor, num))
}

export function validSpaceVisibility(value) {
  return value === 'details' ? 'details' : 'busy_only'
}

export function themeSwatch(themeId) {
  return (THEME_OPTIONS.find((theme) => theme.id === themeId) ?? THEME_OPTIONS[0]).swatch
}

export function themeLabel(themeId) {
  return (THEME_OPTIONS.find((theme) => theme.id === themeId) ?? THEME_OPTIONS[0]).label
}

/** Uppercases and strips anything that isn't A–Z / 0–9, capped at 6 characters. */
export function cleanInviteCode(value) {
  return String(value ?? '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, INVITE_CODE_LENGTH)
}

export function isValidInviteCode(value) {
  return new RegExp(`^[A-Z0-9]{${INVITE_CODE_LENGTH}}$`).test(String(value ?? ''))
}

export function buildInviteLink(code) {
  const origin = typeof window !== 'undefined' ? window.location.origin : ''
  return `${origin}/?join=${encodeURIComponent(code)}`
}

/* ---------- Single-record share state ---------- */

/** Coerces any `{ visibility, sharedSpaceId }` pair into a privacy-safe, consistent state. */
export function normalizeShare({ visibility, sharedSpaceId } = {}) {
  const spaceId = sharedSpaceId ? String(sharedSpaceId) : null
  if (!spaceId || visibility === 'private') return { visibility: 'private', sharedSpaceId: null }
  return { visibility: visibility === 'details' ? 'details' : 'busy_only', sharedSpaceId: spaceId }
}

export function sameShare(a, b) {
  const left = normalizeShare(a)
  const right = normalizeShare(b)
  return left.visibility === right.visibility && left.sharedSpaceId === right.sharedSpaceId
}

/**
 * Multi-cue description for badges/pills: icon + text + tone (never color alone).
 * `🔒 Private`, `🕒 Busy · <Space>`, `👥 Shared · <Space>`.
 */
export function describeShare(share, spaces = []) {
  const { visibility, sharedSpaceId } = normalizeShare(share)
  if (visibility === 'private') {
    return { tone: 'private', icon: '🔒', label: 'Private', spaceName: null, full: 'Private — only you' }
  }
  const space = spaces.find((item) => item.id === sharedSpaceId)
  const spaceName = space?.name || 'Shared Space'
  if (visibility === 'details') {
    return {
      tone: 'details',
      icon: '👥',
      label: `Shared · ${spaceName}`,
      spaceName,
      full: `Shared details with ${spaceName}`,
    }
  }
  return {
    tone: 'busy',
    icon: '🕒',
    label: `Busy · ${spaceName}`,
    spaceName,
    full: `Busy block only in ${spaceName}`,
  }
}
