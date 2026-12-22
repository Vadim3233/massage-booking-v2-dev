import { money } from '../booking/bookingDraft.js'
import { shortDay } from '../booking/payAfter.js'

// The one quiet line under a booking in Your bookings that says where its money stands: what it comes to and whether that is paid, still to
// pay or to be paid in cash, and, after a cancellation, a refund on its way or a late fee that is due. The words are the ones the booking's own
// page uses ("Payment received", "Cash on arrival"), shortened. `upcoming` is whether the booking is under Coming up: a cash booking that has
// been and gone no longer says to pay at the appointment. The tone is `ok` for money that is settled and `due` for money that still has to move
// (the line is `due` whenever any part of it is); anything else has none. A booking with nothing to say, such as a cancelled one with nothing
// owed either way, gets no line at all.
// A later session paid after the client's earlier one (ADR-097) says so, calmly, until that earlier day has passed (`today`, London time);
// then it is simply still to pay.
export function paymentLine(row, { upcoming = false, today = '' } = {}) {
  const total = Number(row.total_gbp) > 0 ? money(row.total_gbp) : ''
  // A gift voucher paid part or all of it (ADR-101): what the client still owes is only the rest (20261216100000).
  const gift = Number(row.gift_covered_gbp) > 0
  const owed = gift && row.amount_gbp != null ? money(row.amount_gbp) : total
  const parts = []
  let tone = ''
  const add = (text, kind = '') => {
    parts.push(text)
    if (kind === 'due' || (kind && !tone)) tone = kind
  }
  if (row.booking_status === 'cancelled') {
    if (row.payment_status === 'paid' && Number(row.refund_due_gbp) > 0) add(`Refund of ${money(row.refund_due_gbp)} on its way`, 'due')
    else if (row.payment_status === 'refunded') add('Refunded')
  } else if (total) {
    // Vadim has still to reply to this request, so nothing is asked for yet (ADR-126).
    if (row.waiting_for_reply && upcoming && (['awaiting_transfer', 'awaiting_verification'].includes(row.payment_status) || (row.payment_status === 'paid' && Number(row.balance_due_gbp) > 0))) add(`${total} · Nothing to pay yet`)
    // Paid, then made longer: what is still to come in shows until Vadim has it.
    else if (row.payment_status === 'paid' && Number(row.balance_due_gbp) > 0) add(`${total} · ${money(row.balance_due_gbp)} still to pay`, 'due')
    else if (row.payment_status === 'paid' && gift) add(Number(row.amount_gbp) > 0 ? `Gift voucher + ${owed} · Paid` : 'Paid by gift voucher', 'ok')
    else if (row.payment_status === 'paid') add(`${total} · Paid`, 'ok')
    else if (row.payment_status === 'approved' && upcoming) add(`${owed} · Pay in cash at your appointment`, 'due')
    else if (row.payment_status === 'approved' || row.payment_status === 'awaiting_approval') add(`${owed} · Cash`)
    else if (row.payment_status === 'awaiting_transfer' && upcoming && row.pay_after_date && row.pay_after_date >= today) add(`${owed} · Pay after your ${shortDay(row.pay_after_date)} session`)
    else if (row.payment_status === 'awaiting_transfer') add(`${owed} to pay by bank transfer`, 'due')
    else if (row.payment_status === 'awaiting_verification') add(owed)
    else if (row.payment_status === 'refunded') add('Refunded')
  }
  if (row.late_fee_status === 'due' && Number(row.late_fee_due_gbp) > 0) add(`Late fee of ${money(row.late_fee_due_gbp)} due`, 'due')
  return parts.length ? { text: parts.join(' · '), tone } : null
}
