import { addDays, startOfDay } from './dates.js'

export const HUB_LANE_COUNT = 6

const LANE_DEFS = Array.from({ length: HUB_LANE_COUNT }, (_, idx) => ({
  index: idx,
  bgVar: `--lane-${idx}-bg`,
  fgVar: `--lane-${idx}-fg`,
  dotVar: `--lane-${idx}-dot`,
}))

/**
 * Deterministic member-to-lane mapping so every member keeps the same high-contrast color
 * across legend pills, capsule blocks, and detail sheets regardless of active filters.
 */
export function buildMemberLaneMap(roster = []) {
  const map = new Map()
  roster.forEach((member, idx) => {
    const id = String(member.userId)
    const lane = LANE_DEFS[idx % HUB_LANE_COUNT]
    map.set(id, lane)
  })
  return map
}

export function getMemberLane(laneMap, ownerId) {
  return laneMap?.get(String(ownerId)) ?? LANE_DEFS[0]
}

export function startOfWeekSunday(date) {
  const d = startOfDay(date)
  return addDays(d, -d.getDay())
}

export function buildSundayWeekDays(anchorDate) {
  const sun = startOfWeekSunday(anchorDate)
  return Array.from({ length: 7 }, (_, idx) => addDays(sun, idx))
}

export function formatSundayWeekRange(anchorDate) {
  const sun = startOfWeekSunday(anchorDate)
  const sat = addDays(sun, 6)
  const sameMonth = sun.getMonth() === sat.getMonth()
  const startFmt = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' }).format(sun)
  const endFmt = new Intl.DateTimeFormat(
    undefined,
    sameMonth ? { day: 'numeric' } : { month: 'short', day: 'numeric' },
  ).format(sat)
  return `${startFmt} – ${endFmt}`
}
