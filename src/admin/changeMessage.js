import { dateLabel, hasStarted, money, time } from './calendarPresentation.js'
import { bankLines, calendarLink, paymentWords, SIGN_OFF, shareValues } from './shareBooking.js'
import { whatsappBoldAmounts } from '../lib/moneyEmphasis.js'
import { wiseLines } from '../lib/wiseLink.js'
import { bookingPayReference } from '../lib/payReference.js'

// The message the Admin sends a client after a session was moved or cancelled (Vadim, 8 Dec 2026). Plan and previews:
// https://claude.ai/artifact/HWcnzWGGjdFvyASHA3dhjN
//   * Moved: Vadim never moves a session without agreeing it with the client first, so the message only confirms the new details, the same
//     whoever asked: no apology, no "if it doesn't suit you". The time the client knew before is shown under the new one.
//   * Cancelled: two versions, Vadim's own decision (sorry, and a way to rebook) or the client's request ("as you asked").
//   * The money is said for what actually happened (refund, late fee kept or due, a gift voucher given back) from the booking as the database
//     left it after the change, so the message never promises something the app did not record.
// Plain text WhatsApp shows well (*bold*), like the Share booking message, ending "Warm wishes, Vadim". Nothing is ever sent by itself.

const siteOrigin = () => (typeof window !== 'undefined' ? window.location.origin : '')
const paymentOf = booking => Array.isArray(booking.booking_payments) ? booking.booking_payments[0] : booking.booking_payments
const firstName = booking => booking.clients?.first_name?.trim() || ''
const dayAndTime = (date, start, minutes) => `${dateLabel(date).replace(',', '')}, ${time(start)}–${time(start + minutes)}`
const londonDay = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', day: 'numeric', month: 'short', year: 'numeric' })
// "Hours" of the free-cancellation window, from the database's own setting when it was read, 24 otherwise.
const windowWords = hours => `within ${Number(hours) > 0 ? Number(hours) : 24} hours`
const tidy = lines => lines.join('\n').replace(/\n{3,}/g, '\n\n').trim()

// A move, or an Edit booking that changed the day or time, in the booking's History (activityApi.booking: oldest first).
const isMove = row => (row.event_type === 'booking.rescheduled' || row.event_type === 'booking.services_changed')
  && row.payload?.from_date && (row.payload.from_date !== row.payload.to_date || String(row.payload.from_start_minutes) !== String(row.payload.to_start_minutes))
// The day and time the client knew before the latest move. Moves made within 10 minutes of each other count as one (the same rule as History),
// so a time the client never heard of is never shown. Null when there was no move, or when the booking is back at the time it was.
export function previousTime(rows, booking) {
  const moves = (rows || []).filter(isMove).sort((a, b) => String(a.at).localeCompare(String(b.at)))
  if (!moves.length) return null
  let first = moves.length - 1
  while (first > 0 && new Date(moves[first].at) - new Date(moves[first - 1].at) <= 10 * 60 * 1000) first -= 1
  const date = moves[first].payload.from_date
  const start = Number(moves[first].payload.from_start_minutes)
  if (!date || !Number.isFinite(start) || (date === booking.date && start === booking.start_minutes)) return null
  return { date, start }
}
// Whether Share should offer "Send the new time": the booking was moved, and the session is still to come.
export const movedLately = (rows, booking, now = new Date()) => booking.booking_status !== 'cancelled' && !hasStarted(booking, now) && Boolean(previousTime(rows, booking))

// The late fee line, only for a fee still due (one already paid or waived is not raised again).
const feeDue = booking => booking.late_fee_status === 'due' && Number(booking.late_fee_due_gbp) > 0

export function movedText(booking, { bank = null, was = null, freeHours = 24, origin = siteOrigin() } = {}) {
  const values = shareValues(booking, bank, null, origin)
  const name = firstName(booking)
  const payment = paymentWords(booking)
  const calendar = calendarLink(booking, origin)
  const minutes = booking.treatment_duration_minutes
  return tidy([
    `Hi${name ? ` ${name}` : ''}! Your massage has been rescheduled. Here are the new details:`,
    '',
    `📅 *${dayAndTime(booking.date, booking.start_minutes, minutes)}*`,
    ...(was ? [`(was ${dayAndTime(was.date, was.start, minutes)})`] : []),
    ...(values.address ? [`📍 ${values.address}`] : []),
    `💆 ${whatsappBoldAmounts(values.treatment)}`,
    '',
    ...(payment ? [`💷 *${payment}*`] : []),
    ...(bankLines(booking, bank) ? [bankLines(booking, bank)] : []),
    '',
    ...(feeDue(booking) ? [`As this change was ${windowWords(freeHours)}, a late fee of *${money(booking.late_fee_due_gbp)}* applies.`, ''] : []),
    ...(calendar ? [`🗓 Update your calendar: ${calendar}`, '(If you saved the old time, please delete it.)', ''] : []),
    'See you then!',
    '',
    SIGN_OFF,
  ])
}

// The details to pay a late cancellation fee to, with the session day as the reference, and the Wise line when one is saved.
function feeBank(booking, bank) {
  if (!bank?.configured) return ["Just let me know and I'll send you my bank details."]
  const lines = [`Name: ${bank.accountName}`, `Sort code: ${bank.sortCode}`, `Account: ${bank.accountNumber}`, `Reference: ${bookingPayReference(booking)}`]
  const wise = wiseLines(bank.wiseLink)
  if (wise.length) lines.push(wise[0])
  return lines
}

// What happens to the money after a cancellation, as lines of the message. `voucher` is the gift voucher that paid for the booking, read after
// the cancellation ({ status, expires_at }), or null.
export function cancelMoneyLines(booking, { bank = null, voucher = null, freeHours = 24 } = {}) {
  const payment = paymentOf(booking)
  const within = windowWords(freeHours)
  const lines = []
  if (booking.gift_voucher_id && voucher) {
    if (voucher.status === 'ready') lines.push(`🎁 Your gift voucher is back to use${voucher.expires_at ? `, valid until ${londonDay.format(new Date(voucher.expires_at))}` : ''}.`)
    else if (voucher.status === 'used') lines.push(`As it was ${within}, your gift voucher counts as used for this session.`)
  }
  const refund = Number(booking.refund_due_gbp) || 0
  const kept = booking.late_fee_status === 'received' ? Number(booking.late_fee_due_gbp) || 0 : 0
  if (payment?.status === 'paid') {
    const paid = Number(payment.amount_gbp) || 0
    if (refund > 0 && kept > 0) lines.push(`As it was ${within}, ${money(kept)} is kept for the late cancellation and *${money(refund)}* will be refunded to you. I'll let you know when it's sent.`)
    else if (refund > 0) lines.push(`💷 *Your ${money(refund)} will be refunded to you.* I'll let you know when it's sent.`)
    else if (kept > 0 && paid > 0) lines.push(`As it was ${within}, the ${money(paid)} you paid covers the late cancellation fee.`)
  } else if (payment?.status === 'refunded') {
    lines.push('💷 Your refund has been sent to you.')
  } else {
    const declared = Boolean(payment?.transfer_declared_at) && payment?.method === 'bank_transfer'
    if (feeDue(booking)) {
      const fee = money(booking.late_fee_due_gbp)
      if (declared) lines.push(`As it was ${within}, a late cancellation fee of *${fee}* applies. If you've already sent the payment, I'll take the fee from it and send you the rest.`)
      else lines.push(`As it was ${within}, a late cancellation fee of *${fee}* applies.`, ...feeBank(booking, bank))
    } else if (declared) {
      lines.push("If you've already sent the payment, I'll send it back to you.")
    }
  }
  return lines
}

// The client's other sessions that are still going ahead ("Sat 19 Dec 14:00"), so a client with several booked is never left wondering.
const othersLine = others => others.length
  ? `Your other ${others.length === 1 ? 'session is' : 'sessions are'} still on: ${others.map(other => `${dateLabel(other.date).replace(',', '')} ${time(other.start_minutes)}`).join(', ')}.`
  : ''

// Who asked for the cancellation: Vadim's own decision, or the client (in the app, through their AI assistant, or by asking Vadim).
export const cancelledByVadim = booking => booking.cancellation_initiated_by === 'admin'

export function cancelledText(booking, { bank = null, voucher = null, others = [], freeHours = 24, origin = siteOrigin() } = {}) {
  const name = firstName(booking)
  const when = `*${dateLabel(booking.date).replace(',', '')} at ${time(booking.start_minutes)}*`
  const moneyLines = cancelMoneyLines(booking, { bank, voucher, freeHours })
  const rebook = origin ? `${origin}/` : ''
  const stillOn = othersLine(others)
  const body = cancelledByVadim(booking)
    ? [
      `Hi${name ? ` ${name}` : ''}, I'm so sorry, I've had to cancel your massage on ${when}.`,
      '',
      ...moneyLines, ...(moneyLines.length ? [''] : []),
      ...(stillOn ? [stillOn, ''] : []),
      rebook ? `I'd love to see you another time. You can pick a new time here: ${rebook}` : "I'd love to see you another time.",
      "or just message me and I'll find one for you.",
    ]
    : [
      `Hi${name ? ` ${name}` : ''}, your massage on ${when} is cancelled, as you asked.`,
      '',
      ...moneyLines, ...(moneyLines.length ? [''] : []),
      ...(stillOn ? [stillOn, ''] : []),
      rebook ? `Whenever you'd like to book again: ${rebook}` : "Whenever you'd like to book again, just message me.",
    ]
  return tidy([...body, '', SIGN_OFF])
}

// Whether the "Tell <name>?" card follows a move or a cancellation: not for a session that has already happened (tidying up the past is not
// news to the client, as with the automatic emails).
export const worthTelling = (booking, now = new Date()) => !hasStarted(booking, now)
