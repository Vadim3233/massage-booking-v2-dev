import { dateLabel, money, time } from './calendarPresentation.js'
import { windowText } from './waitlistApi.js'

// The small picture for each kind of line.
export const ICONS = { cash: 'cash', bank: 'bank', gift: 'gift', booking: 'calendar', cancel: 'cross', people: 'users', other: 'bell', move: 'move',
  edit: 'edit', clock: 'clock', check: 'check', pin: 'pin', receipt: 'receipt', send: 'send' }

// How an alert ranks (ADR-127). Red: Vadim has something to do, worked out from the booking or voucher itself, so it stays until it is done. Orange: a
// client did something he has not seen yet. Green: everything else, kept as history and never counted.
export const RANK_WORDS = { red: 'Needs you', orange: 'Good to know', green: 'Done' }

const TODO = {
  health: ['Health note to check', 'people'], outside: ['Booking outside your areas', 'pin'], no_postcode: ['Booking with no postcode', 'pin'], cash: ['Wants to pay cash', 'cash'],
  transfer_said: ['Transfer to check', 'bank'], extra_said: ['Extra payment to check', 'bank'], refund: ['Refund to send', 'bank'],
  waitlist: ['Waitlist: wants a time', 'clock'],
  gift_transfer: ['Gift voucher transfer to check', 'gift'], gift_refund: ['Gift voucher refund to send', 'gift'],
}
// "Sun 3 Jan \u00b7 17:00 to 18:30", or "Sun 3 Jan \u00b7 Any time of day".
export const waitlistWhen = row => `${dateLabel(row.date)} \u00b7 ${windowText(row.start_minutes, row.until_minutes)}`
export function todoLine(row) {
  const [what, kind] = TODO[row.reason] || ['Waiting for you', 'other']
  return { what, kind, who: [row.name || 'A client', row.kind === 'waitlist' ? waitlistWhen(row) : row.date && `${dateLabel(row.date)} ${time(row.start_minutes)}`].filter(Boolean).join(' \u00b7 '), amount: row.amount == null ? '' : money(row.amount) }
}

// What a red one already says, so its own alert is not listed or counted again (the same list as admin_unread_notification_count). Other news about
// the same booking, such as a move, is still new.
const ASKS = ['booking.created', 'booking.confirmed_pay_after', 'booking.cash_requested', 'booking.transfer_declared', 'booking.extra_reported']
const says = (red, { line, head }) => (red.kind === 'waitlist' ? red.id === head.payload?.waitlist_id : red.kind === 'gift' ? red.id === head.payload?.gift_voucher_id || red.id === head.gift_voucher_id
  : red.id === line.bookingId && (ASKS.includes(head.event_type) || (head.event_type === 'booking.health_answered' && red.reason === 'health')))
// Someone joining the waitlist is red while they wait; once offered a time, booked or past, it is history whether or not it was opened.
export const settledItem = (item, todo) => (item.head.event_type === 'waitlist.joined' && !todo.some(red => says(red, item)) ? { ...item, unreadIds: [], settled: true } : item)
// `todo` holds the red ones, as the database lists them.
export const rankOf = (item, todo) => (!item.unreadIds.length ? 'green' : todo.some(red => says(red, item)) ? 'red' : 'orange')
