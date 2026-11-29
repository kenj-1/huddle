/**
 * Huddle — Shared Spaces service (WBS 2.1.1) wrapping the Neon Data API (`neon.rpc` + `neon.from`).
 *
 * SECURITY.md boundaries:
 * - Every read/write relies on PostgreSQL RLS + SECURITY DEFINER RPCs; frontend filters are convenience only.
 * - Only public Data API endpoints are used (via neonClient). Never place secrets in VITE_* variables.
 * - Raw payloads are never logged; errors become plain-language recovery messages.
 *
 * Performance & ₱0 rules:
 * - Fetch only on mount, space switch, or explicit refresh — zero background polling.
 * - Includes a per-user `localStorage` cache for offline resilience + a clean local-preview fallback
 *   so signed-out or offline users still experience all 5 UI states without crashes.
 */
import { getNeonClient, isNeonConfigured, neon } from './neonClient.js'
import { normalizeClockTime } from '../utils/dates.js'
import { readJSON, STORAGE_KEYS, writeJSON } from '../utils/storage.js'
import {
  clampMemberCap,
  cleanInviteCode,
  isValidInviteCode,
  normalizeRole,
  SPACE_MEMBER_CAP_DEFAULT,
  validSpaceVisibility,
} from '../utils/spaceModel.js'
import { newId } from '../utils/taskModel.js'

const LOCAL_PREVIEW_USER_ID = 'local-preview'
const INVITE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'

let sessionUserId = null
let sessionDisplayName = 'You'
let memberUserColumn = 'user_id'

/** App calls this whenever auth state changes so `My`-scoped helpers know who the active user is. */
export function setSpaceSessionUser(user) {
  sessionUserId = user?.id ? String(user.id) : null
  sessionDisplayName =
    String(user?.name || user?.email?.split('@')[0] || 'You').trim() || 'You'
}

export function getSpaceSessionUserId() {
  return sessionUserId
}

export function canUseSpacesCloud() {
  return Boolean(isNeonConfigured() && sessionUserId && navigator.onLine)
}

/* ---------- Errors ---------- */

function rawText(error) {
  return [error?.message, error?.details, error?.hint, error?.cause?.message]
    .filter(Boolean)
    .join(' ')
    .toLowerCase()
}

function spaceError(message, cause, code = 'unknown') {
  const error = new Error(message)
  error.code = code
  if (cause) error.cause = cause
  return error
}

/** Maps Postgres / PostgREST / RPC errors to calm, plain-language recovery messages. */
export function friendlySpaceError(error, fallback = 'Something went wrong with that Space.') {
  if (error?.code && typeof error.code === 'string' && error.message && !error.details && error.cause) {
    return error
  }
  const text = rawText(error)
  const pgCode = String(error?.code ?? '')
  if (!navigator.onLine || text.includes('failed to fetch') || text.includes('network')) {
    return spaceError(
      'You’re offline right now. Reconnect and try again — nothing on this device was lost.',
      error,
      'offline',
    )
  }
  if (text.includes('revoked') || text.includes('disabled')) {
    return spaceError(
      'That invite code was refreshed or revoked by a Space Admin. Ask them for the latest code or link.',
      error,
      'revoked',
    )
  }
  if (
    text.includes('full') ||
    text.includes('member cap') ||
    text.includes('capacity') ||
    text.includes('limit reached') ||
    text.includes('maximum')
  ) {
    return spaceError(
      'This Space is full right now. Ask a Space Admin to raise the member cap (up to 20), then try again.',
      error,
      'full',
    )
  }
  if (text.includes('already') && text.includes('member')) {
    return spaceError('You’re already a member of this Space.', error, 'already_member')
  }
  if (
    text.includes('invalid') ||
    text.includes('not found') ||
    text.includes('no space') ||
    text.includes('does not exist') ||
    text.includes('unrecognized')
  ) {
    return spaceError(
      'That code doesn’t match an active Space. Double-check all 6 characters and try again.',
      error,
      'invalid',
    )
  }
  if (
    pgCode === '42501' ||
    text.includes('permission') ||
    text.includes('row-level security') ||
    text.includes('not allowed') ||
    text.includes('only admin') ||
    text.includes('only creator')
  ) {
    return spaceError('Only Space Admins can make that change.', error, 'forbidden')
  }
  if (
    text.includes('sign in') ||
    text.includes('jwt') ||
    text.includes('unauthorized') ||
    pgCode === 'PGRST301'
  ) {
    return spaceError('Please sign in to sync Shared Spaces with your group.', error, 'auth')
  }
  return spaceError(fallback, error)
}

function requireCloud(actionLabel) {
  if (!isNeonConfigured()) {
    throw spaceError(
      'Cloud sync isn’t configured in this build. Local preview stays available on this device.',
      null,
      'not_configured',
    )
  }
  if (!sessionUserId) {
    throw spaceError(
      `Sign in to ${actionLabel} with friends. Your personal planner keeps working offline.`,
      null,
      'signed_out',
    )
  }
  if (!navigator.onLine) {
    throw spaceError(`You’re offline right now. Reconnect to ${actionLabel}.`, null, 'offline')
  }
  const client = getNeonClient()
  if (!client) throw spaceError('Couldn’t reach Huddle’s cloud right now.', null, 'not_configured')
  return client
}

function parseMissingColumn(error) {
  const message = String(error?.message || error?.details || '')
  const pgrst = message.match(/Could not find the '([^']+)' column/i)
  if (pgrst) return pgrst[1]
  const pg = message.match(/column "?([a-z_.]+)"? .*does not exist/i)
  if (pg) return pg[1].split('.').pop()
  return null
}

/* ---------- Normalizers ---------- */

function firstRow(data) {
  if (Array.isArray(data)) return data[0] ?? null
  return data ?? null
}

function asBool(value, fallback = false) {
  if (typeof value === 'boolean') return value
  if (value === 'true' || value === 1) return true
  if (value === 'false' || value === 0) return false
  return fallback
}

function randomInviteCode() {
  let out = ''
  const bytes = new Uint8Array(6)
  if (globalThis.crypto?.getRandomValues) globalThis.crypto.getRandomValues(bytes)
  else for (let i = 0; i < 6; i += 1) bytes[i] = Math.floor(Math.random() * 256)
  for (let i = 0; i < 6; i += 1) out += INVITE_ALPHABET[bytes[i] % INVITE_ALPHABET.length]
  return out
}

export function normalizeSpace(row = {}, membership = {}, memberCount = null) {
  const createdBy = row.created_by ?? row.creator_id ?? row.owner_id ?? null
  const myUserId = membership.user_id ?? membership.member_id ?? sessionUserId
  const isCreator =
    asBool(membership.is_creator) ||
    asBool(row.is_creator) ||
    (createdBy != null && myUserId != null && String(createdBy) === String(myUserId))
  const role = normalizeRole(membership.role ?? row.my_role ?? row.role, { isCreator })
  const inviteCode = row.invite_code ?? row.code ?? row.join_code ?? null
  const revokedFlag =
    row.invite_revoked ??
    row.invite_code_revoked ??
    row.is_invite_revoked ??
    row.code_revoked ??
    row.inviteRevoked ??
    null
  const activeFlag = row.invite_active ?? row.invite_code_active ?? null
  const revokedAt = row.invite_revoked_at ?? row.code_revoked_at ?? null
  const inviteRevoked =
    revokedFlag != null
      ? asBool(revokedFlag)
      : activeFlag != null
        ? !asBool(activeFlag, true)
        : revokedAt != null
          ? true
          : !inviteCode
  const countFromRow = Number(row.member_count ?? row.members_count ?? row.memberCount)

  return {
    id: String(row.id ?? row.space_id ?? membership.space_id ?? ''),
    name: String(row.name ?? row.space_name ?? 'Shared Space').trim() || 'Shared Space',
    emoji: String(row.emoji ?? row.space_emoji ?? row.plate_emoji ?? '👥').trim() || '👥',
    theme: String(row.theme ?? row.theme_preset ?? 'sage'),
    defaultVisibility: validSpaceVisibility(row.default_visibility ?? row.defaultVisibility),
    memberCap: clampMemberCap(row.member_cap ?? row.max_members ?? row.memberCap ?? SPACE_MEMBER_CAP_DEFAULT, 2),
    inviteCode: inviteCode ? String(inviteCode).toUpperCase() : null,
    inviteRevoked,
    createdBy: createdBy != null ? String(createdBy) : null,
    createdAt: row.created_at ?? row.createdAt ?? null,
    joinedAt: membership.joined_at ?? membership.created_at ?? row.joinedAt ?? null,
    memberCount: Math.max(
      1,
      Number.isFinite(countFromRow) ? countFromRow : 0,
      Number.isFinite(Number(memberCount)) ? Number(memberCount) : 0,
    ),
    myRole: role,
    isCreator: role === 'creator',
    isAdmin: role === 'creator' || role === 'admin',
    autoBusyClasses: asBool(
      membership.auto_busy_classes ?? row.auto_busy_classes ?? row.autoBusyClasses,
      true,
    ),
    statusTag: membership.status_tag ?? row.status_tag ?? row.statusTag ?? null,
    localOnly: Boolean(row.localOnly),
  }
}

export function normalizeRosterMember(row = {}, space = null) {
  const userId = String(row.user_id ?? row.member_id ?? row.userId ?? row.id ?? '')
  const isCreator =
    asBool(row.is_creator ?? row.isCreator) ||
    (space?.createdBy != null && userId && String(space.createdBy) === userId)
  const role = normalizeRole(row.role ?? row.member_role, { isCreator })
  const activeUserId = sessionUserId ?? LOCAL_PREVIEW_USER_ID
  return {
    userId,
    displayName:
      String(
        row.display_name ?? row.displayName ?? row.name ?? row.place_name ?? row.username ?? '',
      ).trim() || 'Huddle member',
    emoji: String(row.emoji ?? row.plate_emoji ?? row.avatar_emoji ?? '🙂').trim() || '🙂',
    role,
    autoBusyClasses: asBool(row.auto_busy_classes ?? row.autoBusyClasses, true),
    sleepStart: normalizeClockTime(row.sleep_start ?? row.sleepStart, '23:00'),
    sleepEnd: normalizeClockTime(row.sleep_end ?? row.sleepEnd, '07:00'),
    statusTag: row.status_tag ?? row.statusTag ?? null,
    joinedAt: row.joined_at ?? row.joinedAt ?? row.created_at ?? null,
    isMe: Boolean(activeUserId && userId === activeUserId),
  }
}

/* ---------- Local Cache & Local-Preview Store ---------- */

export function readSpacesCache(userId = sessionUserId) {
  if (!userId) return readLocalPreviewSpaces()
  const cache = readJSON(STORAGE_KEYS.spacesCache, null)
  if (!cache || cache.userId !== userId || !Array.isArray(cache.spaces)) return []
  return cache.spaces
}

export function writeSpacesCache(spaces, userId = sessionUserId) {
  if (!userId) {
    writeLocalPreviewSpaces(spaces)
    return
  }
  writeJSON(STORAGE_KEYS.spacesCache, { userId, savedAt: new Date().toISOString(), spaces })
}

function readLocalPreviewSpaces() {
  const list = readJSON(STORAGE_KEYS.localSpaces, [])
  return Array.isArray(list) ? list : []
}

function writeLocalPreviewSpaces(spaces) {
  writeJSON(STORAGE_KEYS.localSpaces, Array.isArray(spaces) ? spaces : [])
}

function patchCachedSpace(spaceId, updater) {
  const current = readSpacesCache()
  const next = current.map((space) => (space.id === String(spaceId) ? updater(space) : space))
  writeSpacesCache(next)
  return next.find((space) => space.id === String(spaceId)) ?? null
}

function isLocalPreviewSpace(spaceId) {
  if (!sessionUserId || !isNeonConfigured()) return true
  return readLocalPreviewSpaces().some((space) => space.id === String(spaceId) && space.localOnly)
}

export function readRosterCache(spaceId) {
  const cache = readJSON(STORAGE_KEYS.rosterCache, {})
  const key = sessionUserId ?? LOCAL_PREVIEW_USER_ID
  const entry = cache && typeof cache === 'object' ? cache[spaceId] : null
  return entry && entry.userId === key && Array.isArray(entry.members) ? entry.members : null
}

function writeRosterCache(spaceId, members) {
  const cache = readJSON(STORAGE_KEYS.rosterCache, {})
  const next = cache && typeof cache === 'object' ? { ...cache } : {}
  next[spaceId] = { userId: sessionUserId ?? LOCAL_PREVIEW_USER_ID, members }
  const keys = Object.keys(next)
  if (keys.length > 12) for (const key of keys.slice(0, keys.length - 12)) delete next[key]
  writeJSON(STORAGE_KEYS.rosterCache, next)
}

/* ---------- Queries & RPCs ---------- */

async function selectMemberships(client) {
  const tryQuery = async (column, embed) =>
    client
      .from('space_members')
      .select(embed ? '*, spaces(*)' : '*')
      .eq(column, sessionUserId)
      .limit(200)

  let res = await tryQuery(memberUserColumn, true)
  if (res.error && parseMissingColumn(res.error) === memberUserColumn) {
    memberUserColumn = memberUserColumn === 'user_id' ? 'member_id' : 'user_id'
    res = await tryQuery(memberUserColumn, true)
  }
  if (res.error) {
    res = await tryQuery(memberUserColumn, false)
  }
  return res
}

/**
 * Returns an array of spaces the user belongs to, including their role, `auto_busy_classes`, and member count.
 * Falls back cleanly to `localStorage` when offline or in signed-out local preview.
 */
export async function listMySpaces() {
  if (!sessionUserId) return readLocalPreviewSpaces()
  if (!isNeonConfigured() || !navigator.onLine) return readSpacesCache(sessionUserId)

  const client = getNeonClient()
  const memberRes = await selectMemberships(client)
  if (memberRes.error) throw friendlySpaceError(memberRes.error, 'We couldn’t load your Shared Spaces.')

  const memberships = Array.isArray(memberRes.data) ? memberRes.data : []
  const ids = [...new Set(memberships.map((m) => m.space_id).filter(Boolean).map(String))]
  if (ids.length === 0) {
    writeSpacesCache([])
    return []
  }

  const spaceById = new Map()
  for (const membership of memberships) {
    const embedded = Array.isArray(membership.spaces) ? membership.spaces[0] : membership.spaces
    if (embedded?.id) spaceById.set(String(embedded.id), embedded)
  }
  const missing = ids.filter((id) => !spaceById.has(id))
  if (missing.length > 0) {
    const spaceRes = await client.from('spaces').select('*').in('id', missing)
    if (spaceRes.error) throw friendlySpaceError(spaceRes.error, 'We couldn’t load your Shared Spaces.')
    for (const row of spaceRes.data ?? []) spaceById.set(String(row.id), row)
  }

  const counts = new Map()
  const countRes = await client.from('space_members').select('space_id').in('space_id', ids)
  if (!countRes.error) {
    for (const row of countRes.data ?? []) {
      const key = String(row.space_id)
      counts.set(key, (counts.get(key) ?? 0) + 1)
    }
  }

  // Preserve known member counts from cache if RLS on direct `space_members` only returned own row.
  const previousById = new Map(readSpacesCache(sessionUserId).map((s) => [s.id, s]))

  const spaces = memberships
    .filter((m) => spaceById.has(String(m.space_id)))
    .map((m) => {
      const sid = String(m.space_id)
      const directCount = counts.get(sid) ?? 0
      const cachedCount = previousById.get(sid)?.memberCount ?? 0
      return normalizeSpace(
        spaceById.get(sid),
        m,
        directCount > 1 ? directCount : Math.max(directCount, cachedCount),
      )
    })
    .sort((a, b) => String(a.joinedAt ?? a.createdAt).localeCompare(String(b.joinedAt ?? b.createdAt)))

  writeSpacesCache(spaces)
  return spaces
}

/**
 * RPC `create_shared_space({ p_name, p_emoji, p_theme, p_default_visibility, p_member_cap })`.
 * In signed-out / unconfigured local preview, creates a local preview Space so all UI states work offline.
 */
export async function createSpace({ name, emoji, theme, defaultVisibility, memberCap }) {
  const cleanName = String(name || '').trim().slice(0, 40) || 'Squad Hub'
  const cleanEmoji = emoji || '👥'
  const cleanTheme = theme || 'sage'
  const cleanVis = validSpaceVisibility(defaultVisibility)
  const cleanCap = clampMemberCap(memberCap)

  if (!sessionUserId || !isNeonConfigured()) {
    const stamp = new Date().toISOString()
    const preview = normalizeSpace(
      {
        id: newId(),
        name: cleanName,
        emoji: cleanEmoji,
        theme: cleanTheme,
        default_visibility: cleanVis,
        member_cap: cleanCap,
        invite_code: randomInviteCode(),
        invite_revoked: false,
        created_by: LOCAL_PREVIEW_USER_ID,
        created_at: stamp,
        member_count: 1,
        localOnly: true,
      },
      { user_id: LOCAL_PREVIEW_USER_ID, role: 'admin', is_creator: true, auto_busy_classes: true, joined_at: stamp },
      1,
    )
    const next = [...readLocalPreviewSpaces(), preview]
    writeLocalPreviewSpaces(next)
    return preview
  }

  requireCloud('create a Space')
  const { data, error } = await neon.rpc('create_shared_space', {
    p_name: cleanName,
    p_emoji: cleanEmoji,
    p_theme: cleanTheme,
    p_default_visibility: cleanVis,
    p_member_cap: cleanCap,
  })
  if (error) throw friendlySpaceError(error, 'We couldn’t create that Space. Please try again.')

  const row = firstRow(data)
  const createdId = typeof row === 'string' ? row : (row?.id ?? row?.space_id ?? null)
  const spaces = await listMySpaces().catch(() => readSpacesCache())
  const found = createdId ? spaces.find((s) => s.id === String(createdId)) : spaces[spaces.length - 1]
  if (found) return found

  return normalizeSpace(
    {
      ...(typeof row === 'object' && row ? row : {}),
      id: createdId ?? newId(),
      name: cleanName,
      emoji: cleanEmoji,
      theme: cleanTheme,
      default_visibility: cleanVis,
      member_cap: cleanCap,
      created_by: sessionUserId,
    },
    { user_id: sessionUserId, role: 'admin', is_creator: true, auto_busy_classes: true },
    1,
  )
}

/** RPC `join_space_by_code({ p_code })`. */
export async function joinSpaceByCode(code) {
  const cleanCode = cleanInviteCode(code)
  if (!isValidInviteCode(cleanCode)) {
    throw spaceError('Please enter a 6-character invite code (letters and numbers).', null, 'invalid')
  }

  if (!isNeonConfigured()) {
    const match = readLocalPreviewSpaces().find((s) => s.inviteCode === cleanCode)
    if (!match) {
      throw spaceError(
        'That code doesn’t match an active Space. Double-check all 6 characters and try again.',
        null,
        'invalid',
      )
    }
    if (match.inviteRevoked) {
      throw spaceError(
        'That invite code was refreshed or revoked by a Space Admin. Ask them for the latest code or link.',
        null,
        'revoked',
      )
    }
    return match
  }

  requireCloud('join a Space')
  const { data, error } = await neon.rpc('join_space_by_code', { p_code: cleanCode })
  if (error) throw friendlySpaceError(error, 'We couldn’t join with that code. Please try again.')

  const row = firstRow(data)
  if (row && typeof row === 'object' && (row.ok === false || row.success === false)) {
    throw friendlySpaceError({ message: String(row.error ?? row.reason ?? row.message ?? 'invalid') })
  }
  const joinedId = typeof row === 'string' ? row : (row?.space_id ?? row?.id ?? null)
  const spaces = await listMySpaces().catch(() => readSpacesCache())
  return (
    (joinedId && spaces.find((s) => s.id === String(joinedId))) ||
    spaces.find((s) => s.inviteCode === cleanCode) || { id: joinedId ? String(joinedId) : null }
  )
}

function toSpaceRowPatch(patch = {}) {
  const row = {}
  if ('name' in patch) row.name = String(patch.name || '').trim().slice(0, 40) || 'Shared Space'
  if ('emoji' in patch) row.emoji = patch.emoji
  if ('theme' in patch) row.theme = patch.theme
  if ('defaultVisibility' in patch || 'default_visibility' in patch) {
    row.default_visibility = validSpaceVisibility(patch.defaultVisibility ?? patch.default_visibility)
  }
  if ('memberCap' in patch || 'member_cap' in patch) {
    row.member_cap = clampMemberCap(patch.memberCap ?? patch.member_cap)
  }
  return row
}

function applyLocalSpacePatch(space, patch = {}) {
  return {
    ...space,
    ...(patch.name !== undefined ? { name: String(patch.name || '').trim().slice(0, 40) || 'Shared Space' } : {}),
    ...(patch.emoji !== undefined ? { emoji: patch.emoji } : {}),
    ...(patch.theme !== undefined ? { theme: patch.theme } : {}),
    ...(patch.defaultVisibility !== undefined || patch.default_visibility !== undefined
      ? { defaultVisibility: validSpaceVisibility(patch.defaultVisibility ?? patch.default_visibility) }
      : {}),
    ...(patch.memberCap !== undefined || patch.member_cap !== undefined
      ? { memberCap: clampMemberCap(patch.memberCap ?? patch.member_cap) }
      : {}),
  }
}

/** Admin-only (RLS): rename, emoji/theme, default visibility, member cap. */
export async function updateSpaceSettings(spaceId, patch) {
  if (isLocalPreviewSpace(spaceId)) {
    return patchCachedSpace(spaceId, (space) => applyLocalSpacePatch(space, patch))
  }
  requireCloud('update this Space')
  const row = toSpaceRowPatch(patch)
  if (Object.keys(row).length === 0) return null
  const { data, error } = await neon.from('spaces').update(row).eq('id', spaceId).select()
  if (error) throw friendlySpaceError(error, 'We couldn’t save that Space setting.')
  if (Array.isArray(data) && data.length === 0) {
    throw spaceError('Only Space Admins can change these settings.', null, 'forbidden')
  }
  patchCachedSpace(spaceId, (space) => applyLocalSpacePatch(space, patch))
  return firstRow(data)
}

/** RPC `rotate_space_invite_code({ p_space_id, p_revoke })`. */
export async function rotateInviteCode(spaceId, revoke = false) {
  if (isLocalPreviewSpace(spaceId)) {
    const nextCode = revoke ? null : randomInviteCode()
    patchCachedSpace(spaceId, (space) => ({
      ...space,
      inviteCode: nextCode,
      inviteRevoked: Boolean(revoke),
    }))
    return { inviteCode: nextCode, inviteRevoked: Boolean(revoke) }
  }

  requireCloud(revoke ? 'revoke the invite code' : 'refresh the invite code')
  const { data, error } = await neon.rpc('rotate_space_invite_code', {
    p_space_id: spaceId,
    p_revoke: Boolean(revoke),
  })
  if (error) throw friendlySpaceError(error, 'We couldn’t update the invite code.')

  const row = firstRow(data)
  let code =
    typeof row === 'string' ? row : (row?.invite_code ?? row?.code ?? row?.new_code ?? null)

  // If the RPC returned void/boolean on refresh, read the updated `spaces` row for the fresh 6-char code.
  if (!revoke && !code) {
    const refreshed = await neon.from('spaces').select('*').eq('id', spaceId).maybeSingle()
    if (!refreshed.error && refreshed.data) {
      code = refreshed.data.invite_code ?? refreshed.data.code ?? null
    }
  }

  const normalized = {
    inviteCode: revoke ? (code ? String(code).toUpperCase() : null) : code ? String(code).toUpperCase() : null,
    inviteRevoked: Boolean(revoke),
  }
  patchCachedSpace(spaceId, (space) => ({
    ...space,
    inviteCode: revoke ? normalized.inviteCode : (normalized.inviteCode ?? space.inviteCode),
    inviteRevoked: normalized.inviteRevoked,
  }))
  return normalized
}

/**
 * RPC `get_space_members_roster({ p_space_id })` — returns an array of display-safe roster members.
 * Falls back cleanly to cached or local-preview members when offline.
 */
export async function getSpaceRoster(spaceId) {
  const sid = String(spaceId || '')
  if (!sid) return []

  const knownSpace = readSpacesCache().find((s) => s.id === sid) ?? null

  if (isLocalPreviewSpace(sid)) {
    const cached = readRosterCache(sid)
    if (cached && cached.length > 0) return cached
    const me = normalizeRosterMember(
      {
        user_id: LOCAL_PREVIEW_USER_ID,
        display_name: `${sessionDisplayName} (Preview)`,
        emoji: knownSpace?.emoji ?? '🌿',
        role: 'creator',
        is_creator: true,
        auto_busy_classes: knownSpace?.autoBusyClasses ?? true,
      },
      knownSpace,
    )
    return [me]
  }

  if (!canUseSpacesCloud()) {
    return readRosterCache(sid) ?? []
  }

  const { data, error } = await neon.rpc('get_space_members_roster', { p_space_id: sid })
  if (error) throw friendlySpaceError(error, 'We couldn’t load the member roster.')
  const members = (Array.isArray(data) ? data : data ? [data] : [])
    .map((row) => normalizeRosterMember(row, knownSpace))
    .sort((a, b) => {
      const rank = { creator: 0, admin: 1, member: 2 }
      return rank[a.role] - rank[b.role] || a.displayName.localeCompare(b.displayName)
    })

  writeRosterCache(sid, members)
  if (members.length > 0) {
    patchCachedSpace(sid, (space) => ({ ...space, memberCount: members.length }))
  }
  return members
}

function toMembershipPatch(patch = {}) {
  const row = {}
  if ('autoBusyClasses' in patch || 'auto_busy_classes' in patch) {
    row.auto_busy_classes = Boolean(patch.autoBusyClasses ?? patch.auto_busy_classes)
  }
  if ('statusTag' in patch || 'status_tag' in patch) {
    row.status_tag = (patch.statusTag ?? patch.status_tag) || null
  }
  return row
}

/** Updates the user's own `space_members` row (e.g. `auto_busy_classes`, `status_tag`). */
export async function updateMySpaceMembership(spaceId, patch) {
  const row = toMembershipPatch(patch)
  if (Object.keys(row).length === 0) return null

  patchCachedSpace(spaceId, (space) => ({
    ...space,
    ...('auto_busy_classes' in row ? { autoBusyClasses: row.auto_busy_classes } : {}),
    ...('status_tag' in row ? { statusTag: row.status_tag } : {}),
  }))

  if (isLocalPreviewSpace(spaceId)) return row

  requireCloud('update your Space preferences')
  const { data, error } = await neon
    .from('space_members')
    .update(row)
    .eq('space_id', spaceId)
    .eq(memberUserColumn, sessionUserId)
    .select()
  if (error) throw friendlySpaceError(error, 'We couldn’t save your Space preference.')
  return firstRow(data)
}

/** Admin-only (RLS): promote to co-admin (`'admin'`) or demote (`'member'`). */
export async function setMemberRole(spaceId, userId, role) {
  const nextRole = role === 'admin' ? 'admin' : 'member'
  if (isLocalPreviewSpace(spaceId)) return { role: nextRole }

  requireCloud('change member roles')
  const { data, error } = await neon
    .from('space_members')
    .update({ role: nextRole })
    .eq('space_id', spaceId)
    .eq(memberUserColumn, userId)
    .select()
  if (error) throw friendlySpaceError(error, 'We couldn’t change that member’s role.')
  if (Array.isArray(data) && data.length === 0) {
    throw spaceError('Only Space Admins can change roles (and the Creator’s role is fixed).', null, 'forbidden')
  }
  return firstRow(data)
}

/** Removes a non-creator member (Admin) or leaves the space (`userId` = current user). */
export async function removeMemberOrLeave(spaceId, userId = sessionUserId) {
  const targetUserId = userId ?? sessionUserId ?? LOCAL_PREVIEW_USER_ID
  const isLeavingSelf =
    !sessionUserId ? targetUserId === LOCAL_PREVIEW_USER_ID : String(targetUserId) === sessionUserId

  if (isLocalPreviewSpace(spaceId)) {
    if (isLeavingSelf) {
      writeLocalPreviewSpaces(readLocalPreviewSpaces().filter((s) => s.id !== String(spaceId)))
    }
    return
  }

  requireCloud(isLeavingSelf ? 'leave this Space' : 'remove members')
  const { error } = await neon
    .from('space_members')
    .delete()
    .eq('space_id', spaceId)
    .eq(memberUserColumn, targetUserId)
  if (error) throw friendlySpaceError(error, 'We couldn’t complete that membership change.')

  if (isLeavingSelf) {
    writeSpacesCache(readSpacesCache().filter((s) => s.id !== String(spaceId)))
  }
}

/** Creator-only (RLS): deletes the space. Personal tasks stay safe in each owner's planner. */
export async function deleteSpace(spaceId) {
  if (isLocalPreviewSpace(spaceId)) {
    writeLocalPreviewSpaces(readLocalPreviewSpaces().filter((s) => s.id !== String(spaceId)))
    return
  }
  requireCloud('delete this Space')
  const { error } = await neon.from('spaces').delete().eq('id', spaceId)
  if (error) throw friendlySpaceError(error, 'We couldn’t delete that Space.')
  writeSpacesCache(readSpacesCache().filter((s) => s.id !== String(spaceId)))
}

function readScopedListCache(storageKey, spaceId) {
  const cache = readJSON(storageKey, {})
  const key = sessionUserId ?? LOCAL_PREVIEW_USER_ID
  const entry = cache && typeof cache === 'object' ? cache[spaceId] : null
  return entry && entry.userId === key && Array.isArray(entry.rows) ? entry.rows : []
}

function writeScopedListCache(storageKey, spaceId, rows) {
  const cache = readJSON(storageKey, {})
  const next = cache && typeof cache === 'object' ? { ...cache } : {}
  next[spaceId] = {
    userId: sessionUserId ?? LOCAL_PREVIEW_USER_ID,
    savedAt: new Date().toISOString(),
    rows: Array.isArray(rows) ? rows : [],
  }
  const keys = Object.keys(next)
  if (keys.length > 12) for (const key of keys.slice(0, keys.length - 12)) delete next[key]
  writeJSON(storageKey, next)
}

/** RPC `get_space_hub_feed({ p_space_id })` — shared items (`busy_only` rows arrive title-less from DB). */
export async function getHubFeed(spaceId) {
  const sid = String(spaceId || '')
  if (!sid) return []
  if (!canUseSpacesCloud() || isLocalPreviewSpace(sid)) {
    return readScopedListCache(STORAGE_KEYS.hubFeedCache, sid)
  }
  const { data, error } = await neon.rpc('get_space_hub_feed', { p_space_id: sid })
  if (error) throw friendlySpaceError(error, 'We couldn’t load this Hub right now.')
  const rows = Array.isArray(data) ? data : []
  writeScopedListCache(STORAGE_KEYS.hubFeedCache, sid, rows)
  return rows
}

/** RPC `get_space_busy_classes({ p_space_id })` — anonymous Auto-Busy class blocks for opted-in members. */
export async function getHubBusyClasses(spaceId) {
  const sid = String(spaceId || '')
  if (!sid) return []
  if (!canUseSpacesCloud() || isLocalPreviewSpace(sid)) {
    return readScopedListCache(STORAGE_KEYS.hubBusyCache, sid)
  }
  const { data, error } = await neon.rpc('get_space_busy_classes', { p_space_id: sid })
  if (error) throw friendlySpaceError(error, 'We couldn’t load busy class blocks.')
  const rows = Array.isArray(data) ? data : []
  writeScopedListCache(STORAGE_KEYS.hubBusyCache, sid, rows)
  return rows
}

/** RPC `toggle_pin_space_task({ p_task_id, p_pinned })` — Space Admins pin group events. */
export async function togglePinTask(taskId, isPinned) {
  if (!sessionUserId || !isNeonConfigured()) {
    return { id: taskId, is_pinned: Boolean(isPinned) }
  }
  requireCloud('pin Hub items')
  const { data, error } = await neon.rpc('toggle_pin_space_task', {
    p_task_id: taskId,
    p_pinned: Boolean(isPinned),
  })
  if (error) throw friendlySpaceError(error, 'We couldn’t update that pin.')
  return firstRow(data)
}

/**
 * Executor map for `flushMutationQueue` covering queued Space preference & setting writes.
 */
export function buildSpaceSyncExecutors() {
  if (!sessionUserId) return {}
  return {
    'space_member:update': (item) =>
      updateMySpaceMembership(item.payload?.spaceId ?? item.recordId, item.payload?.patch ?? {}),
    'space:update': (item) =>
      updateSpaceSettings(item.payload?.spaceId ?? item.recordId, item.payload?.patch ?? {}),
  }
}
