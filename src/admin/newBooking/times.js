import { time } from '../calendarPresentation.js'

const range = (from, to) => `${time(from)}–${time(to)}`
const minutes = count => `${count} ${count === 1 ? 'minute' : 'minutes'}`

// Until when a client's hold lasts, in London time ("14:56").
const clock = iso => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/London' })

// Times clients have open on the booking page right now (admin_booking_times 'held'). They never stop the Admin (20261231100000_admin_over_holds.sql):
// this only says so. `start` is the time she has chosen that day, if any: the note then says whether it is one of them.
export function heldNote(day, start = null, duration = 0) {
  const held = day?.held || []
  if (!held.length) return ''
  const ranges = held.map(item => `${range(item.start, item.end)}${item.until ? ` (until ${clock(item.until)})` : ''}`).join(' and ')
  const chosen = start !== null && held.some(item => start < item.end && item.start < start + duration)
  const who = held.length > 1 ? 'Clients have' : 'A client has'
  return chosen
    ? `${who} ${ranges} open on the booking page right now. You can still book this time: it becomes yours, and they will be asked to choose another.`
    : `${who} ${ranges} open on the booking page right now. You can still book any time, ${held.length > 1 ? 'those' : 'that one'} included.`
}

// What is in the way of a start time, in plain words, or '' if nothing is. `day` is what the database says about that day
// (admin_booking_times): her working hours, what is booked, what is blocked, and the gap she normally keeps. A time a client is holding is
// not booked (it is listed apart, as 'held') and never in the way.
export function clashNote(start, duration, day) {
  const end = start + duration
  const hit = day.booked.find(item => start < item.end && item.start < end)
  if (!hit) return ''
  return `Clashes with the ${range(hit.start, hit.end)} appointment${hit.label ? ` for ${hit.label}` : ''}.`
}

// Why a time that does not clash is still not one of the usual times: what she is setting aside by choosing it.
export function unusualNotes(start, duration, day) {
  const end = start + duration
  const gap = day.buffer_minutes
  const notes = []
  if (!day.working.open) notes.push('This is not one of your working days.')
  else if (start < day.working.start || end > day.working.end) notes.push(`Outside your working hours (${range(day.working.start, day.working.end)}).`)
  for (const item of day.booked) {
    if (item.end <= start && start - item.end < gap) {
      const wait = start - item.end
      notes.push(`${wait ? `Only ${minutes(wait)} after` : 'Straight after'} the ${time(item.start)} appointment ends (your usual gap is ${minutes(gap)}).`)
    }
    if (item.start >= end && item.start - end < gap) {
      const wait = item.start - end
      notes.push(`${wait ? `Only ${minutes(wait)} before` : 'Straight before'} the ${time(item.start)} appointment starts (your usual gap is ${minutes(gap)}).`)
    }
  }
  for (const block of day.blocks) {
    if (start < block.end && block.start < end) notes.push(`During "${block.title}" (${range(block.start, block.end)}).`)
    // The weekly booking for a repeating client is made at a usual time; an unusual one elsewhere that day can leave that time no longer usual.
    else if (block.series) notes.push(`A repeating client's time (${range(block.start, block.end)}) is kept free this day. A booking at an unusual time may stop that week's repeat.`)
  }
  if (!notes.length) notes.push(day.booked.length ? 'The booking page offers times next to your appointments (before the first, after the last, or right next to one in a gap), not in the middle of a gap.' : 'Not your usual start time for this day.')
  return notes
}
