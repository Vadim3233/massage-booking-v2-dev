import HealthCheck from '../booking/components/HealthCheck.jsx'
import { deleteHealthQuestion, healthOutcome, healthPayload, healthProblem, healthWait, newHealthAnswer } from '../booking/healthCheck.js'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { dayParts } from '../booking/dateStrip.js'
import Icon from '../../ui/icons.jsx'
import { supabase } from '../../lib/supabase.js'
import { useClientAuth } from '../auth/useClientAuth.js'
import { useLinkProblem } from '../auth/linkProblem.js'
import AuthPanel from '../auth/AuthPanel.jsx'
import { dateLabel, londonDate, money, timeLabel } from '../booking/bookingDraft.js'
import DayTimePicker from '../booking/components/DayTimePicker.jsx'
import BookingSummary from '../booking/components/BookingSummary.jsx'
import { CopyValue, PayWithWise } from '../booking/components/BankDetails.jsx'
import { wiseLinkOf } from '../../lib/wiseLink.js'
import BankDetails from '../booking/components/BankDetails.jsx'
import { bankFromSettings, chooseBank, paymentConfig } from '../booking/paymentConfig.js'
import { bookingPayReference } from '../../lib/payReference.js'
import TelegramBox from '../booking/components/TelegramBox.jsx'
import { accountApi, createAccountApi, LINK_INVALID } from './accountApi.js'
import { cancelledOn } from './cancelledOn.js'
import { paymentLine } from './paymentLine.js'
import ChangePanel from './ChangePanel.jsx'
import { shortDay } from '../booking/payAfter.js'
import { downloadReceiptPdf } from '../../lib/receiptPdf.js'
import { useBookingRules } from '../bookingRules.js'
import { appointmentHello, useWhatsApp } from '../whatsapp.js'
import WhatsAppButton from '../WhatsAppButton.jsx'
import '../booking/booking.css'
import './account.css'

const STATUS_TEXT = {
  awaiting_transfer: 'Waiting for your bank transfer', awaiting_payment_verification: "Transfer sent — I'll check it shortly",
  awaiting_cash_approval: "Cash request — I'll confirm it soon", confirmed: 'Confirmed', completed: 'Completed', cancelled: 'Cancelled', no_show: 'Missed',
}
const CHIP = {
  awaiting_transfer: 'needs', awaiting_payment_verification: 'wait', awaiting_cash_approval: 'wait', confirmed: 'ok', completed: 'done', cancelled: 'cancel', no_show: 'noshow',
}
const HEADING = { ...STATUS_TEXT, confirmed: 'Your appointment is confirmed', completed: 'Your appointment is complete', cancelled: 'Your appointment is cancelled', no_show: 'This appointment was missed' }
const OPEN = ['awaiting_transfer', 'awaiting_payment_verification', 'awaiting_cash_approval', 'confirmed']
// A later session not confirmed yet (ADR-097) is not waiting for a transfer.
const statusText = (status, payAfterDate, waiting) => (waiting && status !== 'confirmed' && OPEN.includes(status) ? "I'll reply to your request soon" : status === 'awaiting_transfer' && payAfterDate ? 'To be confirmed' : STATUS_TEXT[status])
const londonStamp = value => new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(value))

// The private link in a booking email is /account?booking=<id>#key=<code>. The code is kept for this tab only (so a reload still works)
// and is taken out of the address bar, so a copied address or a screenshot does not carry it.
const keptCode = id => `vad-booking-link:${id}`
function readLink() {
  const booking = new URLSearchParams(window.location.search).get('booking')
  if (!booking) return { booking: null, key: '' }
  // A mail app can add a full stop or a bracket after an address it shows as text, so only the letters and digits of a code count.
  let key = (new URLSearchParams(window.location.hash.replace(/^#/, '')).get('key') || '').match(/^[0-9a-f]*/)[0]
  if (!key) { try { key = sessionStorage.getItem(keptCode(booking)) || '' } catch { /* Storage can be unavailable. */ } }
  return { booking, key }
}

// "Massage, Massage" reads better as "Massage × 2".
function servicesLabel(text) {
  const counts = new Map()
  for (const name of String(text || 'Massage').split(', ')) counts.set(name, (counts.get(name) || 0) + 1)
  return [...counts].map(([name, count]) => (count > 1 ? `${name} × ${count}` : name)).join(', ')
}

function Terms({ terms, action }) {
  if (!terms) return <p role="status">Checking your options…</p>
  if (!terms.can_change) return <p>This appointment can no longer be changed online. Please contact Vadim.</p>
  // A booking paid with a gift voucher, inside the late window: cancelling uses the voucher up, and it can't be moved online.
  if (terms.gift_late) return action === 'cancel'
    ? <p className="account-note account-note--fee" role="status">This is inside {terms.free_cancellation_hours ?? 24} hours of your appointment, so cancelling now uses up your gift voucher.</p>
    : <p className="account-note" role="status">This appointment was paid with a gift voucher. Within {terms.free_cancellation_hours ?? 24} hours of it, it can't be moved online. Please message Vadim.</p>
  const fee = Number(action === 'cancel' ? terms.cancel_fee_gbp : terms.reschedule_fee_gbp)
  return fee > 0
    ? <p className="account-note account-note--fee" role="status">This is inside {terms.free_cancellation_hours ?? 24} hours of your appointment, so a late fee of <strong>{money(fee)}</strong> applies. I can still make this change for you now.</p>
    : <p className="account-note" role="status">No charge. Changes are free until {londonStamp(terms.free_until)}.</p>
}

function CancelPanel({ booking, terms, done, back, refresh, api }) {
  const [reason, setReason] = useState('')
  const [agreed, setAgreed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const request = useRef(null)
  const fee = Number(terms.cancel_fee_gbp)
  const mustAgree = fee > 0 || Boolean(terms.gift_late)
  async function submit(event) {
    event.preventDefault()
    if (busy || (mustAgree && !agreed)) return
    setBusy(true); setError('')
    const key = JSON.stringify([booking.id, fee, reason])
    if (request.current?.key !== key) request.current = { key, id: crypto.randomUUID() }
    try { done(await api.cancel(booking.id, request.current.id, fee, reason.trim())) }
    catch (failure) { setError(failure.message); if (failure.refresh) { setAgreed(false); refresh() } }
    finally { setBusy(false) }
  }
  return <form className="panel" onSubmit={submit}>
    <h2 tabIndex={-1}>Cancel this appointment?</h2>
    <Terms terms={terms} action="cancel" />
    <label>Anything you would like me to know? (optional)<textarea maxLength={500} value={reason} disabled={busy} onChange={event => setReason(event.target.value)} /></label>
    {mustAgree && <label className="check"><input type="checkbox" checked={agreed} disabled={busy} onChange={event => setAgreed(event.target.checked)} />{terms.gift_late
      ? `I understand my gift voucher will be used up${fee > 0 ? ` and a late fee of ${money(fee)} will apply` : ''}.` : `I understand a late fee of ${money(fee)} will apply.`}</label>}
    {error && <p role="alert" className="error">{error}</p>}
    <div className="actions">
      <button type="button" className="btn--primary" disabled={busy} onClick={back}>Keep my appointment</button>
      <button type="submit" className="btn--danger" disabled={busy || (mustAgree && !agreed)}>{busy ? 'Cancelling…' : 'Cancel appointment'}</button>
    </div>
  </form>
}

function ReschedulePanel({ booking, terms, rules, done, back, refresh, api }) {
  const [chosen, setChosen] = useState(null)
  const [agreed, setAgreed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const request = useRef(null)
  const fee = Number(terms.reschedule_fee_gbp)
  async function submit(event) {
    event.preventDefault()
    if (busy || !chosen || (fee > 0 && !agreed)) return
    setBusy(true); setError('')
    const key = JSON.stringify([booking.id, chosen.date, chosen.start, fee])
    if (request.current?.key !== key) request.current = { key, id: crypto.randomUUID() }
    try { done(await api.reschedule(booking.id, request.current.id, chosen.date, chosen.start, fee)) }
    catch (failure) { setError(failure.message); if (failure.refresh) { setAgreed(false); refresh() } }
    finally { setBusy(false) }
  }
  return <form className="panel" onSubmit={submit}>
    <h2 tabIndex={-1}>Choose a new time</h2>
    <Terms terms={terms} action="reschedule" />
    {terms.gift_ends && <p className="account-note">Your gift voucher ends on {new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', weekday: 'short', day: 'numeric', month: 'long' }).format(new Date(terms.gift_ends))}, so please choose a day before then.</p>}
    <DayTimePicker key={booking.id} horizonDays={rules.horizonDays} dateLabel="New date" loadDay={(date) => api.availability(booking.id, date)}
      selected={chosen} onPick={(date, start) => { setChosen({ date, start }); setError('') }} emptyMessage="There are no times on that day. Please try another date." />
    {chosen && <p className="account-note" role="status">New time: <strong>{dayParts(chosen.date).long}, {timeLabel(chosen.start)}–{timeLabel(chosen.start + booking.treatment_duration_minutes)}</strong></p>}
    {fee > 0 && <label className="check"><input type="checkbox" checked={agreed} disabled={busy} onChange={event => setAgreed(event.target.checked)} />I understand a late fee of {money(fee)} will apply.</label>}
    {error && <p role="alert" className="error">{error}</p>}
    <div className="actions">
      <button type="button" disabled={busy} onClick={back}>Back</button>
      <button type="submit" className="btn--primary" disabled={busy || !chosen || (fee > 0 && !agreed)}>{busy ? 'Saving…' : 'Move my appointment'}</button>
    </div>
  </form>
}

// The receipt for this booking, once the payment has been received: a PDF to keep, or to send to a health insurer.
// Nothing is shown when there is no receipt, or when it cannot be fetched (the booking itself still shows).
function ReceiptDownload({ id, api }) {
  const [receipt, setReceipt] = useState(null)
  const [state, setState] = useState('')
  useEffect(() => {
    let live = true
    api.receipt(id).then(found => { if (live) setReceipt(found) }, () => {})
    return () => { live = false }
  }, [api, id])
  if (!receipt) return null
  async function download() {
    setState('busy')
    try { await downloadReceiptPdf(receipt); setState('') } catch { setState('failed') }
  }
  const valid = receipt.standing?.status === 'paid'
  return <section className="panel account-receipt" aria-label="Receipt">
    <p><strong>Receipt {receipt.number}</strong><br />{valid
      ? 'A PDF with the treatment, what you paid and the practitioner\'s professional details, for your records or a health insurance claim.'
      : 'This receipt is kept for your records. Its PDF says why it no longer shows a payment.'}</p>
    <button className="btn--quiet" disabled={state === 'busy'} onClick={download}>{state === 'busy' ? 'Making the PDF…' : 'Download receipt (PDF)'}</button>
    {state === 'failed' && <p role="alert" className="error">Could not make the PDF. Please check your connection and try again.</p>}
  </section>
}

// A booking still waiting for its bank transfer: how much, the bank details (for a signed-in client) and the reference, which is the session day
// (ADR-121). A later session whose earlier one is still to come shows "Nothing to pay yet" instead, and an address or a health note being checked shows nothing.
const transferDue = booking => booking.booking_payments?.method === 'bank_transfer' && booking.booking_payments?.status === 'awaiting_transfer'
  && ['awaiting_transfer', 'confirmed'].includes(booking.booking_status) && !booking.area_check && booking.health?.state !== 'ask'
  && !(booking.pay_after_session && booking.pay_after_session.date >= londonDate())
const fallbackBank = paymentConfig(import.meta.env)
function TransferToPay({ booking, api, linked }) {
  const [bank, setBank] = useState(null)
  useEffect(() => {
    let live = true
    Promise.resolve(api.bankDetails?.()).then(row => { if (live && !linked) setBank(chooseBank(bankFromSettings(row), fallbackBank)) }, () => { if (live && !linked) setBank(fallbackBank) })
    return () => { live = false }
  }, [api, linked])
  const amount = money(booking.booking_payments.amount_gbp ?? booking.total_gbp)
  const reference = bookingPayReference(booking)
  return <section className="panel account-extra" aria-labelledby="transfer-title">
    <h2 id="transfer-title">To pay: <span className="figure">{amount}</span></h2>
    <p>Please pay by bank transfer with the day of your session, <strong>{reference}</strong>, as the reference, so I know which session you're paying for.</p>
    {bank?.configured ? <BankDetails bank={bank} reference={reference} amount={amount} />
      : <dl className="prices bank-list bank-reference"><CopyValue label="Payment reference" value={reference} /></dl>}
    {!bank?.configured && <p className="fine">My bank details are in the email I sent you. If you need them again, just ask me.</p>}
    <p className="fine">Already sent it? Then there's nothing more to do: I'll confirm as soon as it arrives.</p>
  </section>
}

// The health question for a booking that was not asked: one Vadim made, or one with a person added since (ADR-126). It goes away once answered,
// and never appears if the question cannot be loaded.
function HealthQuestion({ booking, api, id, done }) {
  const [form, setForm] = useState(null)
  const [answer, setAnswer] = useState(newHealthAnswer)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const names = [...booking.booking_sessions].sort((a, b) => a.position - b.position).map(session => session.recipient_name)
  useEffect(() => {
    let live = true
    api.healthForm().then(row => { if (live) setForm(row) }, () => {})
    return () => { live = false }
  }, [api])
  if (!form) return null
  async function save() {
    const problem = healthProblem(form, answer, names.length)
    setError(problem)
    if (problem) return
    setBusy(true)
    try { await api.answerHealth(id, healthPayload(form, answer, names.length)); done() } catch (failure) { setError(failure.message) }
    setBusy(false)
  }
  const outcome = healthOutcome(form, answer)
  return <section className="panel account-health">
    <HealthCheck form={form} names={names} answer={answer} change={next => { setAnswer(next); setError('') }} hint="Tap only if one applies, then save." />
    {error && <p role="alert" className="error">{error}</p>}
    <button className="btn--primary btn--block" disabled={busy} onClick={save}>{busy ? 'Saving…' : outcome === 'none' ? 'None of these apply' : 'Save my answer'}</button>
  </section>
}

// "Delete my health answers", under the health line (ADR-128): asks once, then deletes. Shown only while there is something to delete.
function DeleteHealth({ scope, api, id, done }) {
  const [asking, setAsking] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const keep = useRef(null)
  const open = useRef(null)
  const returning = useRef(false)
  // Asking moves to the safe choice; keeping them moves back to the button that was pressed.
  useEffect(() => {
    if (asking) keep.current?.focus()
    else if (returning.current) { returning.current = false; open.current?.focus() }
  }, [asking])
  async function remove() {
    setBusy(true); setError('')
    try { await api.deleteHealth(id); done() } catch (failure) { setError(failure.message); setBusy(false) }
  }
  if (!asking) return <button ref={open} className="btn--quiet btn--small account-health-delete" onClick={() => setAsking(true)}>Delete my health answers</button>
  const [question, detail] = deleteHealthQuestion(scope)
  return <div role="group" aria-labelledby="health-delete-title" aria-describedby="health-delete-detail" className="account-health-ask">
    <p id="health-delete-title"><strong>{question}</strong></p>
    <p id="health-delete-detail">{detail}</p>
    {error && <p role="alert" className="error">{error}</p>}
    <div className="actions">
      <button ref={keep} disabled={busy} onClick={() => { returning.current = true; setError(''); setAsking(false) }}>Keep them</button>
      <button className="btn--danger" disabled={busy} onClick={remove}>{busy ? 'Deleting…' : 'Yes, delete them'}</button>
    </div>
  </div>
}

// An extra still to pay on a paid booking (extra time, or a change that cost more): how much, the bank details and reference to pay it, and
// "I've sent it", which tells Vadim to check his bank. Once said, it says so instead.
function ExtraToPay({ booking, api, id, done }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const bank = booking.extra_bank
  const reference = bookingPayReference(booking)
  async function sent() {
    setBusy(true); setError('')
    try { await api.reportExtraSent(id); done() } catch (failure) { setError(failure.message) }
    setBusy(false)
  }
  return <section className="panel account-extra" aria-labelledby="extra-title">
    <h2 id="extra-title">Still to pay: <span className="figure">{money(booking.balance_due_gbp)}</span></h2>
    <p>{booking.booking_extensions?.length ? 'For your extra time. ' : ''}Please pay it by bank transfer, using the reference below.</p>
    {bank?.sort_code && bank?.account_number ? <dl className="prices bank-list">
      {bank.account_name && <CopyValue label="Account name" value={bank.account_name} />}
      {bank.bank_name && <div><dt>Bank</dt><dd><span>{bank.bank_name}</span></dd></div>}
      <CopyValue label="Sort code" value={bank.sort_code} />
      <CopyValue label="Account number" value={bank.account_number} />
      <CopyValue label="Payment reference" value={reference} />
    </dl> : <p className="fine">If you need my bank details, just ask me. Use the reference {reference}.</p>}
    {bank?.sort_code && bank?.account_number && <PayWithWise link={wiseLinkOf(bank.wise_link)} amount={money(booking.balance_due_gbp)} reference={reference} then={booking.balance_reported_at ? '' : `Then come back and press "I've sent the ${money(booking.balance_due_gbp)}".`} />}
    {booking.balance_reported_at
      ? <p className="account-note" role="status">Thank you. I'll check my bank and let you know if anything is missing.</p>
      : <button className="btn--primary" disabled={busy} onClick={sent}>{busy ? 'Saving…' : `I've sent the ${money(booking.balance_due_gbp)}`}</button>}
    {error && <p role="alert" className="error">{error}</p>}
  </section>
}

// One booking, with what can be done to it. `linked` means it was opened from the private link in an email, with no sign-in: there is
// no list of other bookings to go back to then.
function Manage({ id, rules, close, changed, api, linked = false, whatsapp = null }) {
  const [booking, setBooking] = useState(null)
  const [terms, setTerms] = useState(null)
  const [mode, setMode] = useState('view')
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [reload, setReload] = useState(0)
  // Opening the cancel or change form, and coming back from it, moves the reader to what is now on screen.
  const shown = useRef(false)
  useEffect(() => {
    if (shown.current) setTimeout(() => document.querySelector(mode === 'view' ? '.booking-main h1' : '.booking-main form h2')?.focus({ preventScroll: true }), 0)
    shown.current = true
  }, [mode])
  const load = useCallback(() => setReload(value => value + 1), [])
  useEffect(() => {
    let live = true
    api.booking(id).then(async fresh => {
      const next = OPEN.includes(fresh.booking_status) ? await api.terms(id) : { can_change: false }
      if (live) { setBooking(fresh); setTerms(next); setError('') }
    }).catch(failure => { if (live) setError(failure.message) })
    return () => { live = false }
  }, [api, id, reload])
  function done(result, text) {
    setMode('view'); setMessage(result ? text : '')
    load(); changed()
  }
  const signIn = linked && <p className="fine">If you have an account, you can <a href="/account">sign in</a> to see all your bookings.</p>
  if (!booking) return <>
    <h1 tabIndex={-1}>Your <em>appointment</em></h1>
    <section className="panel">
      {error ? <><p role="alert" className="error">{error}</p>{error !== LINK_INVALID && <button onClick={load}>Try again</button>}</> : <p role="status">Loading your appointment…</p>}
      {linked ? <p><a href="https://vadmassage.com">Contact Vadim</a></p> : <button onClick={close}>Back to your bookings</button>}
    </section>
    {error && signIn}
  </>
  const open = OPEN.includes(booking.booking_status)
  const owes = Number(booking.late_fee_due_gbp) > 0 && booking.late_fee_status === 'due'
  const cancelledAt = cancelledOn(booking.cancelled_at)
  return <section>
    {!linked && <button className="btn--quiet btn--small account-back" onClick={close}><Icon name="left" size={20} />Your bookings</button>}
    {/* A booking outside the areas (or with no postcode) waits for Vad to look before anything is paid. */}
    <h1 tabIndex={-1}>{booking.area_check && booking.booking_status === 'awaiting_transfer' ? "I'm checking your address"
      : booking.health?.state === 'ask' && booking.booking_status !== 'confirmed' && open ? "I'm looking at your request"
      : booking.pay_after_session && booking.booking_status === 'awaiting_transfer' ? (booking.pay_after_session.auto_confirm === false ? "I'll confirm this soon"
        : `I'll confirm this with your ${shortDay(booking.pay_after_session.date)} session`) : HEADING[booking.booking_status]}</h1>
    {booking.booking_status === 'cancelled' && cancelledAt && <p className="account-cancelled-on">{cancelledAt}</p>}
    {message && <p role="alert" className="account-note">{message}</p>}
    {mode === 'view' && <>
      {/* Linking Telegram is done as the signed-in client, so it is not offered on a page opened from the email link, where nobody has signed in. */}
      {open && !linked && <TelegramBox />}
      {booking.pay_after_session && open && booking.booking_payments?.status === 'awaiting_transfer' && booking.pay_after_session.date >= londonDate()
        && <p className="account-note">Nothing to pay yet. After your {shortDay(booking.pay_after_session.date)} session, I'll send you the details to pay {money(booking.total_gbp)} for this one.</p>}
      {open && booking.health?.state === 'ask' && <p className="account-note">{healthWait(booking.health)} Nothing to pay until I reply.</p>}
      {open && booking.health?.needed && <HealthQuestion booking={booking} api={api} id={id} done={load} />}
      {open && transferDue(booking) && <TransferToPay booking={booking} api={api} linked={Boolean(linked)} />}
      <BookingSummary booking={booking} emailHint healthAction={booking.health?.can_delete && <DeleteHealth scope={booking.health.can_delete} api={api} id={id} done={() => { setMessage('Your health answers are deleted.'); load() }} />} />
      <ReceiptDownload id={id} api={api} />
      {owes && <p className="account-note account-note--fee">A late fee of {money(booking.late_fee_due_gbp)} is due for this appointment. I will be in touch about it.</p>}
      {booking.booking_status === 'cancelled' && Number(booking.refund_due_gbp) > 0 && <p className="account-note">A refund of {money(booking.refund_due_gbp)} is due to you. I'll send it soon.</p>}
      {/* After a change to the booking: money back on its way, or a little more to pay. */}
      {booking.booking_status !== 'cancelled' && Number(booking.refund_due_gbp) > 0 && booking.booking_payments?.status === 'paid' && <p className="account-note">After your change, {money(booking.refund_due_gbp)} is on its way back to you.</p>}
      {Number(booking.balance_due_gbp) > 0 && booking.booking_payments?.status === 'paid' && booking.health?.state !== 'ask' && (booking.booking_extensions?.some(extra => extra.pay_by === 'transfer') || booking.booking_payments.method === 'bank_transfer'
        ? <ExtraToPay booking={booking} api={api} id={id} done={load} />
        : <p className="account-note account-note--fee">{booking.booking_payments.method === 'cash'
          ? `After your change, please have the extra ${money(booking.balance_due_gbp)} ready in cash at your appointment.`
          : `After your change, ${money(booking.balance_due_gbp)} more is to pay by bank transfer. The details are in the email I sent you.`}</p>)}
      {open && terms?.can_change && <>
        <Terms terms={terms} action="reschedule" />
        <div className="actions">{!terms.gift_late && <button className="btn--primary" onClick={() => setMode('reschedule')}>Change the time</button>}<button className="btn--danger" onClick={() => setMode('cancel')}>Cancel appointment</button></div>
        <button className="btn--tonal btn--block" onClick={() => setMode('change')}>Change who's coming, treatment or length</button>
      </>}
      {open && terms && !terms.can_change && <p>This appointment can no longer be changed online. Please contact Vadim.</p>}
    </>}
    {mode === 'cancel' && terms && <CancelPanel api={api} booking={booking} terms={terms} back={() => setMode('view')} refresh={load} done={result => done(result, 'Your appointment is cancelled.')} />}
    {mode === 'change' && <ChangePanel api={api} booking={booking} rules={rules} back={() => setMode('view')} done={result => done(result, 'Your booking has been changed. I have sent you the new details.')} />}
    {mode === 'reschedule' && terms && <ReschedulePanel api={api} booking={booking} terms={terms} rules={rules} back={() => setMode('view')} refresh={load} done={result => done(result, 'Your appointment has been moved.')} />}
    {whatsapp ? <WhatsAppButton number={whatsapp} text={appointmentHello(booking)} note="A question about this appointment, or running late?" /> : <p><a href="https://vadmassage.com">Contact Vadim</a></p>}
    {signIn}
  </section>
}

function BookingList({ open }) {
  const [rows, setRows] = useState(null)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let live = true
    accountApi.list().then(list => { if (live) { setRows(list); setError('') } }, failure => { if (live) setError(failure.message) })
    return () => { live = false }
  }, [attempt])
  if (error) return <><p role="alert" className="error">{error}</p><button onClick={() => setAttempt(value => value + 1)}>Try again</button></>
  if (!rows) return <p role="status">Loading your bookings…</p>
  const today = londonDate()
  const upcoming = rows.filter(row => OPEN.includes(row.booking_status) && row.date >= today).reverse()
  const earlier = rows.filter(row => !upcoming.includes(row))
  // Under the treatment, one line on where the money stands (see paymentLine.js); a booking with nothing to say has none.
  const item = (row, isUpcoming) => {
    const pay = paymentLine(row, { upcoming: isUpcoming, today })
    return <li key={row.id}>
      <button className="tile account-booking" onClick={() => open(row.id)}>
        <span className="account-when">{dateLabel(row.date)} · {timeLabel(row.start_minutes)}</span>
        <span className="account-what">{servicesLabel(row.services)} · {row.treatment_duration_minutes} min</span>
        {pay && <span className={`account-pay${pay.tone ? ` account-pay--${pay.tone}` : ''}`}>{pay.text}</span>}
        <span className={`chip chip--${row.booking_status === 'awaiting_transfer' && (row.pay_after_date || row.waiting_for_reply) ? 'wait' : CHIP[row.booking_status] || 'done'} account-status`}>{statusText(row.booking_status, row.pay_after_date, row.waiting_for_reply)}</span>
      </button>
    </li>
  }
  return <>
    <h2 className="section-title">Coming up</h2>
    {upcoming.length ? <ul role="list" className="account-list">{upcoming.map(row => item(row, true))}</ul> : <p>You have no upcoming appointments. <a href="/">Book a treatment</a></p>}
    {upcoming.length > 0 && <>
      <p className="fine">You pay for one session at a time. After each session I'll send you the details to pay for the next one.</p>
      <a className="btn btn--tonal btn--block" href="/?another=1">Book another session</a>
    </>}
    {earlier.length > 0 && <><h2 className="section-title">Earlier</h2><ul role="list" className="account-list">{earlier.map(row => item(row, false))}</ul></>}
    <p className="fine">Use Claude, ChatGPT or another AI assistant? <a href="/book-with-ai">Book with your AI assistant</a>.</p>
    <p className="fine">Questions? <a href="/faq">Read the answers</a>.</p>
  </>
}

export default function AccountApp() {
  const auth = useClientAuth(supabase)
  const whatsapp = useWhatsApp(supabase)
  // An email link that was used already, or has run out, brings the person back here with the reason in the address.
  const linkProblem = useLinkProblem()
  const [start, setStart] = useState(readLink)
  const [selected, setSelected] = useState(start.booking)
  // A second link opened in this same tab changes only the part after the #, which does not reload the page: take the new code up.
  useEffect(() => {
    const changed = () => { if (new URLSearchParams(window.location.hash.replace(/^#/, '')).get('key')) setStart(readLink()) }
    window.addEventListener('hashchange', changed)
    return () => window.removeEventListener('hashchange', changed)
  }, [])
  // Opened from the private link in an email: that one booking, on any device, with no sign-in (and whoever happens to be signed in here is ignored).
  const linked = Boolean(start.booking && start.key)
  const linkApi = useMemo(() => (linked ? createAccountApi(supabase, { bookingId: start.booking, key: start.key }) : null), [linked, start])
  useEffect(() => {
    if (!linked) return
    // The code leaves the address only once it is kept for this tab. Where storage is unavailable it stays, so a reload still opens the booking.
    let kept = false
    try { sessionStorage.setItem(keptCode(start.booking), start.key); kept = true } catch { /* Storage can be unavailable. */ }
    if (kept && window.location.hash) window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`)
  }, [linked, start])
  const opened = useRef(false)
  useEffect(() => {
    const before = document.title
    document.title = `${selected ? 'Your appointment' : 'Your bookings'} · VadMassage`
    if (opened.current) setTimeout(() => document.querySelector('.booking-main h1')?.focus({ preventScroll: true }), 0)
    opened.current = true
    return () => { document.title = before }
  }, [selected])
  const [revision, setRevision] = useState(0)
  const rules = useBookingRules(supabase)
  function select(id) {
    setSelected(id)
    const url = new URL(window.location.href)
    if (id) url.searchParams.set('booking', id); else url.searchParams.delete('booking')
    window.history.replaceState(null, '', url)
  }
  return <div className="booking-shell">
    <header className="brand"><a className="brand-link" href="/"><b className="brand-mark" aria-hidden="true">VM</b>VadMassage</a><a className="brand-aside" href="/">Book a treatment</a></header>
    <main className="booking-main">
    {linkProblem && <p role="alert" className="error">{linkProblem}</p>}
    {linked
      ? <Manage key={`${start.booking}:${start.key}`} id={start.booking} api={linkApi} linked whatsapp={whatsapp} rules={rules} close={() => {}} changed={() => setRevision(value => value + 1)} />
      : <>
        {!auth.ready && <p role="status">Checking your account…</p>}
        {auth.ready && !auth.session && <>
          {selected && <p className="notice">Booked as a guest? There is no password to enter. Use the link in your latest confirmation email, or the phone you booked on. If you have an account, sign in below.</p>}
          <AuthPanel client={supabase} heading="Sign in to see your bookings" redirectTo={`${window.location.origin}/account`} />
        </>}
        {auth.ready && auth.session && (selected
          ? <Manage key={selected} id={selected} api={accountApi} whatsapp={whatsapp} rules={rules} close={() => select(null)} changed={() => setRevision(value => value + 1)} />
          : <><h1 tabIndex={-1}>Your <em>bookings</em></h1><BookingList key={revision} open={select} /></>)}
      </>}
    </main>
    <footer>Personal treatments, thoughtfully arranged. <a href="https://vadmassage.com">Contact Vadim</a></footer>
  </div>
}
