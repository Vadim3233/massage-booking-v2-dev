import { useEffect, useState } from 'react'
import { RULE_FIELDS, settingsApi, validateCongestion, validateRules } from './settingsApi.js'
import { seriesApi, validReminderDays } from './seriesApi.js'
import { visitorsApi } from './visitorsApi.js'

// Repeating bookings: how long before each session it becomes a booking and the client is asked to pay.
function RepeatSetting({ api }) {
  const [days, setDays] = useState(null)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    let live = true
    api.reminderDays().then(value => { if (live) setDays(String(value)) }, failure => { if (live) setError(failure.message) })
    return () => { live = false }
  }, [api])
  if (days === null) return error ? <p role="alert">{error}</p> : null
  const valid = validReminderDays(days)
  async function save(event) {
    event.preventDefault()
    if (busy || !valid) return
    setBusy(true); setError(''); setMessage('')
    try { await api.saveReminderDays(Number(days)); setMessage('Saved.') } catch (failure) { setError(failure.message) } finally { setBusy(false) }
  }
  return <form className="admin-client-form" onSubmit={save} aria-labelledby="repeat-setting-title">
    <h2 id="repeat-setting-title">Repeating bookings</h2>
    <label className="admin-field">Ask for payment this many days before each repeat session
      <input inputMode="numeric" value={days} disabled={busy} onChange={event => { setMessage(''); setDays(event.target.value) }} />
      <span className="admin-detail-hint">Until then a repeat only holds the weekly slot. This many days before a session it becomes a booking and the client is reminded to pay for it. Between 1 and 30.</span>
    </label>
    {!valid && <p role="alert" className="admin-field-error">Enter a number of days from 1 to 30.</p>}
    {error && <p role="alert" className="admin-field-error">{error}</p>}
    {message && <p role="status">{message}</p>}
    <button type="submit" className="btn--primary btn--block" disabled={busy || !valid}>{busy ? 'Saving…' : 'Save'}</button>
  </form>
}

// The times a client can ask about when a day is full (ADR-095): the working hours, and this many hours after them in the evening.
function EveningSetting({ api }) {
  const [hours, setHours] = useState(null)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    let live = true
    api.eveningHours().then(value => { if (live) setHours(String(value)) }, failure => { if (live) setError(failure.message) })
    return () => { live = false }
  }, [api])
  if (hours === null) return error ? <p role="alert">{error}</p> : null
  async function save(event) {
    event.preventDefault()
    if (busy) return
    setBusy(true); setError(''); setMessage('')
    try { await api.saveEveningHours(Number(hours)); setMessage('Saved.') } catch (failure) { setError(failure.message) } finally { setBusy(false) }
  }
  return <form className="admin-client-form" onSubmit={save} aria-labelledby="evening-setting-title">
    <h2 id="evening-setting-title">Times clients can ask about</h2>
    <label className="admin-field">After your hours, also show this much of the evening
      <select id="evening-hours" value={hours} disabled={busy} onChange={event => { setMessage(''); setHours(event.target.value) }}>
        <option value="0">Nothing after my hours</option><option value="1">1 hour</option><option value="2">2 hours</option>
      </select>
      <span className="admin-detail-hint">On the booking page, times that are not free are shown faded so a client can ask to hear if one frees up. They are shown within your working hours, and this much after them. Never before you start, or on a day off.</span>
    </label>
    {error && <p role="alert" className="admin-field-error">{error}</p>}
    {message && <p role="status">{message}</p>}
    <button type="submit" className="btn--primary btn--block" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
  </form>
}

// Booking several sessions (ADR-097): a client pays for one session at a time. A later session is confirmed automatically once the session
// before it is confirmed, unless this is switched off; then it waits for "Confirm, pay later" like any request. Saved as soon as it is changed.
function LaterSessionsSetting({ api }) {
  const [on, setOn] = useState(null)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    let live = true
    api.autoConfirmLater().then(value => { if (live) setOn(Boolean(value)) }, failure => { if (live) setError(failure.message) })
    return () => { live = false }
  }, [api])
  if (on === null) return error ? <p role="alert">{error}</p> : null
  async function change(event) {
    const next = event.target.checked
    if (busy) return
    setBusy(true); setError(''); setMessage('')
    setOn(next)
    try { await api.saveAutoConfirmLater(next); setMessage('Saved.') } catch (failure) { setOn(!next); setError(failure.message) } finally { setBusy(false) }
  }
  return <section className="admin-client-form" aria-labelledby="later-setting-title">
    <h2 id="later-setting-title">Clients booking several sessions</h2>
    <label className="admin-field admin-field--switch"><span><input type="checkbox" role="switch" checked={on} disabled={busy} onChange={change} /> Confirm later sessions automatically</span>
      <span className="admin-detail-hint">A client pays for one session at a time: each later session is paid after the one before it. When this is on, a later session is confirmed as soon as the session before it is. When it is off, it comes to you as a request, and you confirm it with "Confirm, pay later". Either way, the time stays reserved for the client.</span>
    </label>
    {error && <p role="alert" className="admin-field-error">{error}</p>}
    {message && <p role="status">{message}</p>}
  </section>
}

// The congestion charge (20270105100000): an area's charge is only added when the visit, with the travel time before and after it, touches
// these hours. Bank holidays use the weekend hours, and nothing is charged from Christmas Day to the New Year's Day bank holiday.
const HALF_HOURS = Array.from({ length: 49 }, (_, index) => index * 30)
const clock = minutes => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`
function CongestionSetting({ api }) {
  const [hours, setHours] = useState(null)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    let live = true
    api.congestionHours().then(value => { if (live) setHours(value) }, failure => { if (live) setError(failure.message) })
    return () => { live = false }
  }, [api])
  if (hours === null) return error ? <p role="alert">{error}</p> : null
  const problem = validateCongestion(hours)
  const change = key => event => { setMessage(''); setHours({ ...hours, [key]: Number(event.target.value) }) }
  const time = (key, label) => <label className="admin-field">{label}
    <select value={hours[key]} disabled={busy} onChange={change(key)}>{HALF_HOURS.map(minutes => <option key={minutes} value={minutes}>{clock(minutes)}</option>)}</select>
  </label>
  async function save(event) {
    event.preventDefault()
    if (busy || problem) return
    setBusy(true); setError(''); setMessage('')
    try { setHours(await api.saveCongestionHours(hours)); setMessage('Saved. New bookings follow these hours. Bookings already made keep their price.') }
    catch (failure) { setError(failure.message) } finally { setBusy(false) }
  }
  return <form className="admin-client-form" onSubmit={save} aria-labelledby="congestion-setting-title">
    <h2 id="congestion-setting-title">Congestion charge</h2>
    <p className="admin-detail-hint">An area's congestion charge is only added when the visit falls in these hours, counting your travel time before and after it. Bank holidays use the weekend hours, and there is no charge from Christmas Day to the New Year's Day bank holiday. Clients only see it in the booking summary, never next to the times.</p>
    <label className="admin-field">Your travel time before and after
      <select value={hours.travel_minutes} disabled={busy} onChange={change('travel_minutes')}>
        {[0, 15, 30, 45, 60, 90, 120].map(minutes => <option key={minutes} value={minutes}>{minutes === 0 ? 'None' : `${minutes} minutes`}</option>)}
      </select>
      <span className="admin-detail-hint">With 30 minutes and a 6pm end, a 6pm start pays and a 6:30pm start does not.</span>
    </label>
    {time('weekday_start', 'Monday to Friday, from')}
    {time('weekday_end', 'Monday to Friday, until')}
    {time('weekend_start', 'Weekends and bank holidays, from')}
    {time('weekend_end', 'Weekends and bank holidays, until')}
    {problem && <p role="alert" className="admin-field-error">{problem}</p>}
    {error && <p role="alert" className="admin-field-error">{error}</p>}
    {message && <p role="status">{message}</p>}
    <button type="submit" className="btn--primary btn--block" disabled={busy || Boolean(problem)}>{busy ? 'Saving…' : 'Save'}</button>
  </form>
}

export default function SettingsRules({ api = settingsApi, repeatApi = seriesApi, eveningApi = visitorsApi }) {
  const [values, setValues] = useState(null)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let live = true
    api.rules().then(rules => { if (live) { setValues(Object.fromEntries(Object.entries(rules).map(([key, value]) => [key, String(value)]))); setError('') } }, failure => { if (live) setError(failure.message) })
    return () => { live = false }
  }, [api, attempt])
  if (error && !values) return <section className="admin-review"><p role="alert">{error}</p><button onClick={() => setAttempt(value => value + 1)}>Try again</button></section>
  if (!values) return <section className="admin-review"><p role="status">Loading…</p></section>
  const problem = validateRules(values)
  async function save(event) {
    event.preventDefault()
    if (busy || problem) return
    setBusy(true); setError(''); setMessage('')
    try { await api.saveRules(values); setMessage('Saved. These apply from now on. Appointments already booked, and any fees already recorded, are not changed.') }
    catch (failure) { setError(failure.message) }
    finally { setBusy(false) }
  }
  return <section className="admin-review" aria-labelledby="rules-title">
    <header className="admin-review-heading"><div><h1 id="rules-title">Booking rules</h1><p>How far ahead clients can book, how much notice they need, and when changes are free.</p></div></header>
    <form className="admin-client-form" onSubmit={save}>
      {RULE_FIELDS.map(field => <label key={field.key} className="admin-field">{field.label}
        <input inputMode="numeric" value={values[field.key]} disabled={busy} onChange={event => { setMessage(''); setValues({ ...values, [field.key]: event.target.value }) }} />
        <span className="admin-detail-hint">{field.hint}</span>
      </label>)}
      {problem && <p role="alert" className="admin-field-error">{problem}</p>}
      {error && <p role="alert" className="admin-field-error">{error}</p>}
      {message && <p role="status">{message}</p>}
      <button type="submit" className="btn--primary btn--block" disabled={busy || Boolean(problem)}>{busy ? 'Saving…' : 'Save rules'}</button>
    </form>
    <RepeatSetting api={repeatApi} />
    <EveningSetting api={eveningApi} />
    <LaterSessionsSetting api={eveningApi} />
    <CongestionSetting api={api} />
  </section>
}
