import { useEffect, useRef, useState } from 'react'
import { clientName } from './calendarPresentation.js'
import { healthApi } from './healthApi.js'
import { healthSummary, healthWaiting } from './healthNote.js'
import { toast } from '../ui/toast.js'

// The health check on a booking: what was tapped, when, and "Fine to go ahead" while Vadim has not looked at it yet. Going ahead confirms the
// booking, and the client is then told it is confirmed and how to pay. To say no, he moves or cancels the booking as he always does.
export default function HealthPanel({ booking, refresh, api = healthApi }) {
  const [health, setHealth] = useState(null)
  const [error, setError] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const locked = useRef(false)
  useEffect(() => {
    let live = true
    api.read(booking.id).then(data => { if (live) { setHealth(data); setError('') } }, failure => { if (live) setError(failure.message) })
    return () => { live = false }
  }, [api, booking.id, booking.updated_at, attempt])
  const waiting = healthWaiting(booking)
  async function goAhead() {
    if (locked.current) return
    locked.current = true; setBusy(true); setError('')
    try {
      await api.ok(booking, note)
      toast(`Fine to go ahead · ${clientName(booking)}`)
      await refresh()
    } catch (failure) {
      setError(failure.message)
      if (failure.conflict) await refresh().catch(() => {})
    } finally { locked.current = false; setBusy(false) }
  }
  const summary = healthSummary(health)
  if (!summary && !error) return null
  const confirmed = booking.booking_status === 'confirmed'
  // The client had already said they sent the money before mentioning this: it is confirmed by checking that payment, as usual.
  const payment = booking.booking_payments
  const checkMoney = booking.booking_status === 'awaiting_payment_verification' && Number(payment?.amount_gbp) > 0
  return <section className={`admin-health ${summary ? `is-${summary.tone}` : ''}`} aria-labelledby="health-title">
    <h3 id="health-title">{summary ? summary.title : 'Health check'}</h3>
    {summary?.when && <p className="admin-detail-hint">{summary.when}</p>}
    {summary?.agreements?.map(text => <p key={text} className="admin-detail-hint">{text}</p>)}
    {summary?.last && <p className="admin-detail-hint">{summary.last}</p>}
    {summary?.people.map(person => <div key={person.key}>
      {person.name && <h4>{person.name}</h4>}
      <ul>{person.labels.map(label => <li key={label}>{label}</li>)}</ul>
      {person.agreed.map(text => <p key={text} className="admin-detail-hint">They ticked: “{text}”</p>)}
    </div>)}
    {summary?.earlier?.map(record => <div key={record.when}><p className="admin-detail-hint">Mentioned earlier, {record.when}</p>
      <ul>{record.people.flatMap(person => person.labels.map(label => <li key={`${person.key}-${label}`}>{person.name ? `${person.name}: ` : ''}{label}</li>))}</ul></div>)}
    {summary?.cleared && <p className="admin-health-cleared">{summary.cleared}</p>}
    {summary && waiting && <>
      <p>{confirmed ? 'This booking is already confirmed. If all is fine, the client gets a short email saying so.' : checkMoney ? 'The client says they have already sent the money. Say it is fine here, then check the payment below to confirm the booking.' : 'The client knows you will reply before they pay. Message or call them first if you need to know more.'}</p>
      <label className="admin-health-note">Your note, only you see it (optional)<input type="text" maxLength={500} value={note} onChange={event => setNote(event.target.value)} /></label>
      <button type="button" className="btn--primary" disabled={busy} onClick={goAhead}>{busy ? 'Saving…' : confirmed || checkMoney ? 'Fine to go ahead' : 'Fine to go ahead, confirm it'}</button>
      <p className="admin-detail-hint">Not fine? Move or cancel it under Appointment below.</p>
    </>}
    {error && <p role="alert">{error} <button type="button" onClick={() => setAttempt(value => value + 1)}>Retry</button></p>}
  </section>
}
