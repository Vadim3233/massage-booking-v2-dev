import { dateLabel, money, time } from './calendarPresentation.js'

// The small picture for each kind of line.
export const ICONS = { cash: 'cash', bank: 'bank', gift: 'gift', booking: 'calendar', cancel: 'cross', people: 'users', other: 'bell', move: 'move',
  edit: 'edit', clock: 'clock', check: 'check', pin: 'pin', receipt: 'receipt', send: 'send' }

// How an alert ranks (ADR-127). Red: Vadim has something to do, worked out from the booking or voucher itself, so it stays until it is done. Orange: a
// client did something he has not seen yet. Green: everything else, kept as history and never counted.
export const RANK_WORDS = { red: 'Needs you', orange: 'Good to know', green: 'Done' }

const TODO = {
  health: ['Health note to check', 'people'], outside: ['Booking outside your areas', 'pin'], no_postcode: ['Booking with no postcode', 'pin'], cash: ['Wants to pay cash', 'cash'],
  transfer_said: ['Transfer to check', 'bank'], extra_said: ['Extra payment to check', 'bank'], refund: ['Refund to send', 'bank'],
  gift_transfer: ['Gift voucher transfer to check', 'gift'], gift_refund: ['Gift voucher refund to send', 'gift'],
}
export function todoLine(row) {
  const [what, kind] = TODO[row.reason] || ['Waiting for you', 'other']
  return { what, kind, who: [row.name || 'A client', row.date && `${dateLabel(row.date)} ${time(row.start_minutes)}`].filter(Boolean).join(' \u00b7 '), amount: row.amount == null ? '' : money(row.amount) }
}

// `todo` holds the ids of the red ones. A line about one of them is not said again as something new: it is already at the top.
export const rankOf = (item, todo) => (!item.unreadIds.length ? 'green' : todo.has(item.line.bookingId) || todo.has(item.head.payload?.gift_voucher_id) ? 'red' : 'orange')
