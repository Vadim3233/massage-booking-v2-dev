import { useEffect, useRef, useState } from 'react'
import { actionLabels, FIRST_BOOKING_RISK, isFirstBooking, methodSwitch, needsYou, paymentActions, paymentReviewApi } from './paymentReviewApi.js'
import { activeReminder, clearReminder, reminderChoices, reminderWhen, setReminder, useReminders } from './paymentReminders.js'
import ReminderDialog from './ReminderDialog.jsx'
import { clientName, dateLabel, money, time } from './calendarPresentation.js'
import { acquireBodyScrollLock } from './dialogScrollLock.js'
import { toast } from '../ui/toast.js'
import { bookingPayReference } from '../lib/payReference.js'

// The confirmation says what will be recorded, and its button says what happens: "Yes, £90.00 has arrived".
const CONSEQUENCES = {
  remove: 'Cancel this booking. Its time is released and it is recorded as cancelled. No charge is made and nothing is deleted.',
  approve: 'Approve cash and confirm the appointment. This does not record payment received.',
  verify: 'Check that the transfer has reached your bank. This records the payment as received and confirms the appointment.',
  payLater: 'Confirm the appointment now. The payment stays open until you mark it paid. The client is told the appointment is confirmed and what is still to pay.',
  receive: 'Confirm that you have actually received this cash payment.',
  receiveBank: 'Check that the transfer has reached your bank. This records the payment as received.',
}
// Changing how it is paid: what happens depends on whether the money has already been received.
const switchConsequence = (action, booking) => booking.booking_payments?.status === 'paid'
  ? `It stays paid. Only the way it was paid changes, to ${action === 'toCash' ? 'cash' : 'bank transfer'}, and the receipt is corrected to match. The client is not sent a message.`
  : action === 'toCash'
    ? 'The client pays cash at the appointment. Mark it received once you have it. The client is not sent a message.'
    : `The client pays by bank transfer, using the reference ${bookingPayReference(booking)}. Mark it paid once it arrives. The client is not sent a message.`
const SHORT = { verify: 'Verify', payLater: 'Pay later', approve: 'Approve', remove: 'Cancel', receive: 'Received', receiveBank: 'Received', toCash: 'Cash', toBank: 'Bank transfer' }
const confirmLabel = (action, booking) => ({
  remove: 'Yes, cancel this booking',
  approve: 'Yes, approve cash',
  verify: `Yes, ${money(booking.total_gbp)} has arrived`,
  payLater: 'Yes, confirm now',
  receive: `Yes, ${money(booking.total_gbp)} cash received`,
  receiveBank: `Yes, ${money(booking.total_gbp)} has arrived`,
  toCash: 'Yes, change to cash',
  toBank: 'Yes, change to bank transfer',
}[action])
const doneMessage = (action, booking) => ({
  remove: `Booking cancelled · ${clientName(booking)}`,
  approve: `Cash approved · ${clientName(booking)}`,
  verify: `Transfer verified · ${clientName(booking)} ${money(booking.total_gbp)}`,
  payLater: `Confirmed, payment to come · ${clientName(booking)}`,
  receive: `Cash received · ${clientName(booking)} ${money(booking.total_gbp)}`,
  receiveBank: `Transfer received · ${clientName(booking)} ${money(booking.total_gbp)}`,
  toCash: `Changed to cash · ${clientName(booking)}`,
  toBank: `Changed to bank transfer · ${clientName(booking)}`,
}[action])

function Confirmation({ action, booking, cancel, confirm, busy, api }) {
  const ref = useRef(null)
  const [trust, setTrust] = useState(null)
  useEffect(() => {
    if (!FIRST_BOOKING_RISK[action] || !api.trust) return undefined
    let live = true
    api.trust(booking.client_id || booking.clients?.id).then(row => { if (live) setTrust(row) }, () => {})
    return () => { live = false }
  }, [action, booking, api])
  const risky = Boolean(FIRST_BOOKING_RISK[action]) && isFirstBooking(trust)
  useEffect(() => {
    const opener = document.activeElement
    const dialog = ref.current
    dialog.showModal()
    const releaseScrollLock = acquireBodyScrollLock()
    return () => {
      if (dialog.open) dialog.close()
      releaseScrollLock()
      opener?.focus({ preventScroll: true })
    }
  }, [])
  return <dialog ref={ref} className="admin-confirm" aria-labelledby="payment-confirm-title" aria-describedby="payment-confirm-what" onCancel={event => { event.preventDefault(); event.stopPropagation(); if (!busy) cancel() }}>
    <h2 id="payment-confirm-title">{actionLabels[action]}?</h2>
    <div className="admin-confirm-summary"><strong>{clientName(booking)}</strong><span>{dateLabel(booking.date)} · {time(booking.start_minutes)}</span><b className="figure">{money(booking.total_gbp)}</b></div>
    <p id="payment-confirm-what">{CONSEQUENCES[action] || switchConsequence(action, booking)}</p>
    {risky && <p className="admin-field-error" role="status">{FIRST_BOOKING_RISK[action]}</p>}
    {(action === 'verify' || action === 'receiveBank') && bookingPayReference(booking) && <p className="admin-confirm-ref">Look for the reference <strong>{bookingPayReference(booking)}</strong> on your bank statement.</p>}
    <div className="admin-payment-buttons">
      <button className={action === 'remove' ? 'btn--danger-solid' : 'btn--primary'} disabled={busy} onClick={confirm}>{busy ? 'Saving…' : risky ? 'Confirm anyway' : confirmLabel(action, booking)}</button>
      <button className="btn--quiet" disabled={busy} onClick={cancel}>Go back</button>
    </div>
  </dialog>
}

// The one thing to do next is filled in; removing is outlined in red and kept apart from it.
function buttonClass(action, booking) {
  if (action === 'remove') return 'btn--danger'
  if (methodSwitch(booking) === action) return 'btn--quiet'
  const status = booking.booking_payments?.status
  if (action === 'approve' || (action === 'verify' && status === 'awaiting_verification') || (action === 'payLater' && status === 'awaiting_transfer')) return 'btn--primary'
  return ''
}

// `short` shows one word on each button (Verify, Cancel) where the card around it already says whose booking it is.
// `later` adds "Not yet" to a payment that needs the Admin: it puts the payment off until a time the Admin chooses (see paymentReminders.js).
// `switchMethod` also offers changing how it is paid (Change to cash / Change to bank transfer), on the booking itself.
// `onReminded` is called once that is done, so the screen can decide where focus goes when the payment has left it.
export default function PaymentActions({ booking, refresh, only, compact = false, short = compact, later = false, switchMethod = false, onReminded }) {
  const [confirmation, setConfirmation] = useState(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState(null)
  const locked = useRef(false)
  const request = useRef(null)
  const reminders = useReminders()
  const [choices, setChoices] = useState(null)
  async function submit() {
    if (locked.current) return
    locked.current = true; setBusy(true); setMessage(null)
    const action = confirmation
    const fingerprint = `${action}:${booking.updated_at}:${booking.booking_payments.updated_at}`
    if (request.current?.fingerprint !== fingerprint) request.current = { fingerprint, id: crypto.randomUUID() }
    try {
      await paymentReviewApi.act(action, booking, request.current.id)
      setConfirmation(null)
      setMessage({ text: doneMessage(action, booking) })
      toast(doneMessage(action, booking))
      await refresh()
    } catch (error) {
      setConfirmation(null)
      setMessage({ error: true, text: error.message })
      if (error.conflict) { try { await refresh() } catch { setMessage({ error: true, text: 'The booking changed. Could not refresh its status; please retry refresh.' }) } }
    } finally { locked.current = false; setBusy(false) }
  }
  const available = [...paymentActions(booking), ...(switchMethod && methodSwitch(booking) ? [methodSwitch(booking)] : [])].filter(action => !only || only.includes(action))
  const offerLater = later && needsYou(booking)
  const reminder = offerLater ? activeReminder(booking, reminders) : null
  function remind(choice) {
    setReminder(booking, choice.until)
    setChoices(null)
    toast(`Reminder set · ${clientName(booking)} · back ${reminderWhen(choice.until)}`, { action: { label: 'Undo', run: () => clearReminder(booking.id) } })
    onReminded?.()
  }
  // The same button is "Not yet" and then "Check now", so a keyboard user's focus stays where it was when a reminder is set.
  const laterButton = offerLater && <button key="later" type="button" className={`btn--later ${compact ? 'btn--small' : ''}`} aria-label={compact ? `${reminder ? 'Check now' : 'Not yet'}, ${clientName(booking)} ${money(booking.total_gbp)}` : undefined} disabled={busy} onClick={() => { if (reminder) clearReminder(booking.id); else { setMessage(null); setChoices(reminderChoices(booking)) } }}>{reminder ? 'Check now' : 'Not yet'}</button>
  if (!available.length && !offerLater && !message && !confirmation) return null
  return <div className={`admin-payment-actions ${compact ? 'is-compact' : ''}`}>
    <div className="admin-payment-buttons">{compact && laterButton}{available.map(action => <button key={action} className={`${buttonClass(action, booking)} ${compact ? 'btn--small' : ''}`} aria-label={compact ? `${actionLabels[action]}, ${clientName(booking)} ${money(booking.total_gbp)}` : short ? actionLabels[action] : undefined} disabled={busy} onClick={() => { setMessage(null); setConfirmation(action) }}>{short ? SHORT[action] : actionLabels[action]}</button>)}{!compact && laterButton}</div>
    {message && <p role={message.error ? 'alert' : 'status'}>{message.text}</p>}
    {confirmation && <Confirmation action={confirmation} booking={booking} api={paymentReviewApi} cancel={() => setConfirmation(null)} confirm={submit} busy={busy} />}
    {choices && <ReminderDialog booking={booking} choices={choices} cancel={() => setChoices(null)} choose={remind} />}
  </div>
}
