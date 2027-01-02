import { healthWaiting } from './healthNote.js'
import { dateLabel, hasStarted, money, time } from './calendarPresentation.js'
import { whatsappNumber } from './contactLinks.js'
import { bookingSentence, treatmentNoun } from '../booking/bookingWords.js'
import { owedExtraMinutes } from './extraMinutes.js'
import { wiseLines } from '../lib/wiseLink.js'
import { whatsappBoldAmounts } from '../lib/moneyEmphasis.js'
import { bookingPayReference, combinedPayReference } from '../lib/payReference.js'

// The booking details the Admin sends a client, as plain text WhatsApp shows well (*bold* with single asterisks, no headings or HTML). This is the only
// place the message is made: "WhatsApp client" and "Share…" both use it. It never says the Admin's notes, the client's own phone or email, internal
// ids or the booking's history. The bank details are the ones the client's own booking page shows (bankFromSettings/chooseBank), passed in.

// How every message to a client ends.
export const SIGN_OFF = 'Warm wishes,\nVadim'

const paymentOf = booking => Array.isArray(booking.booking_payments) ? booking.booking_payments[0] : booking.booking_payments

// How the money stands, in a few plain words, with the amount when there is something to pay ("To pay: £193.00 by bank transfer").
// The standard message puts it in bold after a 💷.
export function paymentWords(booking) {
  const payment = paymentOf(booking)
  if (!payment) return ''
  // A health note Vadim has not looked at yet: he replies first, whatever is still to pay.
  if (healthWaiting(booking) && payment.status !== 'paid') return "Nothing to pay yet, I'll reply about your request first"
  // Outside the areas (or no postcode) and not confirmed yet: the client was told not to pay until Vadim has checked he can come.
  if (areaPending(booking)) return "Nothing to pay yet, I'll check I can come to you first"
  // Paid, with an extra still to pay by transfer (extra time, or a change that cost more): only the extra is asked for.
  if (extraDue(booking)) return `Still to pay: ${money(booking.balance_due_gbp)} for the extra, by bank transfer`
  const amount = money(Number(payment.amount_gbp ?? booking.total_gbp) || 0)
  const cash = payment.method === 'cash'
  return {
    paid: 'Paid, thank you',
    approved: cash ? `Cash at your appointment: ${amount}` : 'Payment approved',
    awaiting_approval: `Cash at your appointment: ${amount} (waiting for my OK)`,
    awaiting_transfer: `To pay: ${amount} by bank transfer`,
    awaiting_verification: "Bank transfer sent, I'm checking it",
    refunded: 'Refunded',
  }[payment.status] || ''
}

// A booking outside the areas (or with no postcode) that Vadim has not confirmed yet: the client is told not to pay yet (as on their own pages).
const areaPending = booking => Boolean(booking.area_check) && booking.booking_status === 'awaiting_transfer'
// Whether a bank transfer is still to be made, so the payment details go with the message: the booking's own transfer (not while an address
// is still being checked), or an extra still to pay on a paid booking.
export const transferDue = booking => {
  const payment = paymentOf(booking)
  return (payment?.method === 'bank_transfer' && payment.status === 'awaiting_transfer' && !areaPending(booking) && !healthWaiting(booking)) || extraDue(booking)
}

// The treatment, then the same sentence the client saw when booking: who, how long and the price ("Deep tissue: One 2-hour session for
// 1 person – £120.00"), so the number of people can never be misread. fillShareMessage puts the price in bold (*£120.00*) so it stands out.
function treatments(booking) {
  const sessions = [...(booking.booking_sessions || [])].sort((a, b) => a.position - b.position)
  if (!sessions.length) return [`${booking.treatment_duration_minutes} min`, money(booking.total_gbp)].join(' · ')
  const names = [...new Set(sessions.map(session => session.service_name_snapshot).filter(Boolean))].join(' + ') || 'Massage'
  return `${names}: ${bookingSentence(sessions.map(session => session.duration_minutes), booking.total_gbp, treatmentNoun(names))}`
}

// The Admin can reword the message (Settings › Share message), with these blanks and no others: the database refuses any other,
// so nothing but what is filled in here can ever be sent. Empty means the standard wording.
// {name} is the client's first name ("Hi Sarah!"); with no first name saved it is left out with the space before it ("Hi!"), and a line is never
// dropped for it alone.
export const SHARE_BLANKS = ['name', 'date', 'time', 'address', 'treatment', 'payment', 'cancellation', 'bank details', 'calendar']
// Short groups with small icons, so it reads at a glance on a phone (Vadim's choice, ADR-119): when, where and what; then the money, with the bank
// details and the Wise line under it only while a transfer is due; then the free-cancellation line, the calendar link and the sign-off.
export const STANDARD_SHARE_MESSAGE = 'Hi {name}! Thank you so much for booking with me, I\'m looking forward to seeing you.\n\n📅 *{date}, {time}*\n📍 {address}\n💆 {treatment}\n\n💷 *{payment}*\n{bank details}\n\n{cancellation}\n\n🗓 Add it to your calendar: {calendar}\n\nAny questions, just message me here. See you soon!\n\nWarm wishes,\nVadim'
export const SHARE_MESSAGE_LIMIT = 1000
const BLANK = /\{(name|date|time|address|treatment|payment|bank details|cancellation|calendar)\}/g

// What is wrong with a wording, in the words the database uses when it refuses one ('' when it can be saved).
export function shareMessageProblem(text) {
  const value = text.trim()
  if (value.length > SHARE_MESSAGE_LIMIT) return `The share message can be up to ${SHARE_MESSAGE_LIMIT} characters.`
  if (/[{}]/.test(value.replace(BLANK, ''))) return 'Only the blanks listed can be used, each in curly brackets.'
  return ''
}

// The details to pay to, short (the {payment} line above already says how much and that it is a bank transfer), with the Wise line when a
// link is saved. Nothing unless a transfer is still due.
export function bankLines(booking, bank) {
  if (!transferDue(booking) || !bank?.configured) return ''
  const lines = [`Name: ${bank.accountName}`, `Sort code: ${bank.sortCode}`, `Account: ${bank.accountNumber}`, `Reference: ${bookingPayReference(booking)}`]
  const wise = wiseLines(bank.wiseLink)
  if (wise.length) lines.push(wise[0])
  if (bank.note) lines.push(bank.note)
  return lines.join('\n')
}

// What each blank says for this booking.
// Until when the client can cancel or move for free, from the database's own rule (admin_cancellation_terms): only the date is put into words
// here. Nothing is said for a booking that can no longer change, or when the terms could not be read.
const londonDay = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', weekday: 'short', day: 'numeric', month: 'short' })
const londonTime = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
export function cancellationWords(terms) {
  if (!terms?.open || !terms.free_until) return ''
  if (terms.ended) return 'The free cancellation period has ended.'
  const until = new Date(terms.free_until)
  return `Free to cancel or move until ${londonDay.format(until).replace(',', '')}, ${londonTime.format(until)}. After that, the full price may be charged.`
}

// The "Add to your calendar" link: a page on this site where the client adds the appointment to Google Calendar, or to iPhone, Outlook and other
// calendars (server/calendarLink.js). `origin` is this site's address; without it, or without a booking id, the line is left out.
const siteOrigin = () => (typeof window !== 'undefined' ? window.location.origin : '')
export const calendarLink = (booking, origin = siteOrigin()) => (origin && booking.id ? `${origin}/calendar/${booking.id}` : '')

export function shareValues(booking, bank, terms, origin = siteOrigin()) {
  const end = booking.start_minutes + booking.treatment_duration_minutes
  return {
    name: booking.clients?.first_name?.trim() || '',
    date: dateLabel(booking.date).replace(',', ''),
    time: `${time(booking.start_minutes)}–${time(end)}`,
    address: booking.address_snapshot || '',
    treatment: treatments(booking),
    payment: paymentWords(booking),
    'bank details': bankLines(booking, bank),
    cancellation: cancellationWords(terms),
    calendar: calendarLink(booking, origin),
  }
}

// The wording with its blanks filled. A line whose blanks all have nothing to say (no address; no bank details when nothing is due) is left out,
// and so is a run of empty lines that leaves behind.
export function fillShareMessage(wording, values) {
  const lines = (wording?.trim() ? wording.trim() : STANDARD_SHARE_MESSAGE).split('\n').flatMap(line => {
    const blanks = line.match(BLANK)
    if (!blanks) return [line]
    // "Add it to your calendar: {calendar}" with no link to give says nothing, so it goes too.
    const others = blanks.filter(blank => blank !== '{name}')
    if (others.length && others.every(blank => !values[blank.slice(1, -1)])) return []
    const named = values.name ? line : line.replace(/ ?\{name\}/g, '')
    // The price in {treatment} is in bold, unless the Admin's wording already has the blank inside *bold* (an odd number of stars before it on
    // the line), where stars inside stars would show as stars.
    const filled = named.replace(BLANK, (_, name, at) => {
      const value = values[name] || ''
      const insideBold = (named.slice(0, at).match(/\*/g) || []).length % 2 === 1
      return name === 'treatment' && !insideBold ? whatsappBoldAmounts(value) : value
    })
    return filled.trim() ? [filled] : []
  })
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim()
}

export function shareText(booking, bank, wording = STANDARD_SHARE_MESSAGE, terms = null, origin = siteOrigin()) {
  return fillShareMessage(wording, shareValues(booking, bank, terms, origin))
}

// The payment reminder, for a client who pays later: after the session, a friendly note that the payment is still outstanding, with the bank details
// to pay it to and the reference ("If you've already sent it, please ignore this"). It is for a bank transfer not yet received, whether the client has
// said they sent it or not, once the appointment has started, and never for a cancelled or missed one. Nothing is sent by itself: it opens in
// WhatsApp, or is copied.
// It is also for an extra still to pay on a paid booking (extra time, or a change that cost more), once the session has started: it then asks
// for the extra only.
export const extraDue = booking => paymentOf(booking)?.status === 'paid' && Number(booking.balance_due_gbp) > 0
  && ['confirmed', 'completed'].includes(booking.booking_status) && !healthWaiting(booking)
export const reminderDue = (booking, now = new Date()) => {
  const payment = paymentOf(booking)
  return ((payment?.method === 'bank_transfer' && ['awaiting_transfer', 'awaiting_verification'].includes(payment.status)) || extraDue(booking))
    && !['cancelled', 'no_show'].includes(booking.booking_status) && hasStarted(booking, now)
}
// How long a session was, the way a client would say it: "1 hour", "2 hours", "90 min".
export function sessionLength(minutes) {
  const value = Number(minutes)
  if (!value) return ''
  return value % 60 === 0 ? `${value / 60} ${value === 60 ? 'hour' : 'hours'}` : `${value} min`
}
// One line naming a session so the client can recognise it and check their bank: "Fri 30 Oct, 15:30 · 1 hour" (owedSession), with what it comes
// to in a list of several: "Fri 30 Oct, 15:30 · 1 hour - £90.00" (owedLine). For an extra still to pay it names the extra: "Sat 15 Nov, 18:00 · extra 30 min".
export function owedSession(booking) {
  const extra = extraDue(booking)
  const length = extra ? (owedExtraMinutes(booking) ? `extra ${sessionLength(owedExtraMinutes(booking))}` : 'extra') : sessionLength(booking.treatment_duration_minutes)
  return `${dateLabel(booking.date).replace(',', '')}, ${time(booking.start_minutes)}${length ? ` · ${length}` : ''}`
}
export const owedLine = booking => `${owedSession(booking)} - ${money(owed(booking))}`
// The amount to pay, on a line of its own in bold with a money sign, so it is the first thing the client's eye finds: "💷 *To pay: £90.00*".
export const toPayLine = (label, amount) => `💷 *${label}: ${money(amount)}*`
// "Have Wise? Pay here: …" under the reference, after a blank line, when Vadim has saved his Wise link.
const wiseBlock = bank => { const lines = wiseLines(bank?.wiseLink); return lines.length ? ['', ...lines] : [] }
export function reminderText(booking, bank) {
  const first = booking.clients?.first_name?.trim()
  const details = bank?.configured
    ? [`Sort code: ${bank.sortCode}`, `Account number: ${bank.accountNumber}`, `Reference: ${bookingPayReference(booking)}`, ...wiseBlock(bank)].join('\n')
    : 'Let me know if you would like my bank details again.'
  return [
    extraDue(booking) && owedExtraMinutes(booking)
      ? `${first ? `Hi ${first}, thank` : 'Hi, thank'} you for staying a little longer! Just a quick note that payment for the extra time is still outstanding:`
      : extraDue(booking) ? `${first ? `Hi ${first}, hope` : 'Hi, hope'} you're feeling good after your session! Just a quick reminder that the extra for your booking is still outstanding:`
        : `${first ? `Hi ${first}, hope` : 'Hi, hope'} you're feeling good after your session! Just a quick reminder that payment for this session is still outstanding:`,
    '',
    owedSession(booking),
    toPayLine('To pay', owed(booking)),
    '',
    "Here are my details in case they're handy:",
    '',
    details,
    '',
    "If you've already sent it, please ignore this. Thanks so much!",
    '',
    SIGN_OFF,
  ].join('\n')
}

// One reminder for a client who owes for more than one booking: each session's date, time and length with what it comes to, the total (in bold on a
// line of its own), and the details to pay it all in one transfer, with one reference made of the session days ("12 Dec + 19 Dec", or "28 Nov to 26 Dec" for three or more). The bookings are the ones reminderDue accepts; they are listed by date.
export const owed = booking => extraDue(booking) ? Number(booking.balance_due_gbp) : Number(paymentOf(booking)?.amount_gbp ?? booking.total_gbp) || 0
export const owedTotal = bookings => bookings.reduce((sum, booking) => sum + owed(booking), 0)
// The client's bookings that a reminder can be sent for, earliest first, from any list of bookings (each needs its client_id).
export function dueForClient(bookings, clientId, now = new Date()) {
  if (!clientId) return []
  return bookings.filter(booking => booking.client_id === clientId && reminderDue(booking, now))
    .sort((a, b) => a.date.localeCompare(b.date) || a.start_minutes - b.start_minutes)
}
export function combinedReminderText(bookings, bank, firstName) {
  const sorted = [...bookings].sort((a, b) => a.date.localeCompare(b.date) || a.start_minutes - b.start_minutes)
  const first = String(firstName || '').trim()
  const lines = sorted.map(owedLine)
  const reference = combinedPayReference(sorted)
  const details = bank?.configured
    ? [`Sort code: ${bank.sortCode}`, `Account number: ${bank.accountNumber}`, `Reference: ${reference}`, ...wiseBlock(bank)].join('\n')
    : 'Let me know if you would like my bank details again.'
  return [
    `${first ? `Hi ${first}, hope` : 'Hi, hope'} you're feeling good after your sessions! Just a quick reminder that payment is still outstanding:`,
    '',
    ...lines,
    '',
    toPayLine('Total to pay', owedTotal(sorted)),
    '',
    "Here are my details in case they're handy:",
    '',
    details,
    '',
    "If you've already sent it, please ignore this. Thanks so much!",
    '',
    SIGN_OFF,
  ].join('\n')
}

// WhatsApp straight to the client's chat with the message in it, or nothing when the booking has no usable phone number.
export function whatsappShareLink(booking, text) {
  const number = whatsappNumber(booking.clients?.phone)
  return number ? `https://wa.me/${number}?text=${encodeURIComponent(text)}` : null
}

// A cancelled booking is not shared.
export const canShare = booking => booking.booking_status !== 'cancelled'
