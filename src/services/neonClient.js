/**
 * Huddle — Neon Better Auth + Data API client wrapper (browser-safe).
 *
 * SECURITY.md boundaries:
 * - Only PUBLIC endpoints are read here (VITE_NEON_AUTH_URL, VITE_NEON_DATA_API_URL).
 *   Never add service-role keys, DB connection strings, GEMINI/GROQ keys, or any secret to VITE_* vars.
 * - Every query relies on PostgreSQL Row-Level Security; frontend filters are a convenience, not a guard.
 * - No background polling: helpers run only on explicit UI actions, mount, window focus, or reconnect.
 * - Errors are converted to plain-language messages; raw user payloads are never logged.
 */
import { createClient } from '@neondatabase/neon-js'
import { toRemoteProfileRow } from '../utils/profileModel.js'
import {
  toRemoteCommitmentRow,
  toRemoteSubtaskRow,
  toRemoteTaskRow,
} from '../utils/taskModel.js'

const AUTH_URL = import.meta.env.VITE_NEON_AUTH_URL
const DATA_API_URL = import.meta.env.VITE_NEON_DATA_API_URL

let clientInstance = null
let anonConfigClient = null

// Remembers any column names not present on a table so retries stay instant.
const unsupportedColumns = {
  profiles: new Set(),
  tasks: new Set(),
  task_subtasks: new Set(),
  recurring_commitments: new Set(),
}

// Tracks whether profiles PK is `id` or `user_id` and owner FK is `owner_id` or `user_id`.
let detectedProfileKey = 'id'
const detectedOwnerKey = {
  tasks: 'owner_id',
  task_subtasks: 'owner_id',
  recurring_commitments: 'owner_id',
}

export function isNeonConfigured() {
  return Boolean(AUTH_URL && DATA_API_URL)
}

/** Lazily creates a single shared client. Returns null when env vars are missing (local-only mode). */
export function getNeonClient() {
  if (clientInstance) return clientInstance
  if (!isNeonConfigured()) return null
  clientInstance = createClient({
    auth: { url: AUTH_URL },
    dataApi: { url: DATA_API_URL },
  })
  return clientInstance
}

/** Thin proxy so services can call `neon.rpc(fn, params)` or `neon.from(table)` cleanly. */
export const neon = {
  rpc(fnName, params = {}) {
    return requireClient().rpc(fnName, params)
  },
  from(table) {
    return requireClient().from(table)
  },
}

function requireClient() {
  const client = getNeonClient()
  if (!client) {
    throw new Error('Huddle isn’t connected to the cloud yet. Your plan is saved on this device.')
  }
  return client
}

function friendlyError(fallbackMessage, cause) {
  const error = new Error(fallbackMessage)
  if (cause) error.cause = cause
  return error
}

function friendlyAuthError(rawError, fallbackMessage) {
  const msg = String(rawError?.message || rawError?.statusText || '').toLowerCase()
  if (msg.includes('invalid email or password') || msg.includes('invalid credentials')) {
    return new Error('That email or password didn’t match. Try again or create an account.')
  }
  if (msg.includes('already exists') || msg.includes('already registered') || msg.includes('duplicate')) {
    return new Error('An account with this email already exists. Try signing in instead.')
  }
  if (msg.includes('password') && msg.includes('short')) {
    return new Error('Please choose a password with at least 8 characters.')
  }
  if (msg.includes('network') || msg.includes('fetch')) {
    return new Error('Couldn’t reach the sign-in service. You can continue offline anytime.')
  }
  return new Error(rawError?.message || fallbackMessage)
}

/** Extracts an unknown column name from PostgREST PGRST204 / Postgres 42703 messages. */
function parseMissingColumn(error) {
  const message = String(error?.message || error?.details || '')
  const pgrstMatch = message.match(/Could not find the '([^']+)' column/i)
  if (pgrstMatch) return pgrstMatch[1]
  const pgMatch = message.match(/column "([^"]+)" .*does not exist/i)
  if (pgMatch) return pgMatch[1]
  return null
}

function stripKnownUnsupported(table, payload) {
  const blocked = unsupportedColumns[table]
  if (!blocked || blocked.size === 0) return { ...payload }
  const next = {}
  for (const [key, value] of Object.entries(payload)) {
    if (!blocked.has(key)) next[key] = value
  }
  return next
}

/**
 * Executes a PostgREST mutation, automatically dropping any column not in the remote schema
 * (e.g., `course_or_tag` vs `course_or_subject`, `is_completed` vs `completed`).
 */
async function mutateWithColumnFallback(table, initialPayload, runMutation) {
  let payload = stripKnownUnsupported(table, initialPayload)
  for (let attempt = 0; attempt < 10; attempt += 1) {
    if (Object.keys(payload).length === 0) return { data: null, error: null }
    const result = await runMutation(payload)
    if (!result?.error) return result

    const missingCol = parseMissingColumn(result.error)
    if (missingCol && missingCol in payload) {
      unsupportedColumns[table]?.add(missingCol)
      // If `owner_id` doesn't exist, swap to `user_id` automatically.
      if (missingCol === 'owner_id' && !('user_id' in payload) && payload.owner_id) {
        detectedOwnerKey[table] = 'user_id'
        payload = { ...payload, user_id: payload.owner_id }
      }
      const rest = { ...payload }
      delete rest[missingCol]
      payload = rest
      continue
    }
    return result
  }
  return { data: null, error: new Error('Column negotiation exceeded retry limit.') }
}

/* ---------- Auth Helpers (Neon Better Auth) ---------- */

export async function getSessionUser() {
  const client = getNeonClient()
  if (!client) return null

  const result = await client.auth.getSession()
  if (result?.error) {
    throw friendlyError('We couldn’t check your sign-in right now.', result.error)
  }
  const data = result?.data ?? null
  return data?.user ?? data?.session?.user ?? null
}

export async function signUpWithEmail({ email, password, name }) {
  const client = requireClient()
  const cleanEmail = String(email || '').trim().toLowerCase()
  const cleanName = String(name || '').trim() || cleanEmail.split('@')[0] || 'Student'

  const result = await client.auth.signUp.email({
    email: cleanEmail,
    password,
    name: cleanName,
  })
  if (result?.error) {
    throw friendlyAuthError(result.error, 'We couldn’t create your account right now.')
  }
  const user = result?.data?.user ?? (await getSessionUser())
  return user
}

export async function signInWithEmail({ email, password }) {
  const client = requireClient()
  const cleanEmail = String(email || '').trim().toLowerCase()

  const result = await client.auth.signIn.email({
    email: cleanEmail,
    password,
  })
  if (result?.error) {
    throw friendlyAuthError(result.error, 'We couldn’t sign you in. Check your email and password.')
  }
  const user = result?.data?.user ?? (await getSessionUser())
  return user
}

export async function signOutUser() {
  const client = getNeonClient()
  if (!client) return
  const result = await client.auth.signOut()
  if (result?.error) {
    throw friendlyError('We couldn’t complete sign-out cleanly.', result.error)
  }
}

/* ---------- Profile & Config ---------- */

export async function ensureProfile(user, seedProfile = null) {
  if (!user?.id) throw friendlyError('Please sign in to set up your profile.')
  const client = requireClient()

  // Try `id` first, falling back to `user_id` if `profiles` keys by `user_id`.
  let selectRes = await client
    .from('profiles')
    .select('*')
    .eq(detectedProfileKey, user.id)
    .maybeSingle()

  if (selectRes.error && parseMissingColumn(selectRes.error) === detectedProfileKey) {
    detectedProfileKey = detectedProfileKey === 'id' ? 'user_id' : 'id'
    selectRes = await client
      .from('profiles')
      .select('*')
      .eq(detectedProfileKey, user.id)
      .maybeSingle()
  }

  if (selectRes.error) throw friendlyError('We couldn’t load your profile.', selectRes.error)
  if (selectRes.data) return selectRes.data

  const baseInsert = {
    [detectedProfileKey]: user.id,
    ...(seedProfile ? toRemoteProfileRow(seedProfile) : {}),
  }

  const insertRes = await mutateWithColumnFallback('profiles', baseInsert, (payload) =>
    client.from('profiles').insert(payload).select().single(),
  )

  if (insertRes.error) {
    if (insertRes.error.code === '23505') {
      const { data: raced, error: raceError } = await client
        .from('profiles')
        .select('*')
        .eq(detectedProfileKey, user.id)
        .single()
      if (raceError) throw friendlyError('We couldn’t load your profile.', raceError)
      return raced
    }
    throw friendlyError('We couldn’t set up your profile.', insertRes.error)
  }
  return insertRes.data
}

export async function updateRemoteProfile(userId, profile) {
  if (!userId) return null
  const client = requireClient()
  const patch = toRemoteProfileRow(profile)
  const { data, error } = await mutateWithColumnFallback('profiles', patch, (payload) =>
    client.from('profiles').update(payload).eq(detectedProfileKey, userId).select().maybeSingle(),
  )
  if (error) throw friendlyError('We couldn’t save your My Place settings to the cloud.', error)
  return data
}

export async function fetchAppConfig() {
  const client = requireClient()
  let result = await client.from('app_config').select('*').catch(() => null)

  // If signed out, try anonymous read in case public `app_config` RLS allows anonymous SELECT.
  if (!result || result.error) {
    if (!anonConfigClient && isNeonConfigured()) {
      anonConfigClient = createClient({
        auth: { url: AUTH_URL, allowAnonymous: true },
        dataApi: { url: DATA_API_URL },
      })
    }
    if (anonConfigClient) {
      result = await anonConfigClient.from('app_config').select('*').catch(() => null)
    }
  }

  if (!result || result.error) {
    throw friendlyError('We couldn’t load app settings.', result?.error)
  }

  const rows = Array.isArray(result.data) ? result.data : []
  const isKeyValue = rows.length > 0 && rows.every((row) => 'key' in row && 'value' in row)
  if (isKeyValue) {
    return rows.reduce((config, row) => ({ ...config, [row.key]: row.value }), {})
  }
  return rows.reduce((config, row) => ({ ...config, ...row }), {})
}

/* ---------- Tasks, Subtasks, and Recurring Commitments ---------- */

async function selectOwnedRows(table, userId, limit = 500) {
  const client = requireClient()
  const ownerCol = detectedOwnerKey[table] || 'owner_id'
  let res = await client.from(table).select('*').eq(ownerCol, userId).limit(limit)
  if (res.error && parseMissingColumn(res.error) === ownerCol) {
    // Table relies on RLS without an owner_id column (e.g., task_subtasks via task_id FK).
    res = await client.from(table).select('*').limit(limit)
  }
  return res
}

export async function fetchMyTasks(userId) {
  if (!userId) return []
  const { data, error } = await selectOwnedRows('tasks', userId, 500)
  if (error) throw friendlyError('We couldn’t load your latest tasks.', error)
  const rows = Array.isArray(data) ? data : []
  if (rows.length > 0 && rows[0] && typeof rows[0] === 'object' && !('category' in rows[0])) {
    unsupportedColumns.tasks?.add('category')
  }
  return rows
}

export async function upsertRemoteTask(userId, task) {
  if (!userId) return null
  const client = requireClient()
  const row = toRemoteTaskRow(task, userId)
  let { data, error } = await mutateWithColumnFallback('tasks', row, (payload) =>
    client.from('tasks').upsert(payload, { onConflict: 'id' }).select().maybeSingle(),
  )
  // If a linked Shared Space was deleted (or only existed in local preview), fall back to private so the task still saves.
  if (error && (String(error.code) === '23503' || String(error.code) === '42501') && row.shared_space_id) {
    const privateRow = { ...row, shared_space_id: null, visibility: 'private' }
    const retry = await mutateWithColumnFallback('tasks', privateRow, (payload) =>
      client.from('tasks').upsert(payload, { onConflict: 'id' }).select().maybeSingle(),
    )
    data = retry.data
    error = retry.error
  }
  if (error) throw friendlyError('We couldn’t sync that task right now.', error)
  return data
}

export async function deleteRemoteTask(taskId) {
  const client = requireClient()
  const { error } = await client.from('tasks').delete().eq('id', taskId)
  if (error) throw friendlyError('We couldn’t remove that task from the cloud.', error)
}

export async function fetchMySubtasks(userId) {
  if (!userId) return []
  const { data, error } = await selectOwnedRows('task_subtasks', userId, 1000)
  if (error) throw friendlyError('We couldn’t load your task steps.', error)
  return Array.isArray(data) ? data : []
}

export async function upsertRemoteSubtask(userId, subtask) {
  if (!userId) return null
  const client = requireClient()
  const row = toRemoteSubtaskRow(subtask, userId)
  const { data, error } = await mutateWithColumnFallback('task_subtasks', row, (payload) =>
    client.from('task_subtasks').upsert(payload, { onConflict: 'id' }).select().maybeSingle(),
  )
  if (error) throw friendlyError('We couldn’t sync that step right now.', error)
  return data
}

export async function deleteRemoteSubtask(subtaskId) {
  const client = requireClient()
  const { error } = await client.from('task_subtasks').delete().eq('id', subtaskId)
  if (error) throw friendlyError('We couldn’t remove that step from the cloud.', error)
}

export async function fetchMyCommitments(userId) {
  if (!userId) return []
  const { data, error } = await selectOwnedRows('recurring_commitments', userId, 300)
  if (error) throw friendlyError('We couldn’t load your weekly schedule.', error)
  return Array.isArray(data) ? data : []
}

export async function upsertRemoteCommitment(userId, commitment) {
  if (!userId) return null
  const client = requireClient()
  const row = toRemoteCommitmentRow(commitment, userId)
  const { data, error } = await mutateWithColumnFallback('recurring_commitments', row, (payload) =>
    client.from('recurring_commitments').upsert(payload, { onConflict: 'id' }).select().maybeSingle(),
  )
  if (error) throw friendlyError('We couldn’t sync that weekly commitment.', error)
  return data
}

export async function deleteRemoteCommitment(commitmentId) {
  const client = requireClient()
  const { error } = await client.from('recurring_commitments').delete().eq('id', commitmentId)
  if (error) throw friendlyError('We couldn’t remove that weekly commitment.', error)
}

/**
 * Executor map for `flushMutationQueue` (services/mutationQueue.js) covering Phase 1 entities.
 * Keys are `${entity}:${action}`; each executor receives the queued item.
 * Tasks always replay before subtasks (queue priority) so FK `task_id -> tasks.id` succeeds.
 */
export function buildCoreSyncExecutors(userId) {
  if (!userId) return {}
  return {
    'profile:upsert': (item) => (item.payload ? updateRemoteProfile(userId, item.payload) : null),
    'task:upsert': (item) => (item.payload ? upsertRemoteTask(userId, item.payload) : null),
    'task:delete': (item) => deleteRemoteTask(item.recordId),
    'subtask:upsert': (item) => (item.payload ? upsertRemoteSubtask(userId, item.payload) : null),
    'subtask:delete': (item) => deleteRemoteSubtask(item.recordId),
    'commitment:upsert': (item) => (item.payload ? upsertRemoteCommitment(userId, item.payload) : null),
    'commitment:delete': (item) => deleteRemoteCommitment(item.recordId),
  }
}
