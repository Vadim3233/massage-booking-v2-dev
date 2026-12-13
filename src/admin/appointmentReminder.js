import { dateLabel, hasStarted, money, shiftDate, time } from './calendarPresentation.js'
import { SIGN_OFF, bankLines, calendarLink, extraDue, sessionLength, transferDue } from './shareBooking.js'
import { treatmentNoun } from '../booking/bookingWords.js'

// "Send reminder" (Vadim, 13 Dec 2026, plan https://claude.ai/artifact/PuH2BcF6mYTN5SkQBbnktK): a friendly WhatsApp reminder of an
// appointment still to come, written for him from the booking. Nothing is sent by itself: it opens in WhatsApp, the phone's Share, or is
// copied, and he can still change it before sending. The morning-of reminder email (20261029100000_day_of_reminders.sql) is separate and
// automatic; this is the personal one. Like the Share message it never says Vadim's notes, the client's phone or email, or internal ids.

const londonDate = now => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)
const paymentOf = booking => Array.isArray(booking.booking_payments) ? booking.booking_payments[0] : booking.booking_payments

// A reminder is for a confirmed appointment whose start has not come yet. A booking still waiting for its transfer or cash OK to be confirmed
// keeps the ordinary Share message; cancelled, missed and past ones get nothing.
export const reminderOffered = (booking, now = new Date()) => booking?.booking_status === 'confirmed' && !hasStarted(booking, now)

// The Agenda's quick "Remind" is for today's and tomorrow's appointments, when a reminder is usually sent.
export function remindSoon(booking, now = new Date()) {
  if (!reminderOffered(booking, now)) return false
  const day = londonDate(now)
  return booking.date === day || booking.date === shiftDate(day, 1)
}

// "today", "tomorrow", or "on Sat 19 Dec".
export function dayWord(date, now = new Date()) {
  const day = londonDate(now)
  if (date === day) return 'today'
  if (date === shiftDate(day, 1)) return 'tomorrow'
  return `on ${dateLabel(date).replace(',', '')}`
}

// "Massage, 2 hours"; for several people "Massage for 2 people, 60 min each" or "(60 min + 90 min)".
export function treatmentLine(booking) {
  const sessions = [...(booking.booking_sessions || [])].sort((a, b) => a.position - b.position)
  if (!sessions.length) return sessionLength(booking.treatment_duration_minutes) ? `Massage, ${sessionLength(booking.treatment_duration_minutes)}` : ''
  const names = [...new Set(sessions.map(session => session.service_name_snapshot).filter(Boolean))].join(' + ') || 'Massage'
  const lengths = sessions.map(session => session.duration_minutes)
  if (lengths.length === 1) return `${names}, ${sessionLength(lengths[0])}`
  const each = lengths.every(minutes => minutes === lengths[0]) ? `${sessionLength(lengths[0])} each` : `(${lengths.map(sessionLength).join(' + ')})`
  return `${names} for ${lengths.length} people, ${each}`
}

// The money, in a line or two. `payAfter` is the earlier session a later one is paid after (several sessions, pay one at a time), while that
// session has not ended yet: then nothing is asked for early. Bank details go with it only while a transfer is really due.
export function reminderMoney(booking, bank, payAfter = null) {
  const payment = paymentOf(booking)
  if (!payment) return []
  if (extraDue(booking)) return [`💷 *Still to pay: ${money(booking.balance_due_gbp)} for the extra, by bank transfer*`, bankLines(booking, bank)].filter(Boolean)
  const amount = money(Number(payment.amount_gbp ?? booking.total_gbp) || 0)
  const cash = payment.method === 'cash'
  if (payment.status === 'paid') return [Number(booking.gift_covered_gbp) > 0 && !(Number(payment.amount_gbp) > 0) ? '🎁 Covered by your gift voucher' : '✅ Paid, thank you']
  if (payment.status === 'refunded') return []
  if (cash && ['approved', 'awaiting_approval'].includes(payment.status)) return [`💷 *Cash at your appointment: ${amount}*`]
  if (payment.status === 'awaiting_verification') return ["💷 Bank transfer sent, I'm checking it"]
  if (payment.method === 'bank_transfer' && payment.status === 'awaiting_transfer') {
    if (payAfter) return [`💷 Nothing to pay yet: please pay after your ${dateLabel(payAfter.date).replace(',', '')} session`]
    return [`💷 *To pay: ${amount} by bank transfer*`, transferDue(booking) ? bankLines(booking, bank) : ''].filter(Boolean)
  }
  return []
}

// "Free to cancel or move until Sat 12 Dec, 14:00" while that is still so. Once it has ended nothing is said: a reminder should feel friendly.
const londonDay = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', weekday: 'short', day: 'numeric', month: 'short' })
const londonTime = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
export function freeChangeLine(terms) {
  if (!terms?.open || !terms.free_until || terms.ended) return ''
  const until = new Date(terms.free_until)
  return `Free to cancel or move until ${londonDay.format(until).replace(',', '')}, ${londonTime.format(until)}.`
}

// The parts Vadim can leave out of a reminder (13 Dec 2026: "just a simple reminder, or add the payment information"). The day, time, treatment,
// greeting and sign-off always stay.
export const REMINDER_PARTS = [
  { key: 'payment', label: 'Payment' },
  { key: 'address', label: 'Address' },
  { key: 'cancellation', label: 'Free-cancellation time' },
  { key: 'calendar', label: 'Calendar link' },
]
export const ALL_PARTS = Object.fromEntries(REMINDER_PARTS.map(part => [part.key, true]))

// Which parts this booking has something to say for, so only those are offered as tick boxes.
export function reminderPartsAvailable(booking, { bank = null, terms = null, payAfter = null, origin } = {}) {
  const link = origin === undefined ? calendarLink(booking) : calendarLink(booking, origin)
  return { payment: reminderMoney(booking, bank, payAfter).length > 0, address: Boolean(booking.address_snapshot), cancellation: Boolean(freeChangeLine(terms)), calendar: Boolean(link) }
}

// Vadim's last choice, kept on this device; anything missing or unreadable counts as ticked.
const PARTS_KEY = 'vad-admin-reminder-parts'
export function savedParts(storage = globalThis.localStorage) {
  try { const saved = JSON.parse(storage?.getItem(PARTS_KEY) || '{}'); return { ...ALL_PARTS, ...Object.fromEntries(Object.entries(saved).filter(([key, value]) => key in ALL_PARTS && typeof value === 'boolean')) } } catch { return { ...ALL_PARTS } }
}
export function saveParts(parts, storage = globalThis.localStorage) {
  try { storage?.setItem(PARTS_KEY, JSON.stringify(parts)) } catch { /* Private mode: the choice just isn't remembered. */ }
}

export function appointmentReminderText(booking, { bank = null, terms = null, payAfter = null, origin, now = new Date(), parts = ALL_PARTS } = {}) {
  const include = { ...ALL_PARTS, ...parts }
  const first = booking.clients?.first_name?.trim()
  const when = dayWord(booking.date, now)
  const noun = treatmentNoun((booking.booking_sessions || []).map(session => session.service_name_snapshot).join(' ') || 'massage')
  const end = booking.start_minutes + booking.treatment_duration_minutes
  const link = origin === undefined ? calendarLink(booking) : calendarLink(booking, origin)
  const closing = when === 'today' ? `See you at ${time(booking.start_minutes)}!` : when === 'tomorrow' ? 'See you tomorrow!' : 'See you then!'
  const blocks = [
    [`Hi${first ? ` ${first}` : ''}! Just a friendly reminder of your ${noun} ${when} 😊`],
    [`📅 *${dateLabel(booking.date).replace(',', '')}, ${time(booking.start_minutes)}–${time(end)}*`, include.address && booking.address_snapshot ? `📍 ${booking.address_snapshot}` : '', treatmentLine(booking) ? `💆 ${treatmentLine(booking)}` : ''],
    include.payment ? reminderMoney(booking, bank, payAfter) : [],
    [include.cancellation ? freeChangeLine(terms) : ''],
    [include.calendar && link ? `🗓 Add it to your calendar: ${link}` : ''],
    [`Any questions, just message me here. ${closing}`],
    [SIGN_OFF],
  ].map(lines => lines.filter(Boolean).join('\n')).filter(Boolean)
  return blocks.join('\n\n')
}

// What the client has already been sent about this appointment, from the booking's History (admin_booking_activity), newest of each:
// the automatic morning email ('booking.reminder', only sent on the day) and reminders Vadim opened himself ('booking.reminder_shared').
// Only those since the booking last moved count, as an older one named the old time.
export function remindersSent(history) {
  // Compared as moments, not as text: the record's times can come with or without fractions of a second.
  const moment = row => Date.parse(row.at) || 0
  const rows = [...(history || [])].sort((a, b) => moment(a) - moment(b))
  const lastMove = rows.filter(row => ['booking.rescheduled', 'booking.services_changed'].includes(row.event_type)).pop()
  const after = lastMove ? rows.filter(row => moment(row) > moment(lastMove)) : rows
  const email = after.filter(row => row.event_type === 'booking.reminder' && !(row.sent || []).some(sent => sent?.status === 'failed')).pop()
  const own = after.filter(row => row.event_type === 'booking.reminder_shared').pop()
  return { emailedAt: email?.at || null, remindedAt: own?.at || null, remindedBy: own?.payload?.channel || null }
}

// "today at 08:00", "yesterday at 18:10", "Sat 12 Dec at 18:10".
export function whenSaid(at, now = new Date()) {
  const moment = new Date(at)
  const day = londonDate(moment)
  const hour = londonTime.format(moment)
  const today = londonDate(now)
  if (day === today) return `today at ${hour}`
  if (day === shiftDate(today, -1)) return `yesterday at ${hour}`
  return `${dateLabel(day).replace(',', '')} at ${hour}`
}

// The lines shown above the buttons, so a reminder is not sent twice.
export function alreadySentLines(sent, now = new Date()) {
  const lines = []
  if (sent?.emailedAt) lines.push(`Emailed automatically ${whenSaid(sent.emailedAt, now)}.`)
  if (sent?.remindedAt) lines.push(`You ${{ whatsapp: 'opened a reminder in WhatsApp', share: 'shared a reminder', copy: 'copied a reminder' }[sent.remindedBy] || 'sent a reminder'} ${whenSaid(sent.remindedAt, now)}.`)
  return lines
}
