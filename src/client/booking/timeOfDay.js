// Times of day read more easily in three short rows than in one long grid.
export const SLOT_GROUPS = [
  { key: 'morning', label: 'Morning', from: 0, until: 12 * 60 },
  { key: 'afternoon', label: 'Afternoon', from: 12 * 60, until: 17 * 60 },
  { key: 'evening', label: 'Evening', from: 17 * 60, until: 24 * 60 },
]

export function groupSlots(starts) {
  const sorted = [...starts].sort((a, b) => a - b)
  return SLOT_GROUPS
    .map(group => ({ key: group.key, label: group.label, slots: sorted.filter(start => start >= group.from && start < group.until) }))
    .filter(group => group.slots.length)
}

// How many times to draw in grey while a day loads: like the nearest day already known to have times, or, before any is known, two parts of
// a day with two rows each (between a nearly full day and an empty one, so whatever comes moves things least).
const USUAL_DAY = [6, 6]
export function ghostShape(date, days) {
  const known = Object.keys(days).filter(day => days[day].slots?.length)
  if (!date || !known.length) return USUAL_DAY
  const away = day => Math.abs(Date.parse(day) - Date.parse(date))
  const nearest = known.reduce((best, day) => (away(day) < away(best) ? day : best))
  return groupSlots(days[nearest].slots).map(group => group.slots.length)
}
