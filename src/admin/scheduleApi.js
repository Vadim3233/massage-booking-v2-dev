import { supabase } from '../lib/supabase.js'

export const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']

// Whole and half hours from midnight, as the scheduling engine works in 30-minute steps.
export const timeOptions = (includeMidnightEnd = false) => {
  const options = []
  for (let minutes = 0; minutes <= (includeMidnightEnd ? 1440 : 1410); minutes += 30) options.push(minutes)
  return options
}
export const clock = minutes => minutes === 1440 ? '24:00' : `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`

// The same rules the database enforces, so mistakes are caught before saving with a plain sentence.
export function validateHours(entry) {
  if (!entry.available) return ''
  if (entry.start_minutes == null || entry.end_minutes == null) return 'Choose a start and an end time.'
  if (entry.start_minutes >= entry.end_minutes) return 'The end time must be after the start time.'
  if (entry.anchor_release_minutes != null && entry.start_mode !== 'fixed') return 'A release time needs a first appointment at a set time.'
  if (entry.start_mode === 'fixed') {
    if (entry.fixed_start_minutes == null) return 'Choose the time of the first appointment.'
    if (entry.fixed_start_minutes < entry.start_minutes || entry.fixed_start_minutes >= entry.end_minutes) return 'The first appointment must be inside your working hours.'
  }
  return ''
}
// A working day as a new one starts, and a day off, in the form the hours fields edit.
export const DEFAULT_HOURS = { available: true, start_minutes: 600, end_minutes: 1200, start_mode: 'flexible', fixed_start_minutes: null, anchor_release_minutes: null, schedule_mode: 'chain' }
export const DAY_OFF = { available: false, start_minutes: null, end_minutes: null, start_mode: 'flexible', fixed_start_minutes: null, anchor_release_minutes: null, schedule_mode: 'chain' }

// What is sent to the database for a day: a day off carries no times, no first appointment, no release time and no schedule mode,
// the first appointment time and release time only go with a set first appointment, and anything but flexible is a chain.
export const cleanDay = entry => ({
  available: Boolean(entry.available),
  start_minutes: entry.available ? entry.start_minutes : null,
  end_minutes: entry.available ? entry.end_minutes : null,
  start_mode: entry.available ? entry.start_mode : 'flexible',
  fixed_start_minutes: entry.available && entry.start_mode === 'fixed' ? entry.fixed_start_minutes : null,
  anchor_release_minutes: entry.available && entry.start_mode === 'fixed' ? (entry.anchor_release_minutes ?? null) : null,
  schedule_mode: entry.available && entry.schedule_mode === 'flexible' ? 'flexible' : 'chain',
})

// The parts of a date that are outside a day's working hours, which is where an existing booking would be left stranded.
export const conflictRanges = entry => entry.available ? [[0, entry.start_minutes], [entry.end_minutes, 1440]].filter(([from, to]) => to > from) : [[0, 1440]]

// The weekday of a date written as YYYY-MM-DD, counted as the usual week is stored: 1 is Monday and 7 is Sunday.
export const weekdayOf = date => { const day = new Date(`${date}T12:00:00Z`).getUTCDay(); return day === 0 ? 7 : day }

// What the usual week says for a date: its hours and its first appointment, or a day off. A special day starts from this,
// so only what is special about the day has to be changed.
export function usualHoursFor(date, weekly) {
  const row = weekly?.find(item => item.weekday === weekdayOf(date))
  if (!row?.available) return { available: false, start_minutes: null, end_minutes: null, start_mode: 'flexible', fixed_start_minutes: null, anchor_release_minutes: null, schedule_mode: 'chain' }
  return { available: true, start_minutes: row.start_minutes, end_minutes: row.end_minutes, start_mode: row.start_mode, fixed_start_minutes: row.fixed_start_minutes, anchor_release_minutes: row.anchor_release_minutes ?? null, schedule_mode: row.schedule_mode ?? 'chain' }
}

// A day's hours in one line, with its first appointment when that is set to a time.
export function hoursLine(entry) {
  if (!entry.available) return 'Day off'
  const hours = `${clock(entry.start_minutes)}–${clock(entry.end_minutes)}`
  const mode = entry.schedule_mode === 'flexible' ? ', flexible schedule' : ''
  if (entry.start_mode !== 'fixed') return `${hours}${mode}`
  const release = entry.anchor_release_minutes != null ? ` (released at ${clock(entry.anchor_release_minutes)} the day before)` : ''
  return `${hours}, first appointment at ${clock(entry.fixed_start_minutes)}${release}${mode}`
}

// A block runs from a date and time to a later date and time, like an event in a phone calendar.
export function validateBlock(block) {
  if (!block.start_date) return 'Choose a date.'
  if (!block.end_date) return 'Choose an end date.'
  if (block.kind === 'personal_event' && !block.title.trim()) return 'Give the personal event a name.'
  if (block.end_date < block.start_date) return 'The end date cannot be before the start date.'
  if (block.end_date === block.start_date && block.start_minutes >= block.end_minutes) return 'The end time must be after the start time.'
  if (daysBetween(block.start_date, block.end_date) > 366) return 'A block can cover up to a year.'
  return ''
}
export const daysBetween = (from, to) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000)

// Rows that share a group_id are one block; this describes it from its first start to its last end.
export function groupBlocks(rows) {
  const groups = new Map()
  for (const row of rows) groups.set(row.group_id, [...(groups.get(row.group_id) || []), row])
  return [...groups.values()].map(days => {
    const sorted = [...days].sort((a, b) => a.date.localeCompare(b.date) || a.start_minutes - b.start_minutes)
    const first = sorted[0], last = sorted.at(-1)
    return { group_id: first.group_id, kind: first.kind, title: first.title || '', notes: first.notes || '',
      start_date: first.date, start_minutes: first.start_minutes, end_date: last.date, end_minutes: last.end_minutes }
  })
}

// Freeing some days of a block over several days: the freed days' rows go, and what is left is split into one block per run of days
// next to each other, so each part reads as an ordinary block (from its first start to its last end). The first part keeps the block's
// group, every later part gets a new one. Rows are kept as they are, so a block with times keeps its first and last times.
export function planFreedDays(rows, freedDates, newGroupId = () => crypto.randomUUID()) {
  const freed = new Set(freedDates)
  const sorted = [...rows].sort((a, b) => a.date.localeCompare(b.date))
  const remove = sorted.filter(row => freed.has(row.date)).map(row => row.id)
  const runs = []
  let previous = null
  for (const row of sorted) {
    if (freed.has(row.date)) { previous = null; continue }
    if (previous && daysBetween(previous.date, row.date) === 1) runs.at(-1).push(row)
    else runs.push([row])
    previous = row
  }
  return { remove, regroup: runs.slice(1).map(run => ({ group_id: newGroupId(), ids: run.map(row => row.id) })) }
}

const failure = () => new Error('Could not save. Please check your connection and try again.')

export function createScheduleApi(client) {
  async function run(request) {
    const { data, error } = await request
    if (error) throw failure()
    return data
  }
  return {
    weekly: () => run(client.from('working_hours').select('weekday,available,start_minutes,end_minutes,start_mode,fixed_start_minutes,anchor_release_minutes,schedule_mode').order('weekday')),
    saveWeekly: entries => run(client.from('working_hours').upsert(entries.map(entry => ({ weekday: entry.weekday, ...cleanDay(entry) })), { onConflict: 'weekday' })),
    overrides: from => run(client.from('working_hours_overrides').select('date,available,start_minutes,end_minutes,start_mode,fixed_start_minutes,anchor_release_minutes,schedule_mode,note').gte('date', from).order('date').limit(200)),
    saveOverride: entry => run(client.from('working_hours_overrides').upsert({ date: entry.date, note: entry.note?.trim() || null, ...cleanDay(entry) }, { onConflict: 'date' })),
    deleteOverride: date => run(client.from('working_hours_overrides').delete().eq('date', date)),
    // The bookings that a change to a day's hours would leave in time that is no longer working time. The database counts the travel time around every
    // booking (right for blocked time), but working hours only have to hold the treatments: the first booking of a day often starts as the hours do,
    // with its travel before them. So only a booking that is itself in the time asked about is a clash.
    async conflicts(date, start, end) {
      const rows = await run(client.rpc('admin_schedule_conflicts', { p_date: date, p_start_minutes: start, p_end_minutes: end }))
      return (rows || []).filter(row => row.start_minutes < end && row.start_minutes + row.treatment_duration_minutes > start)
    },
    // One command saves every day of a block together; groupId replaces an existing block.
    saveBlock: (groupId, block) => run(client.rpc('admin_save_block_range', { p_group_id: groupId || null, p_kind: block.kind, p_title: block.title.trim() || null, p_notes: block.notes?.trim() || null,
      p_start_date: block.start_date, p_start_minutes: block.start_minutes, p_end_date: block.end_date, p_end_minutes: block.end_minutes })),
    rangeConflicts: block => run(client.rpc('admin_block_range_conflicts', { p_start_date: block.start_date, p_start_minutes: block.start_minutes, p_end_date: block.end_date, p_end_minutes: block.end_minutes })),
    blockGroup: groupId => run(client.from('calendar_blocks').select('id,group_id,kind,title,notes,date,start_minutes,end_minutes').eq('group_id', groupId).order('date')),
    blocksFrom: from => run(client.from('calendar_blocks').select('id,group_id,kind,title,notes,date,start_minutes,end_minutes').in('kind', ['blocked', 'personal_event']).gte('date', from).order('date').order('start_minutes').limit(800)),
    deleteBlock: groupId => run(client.from('calendar_blocks').delete().eq('group_id', groupId)),
    // Later parts move to their own group before the freed days go, so if the connection drops half way no day is ever freed by mistake:
    // the worst case is the block already split, with every day still blocked.
    async freeBlockDays(groupId, freedDates) {
      const rows = await run(client.from('calendar_blocks').select('id,group_id,date').eq('group_id', groupId))
      if (!rows?.length) throw new Error('This blocked time has already changed. Please close and open it again.')
      const plan = planFreedDays(rows, freedDates)
      // Changed elsewhere since it was opened: a day asked for is no longer in it, or nothing of it would be left. Nothing is changed then.
      if (freedDates.some(day => !rows.some(row => row.date === day)) || plan.remove.length >= rows.length) throw new Error('This blocked time has already changed. Please close and open it again.')
      for (const part of plan.regroup) await run(client.from('calendar_blocks').update({ group_id: part.group_id }).in('id', part.ids))
      if (plan.remove.length) await run(client.from('calendar_blocks').delete().in('id', plan.remove))
      return plan
    },
    // A day as 48 half hours, and saving the ones the Admin wants open (ADR-080). A refusal the database explains (a past day, a first appointment
    // that would be closed, the day changing while it was edited) is shown in its own words.
    // Each booking half hour also carries its booking's real times, which need not end on the half hour, for its label.
    async dayGrid(date) {
      const [rows, bookings] = await Promise.all([run(client.rpc('admin_day_grid', { p_date: date })),
        run(client.from('bookings').select('id,start_minutes,treatment_duration_minutes').eq('date', date))])
      const times = new Map((bookings || []).map(booking => [booking.id, [booking.start_minutes, booking.start_minutes + booking.treatment_duration_minutes]]))
      return (rows || []).map(row => times.has(row.booking_id) ? { ...row, booking_times: times.get(row.booking_id) } : row)
    },
    async saveDayGrid(date, open, closeHeld = false) {
      const { data, error } = await client.rpc('admin_save_day_grid', { p_date: date, p_open: open, p_close_held: closeHeld })
      if (error) throw ['22023', '55000'].includes(error.code) ? Object.assign(new Error(error.message), { code: error.code }) : failure()
      return data
    },
  }
}
export const scheduleApi = createScheduleApi(supabase)
