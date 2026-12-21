import { useEffect, useRef, useState } from 'react'
import { clock, daysBetween, groupBlocks, hoursLine, scheduleApi, timeOptions, usualHoursFor, validateBlock } from './scheduleApi.js'
import { acquireBodyScrollLock } from './dialogScrollLock.js'
import { dateLabel, getBookingStatusLabel, today } from './calendarPresentation.js'

const START_OPTIONS = timeOptions(false)
const END_OPTIONS = timeOptions(true).filter(minutes => minutes > 0)

const stamp = (date, minutes) => `${dateLabel(date, { weekday: 'short', day: 'numeric', month: 'short' })} ${clock(minutes)}`

// Block time or add a personal event over a date and time range, or change or remove one. Warns about bookings
// it clashes with, never moves them. A block over several days is one block: changes and removal apply to all its days.
// Its days are also shown as ticked pills: unticking one frees that day and splits the rest into separate blocks (ADR-125).
export default function BlockDialog({ date, block, close, saved, api = scheduleApi }) {
  const ref = useRef(null)
  const warning = useRef(null)
  const removeQuestion = useRef(null)
  const confirmed = useRef(false)
  const [form, setForm] = useState(() => block
    ? { kind: block.kind, title: block.title || '', start_date: block.date, end_date: block.date, start_minutes: block.start_minutes, end_minutes: block.end_minutes, notes: block.notes || '' }
    : { kind: 'blocked', title: '', start_date: date, end_date: date, start_minutes: 720, end_minutes: 780, notes: '' })
  const [loading, setLoading] = useState(Boolean(block))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [conflicts, setConflicts] = useState(null)
  const [removing, setRemoving] = useState(false)
  const [rows, setRows] = useState([])
  const [freed, setFreed] = useState([])
  const [hours, setHours] = useState(null)
  const freeing = freed.length > 0
  // Unticking frees days of the block as it was read, so a change to the other boxes has to be saved first, or it would be lost.
  const loaded = rows.length ? groupBlocks(rows)[0] : null
  const edited = Boolean(loaded) && ['kind', 'title', 'notes', 'start_date', 'end_date', 'start_minutes', 'end_minutes'].some(key => form[key] !== loaded[key])
  const locked = busy || freeing
  const allDay = form.start_minutes === 0 && form.end_minutes === 1440
  const problem = validateBlock(form)
  const days = form.start_date && form.end_date ? daysBetween(form.start_date, form.end_date) + 1 : 1

  useEffect(() => {
    const dialog = ref.current
    const opener = document.activeElement
    dialog.showModal()
    const release = acquireBodyScrollLock()
    return () => { if (dialog.open) dialog.close(); release(); opener?.focus({ preventScroll: true }) }
  }, [])
  // The buttons stay at the bottom while the form scrolls, so what they have just brought up is scrolled into view.
  useEffect(() => { if (conflicts) warning.current?.scrollIntoView({ block: 'center' }) }, [conflicts])
  useEffect(() => { if (removing) removeQuestion.current?.scrollIntoView({ block: 'center' }) }, [removing])
  // The row that was tapped is one day of the block; fetch every day so the whole block can be shown and changed.
  useEffect(() => {
    if (!block) return undefined
    let live = true
    api.blockGroup(block.group_id).then(found => { if (live && found.length) { setForm(groupBlocks(found)[0]); setRows(found) } })
      .catch(() => {}).finally(() => { if (live) setLoading(false) })
    return () => { live = false }
  }, [api, block])

  // To say what a freed day will be like, the usual week and any special days are read once the block is known to have several days.
  const firstDay = rows[0]?.date
  useEffect(() => {
    if (rows.length < 2 || !api.weekly || !api.overrides) return undefined
    let live = true
    Promise.all([api.weekly(), api.overrides(firstDay)]).then(([weekly, overrides]) => { if (live) setHours({ weekly, overrides }) }).catch(() => {})
    return () => { live = false }
  }, [api, rows.length, firstDay])

  const toggleDay = day => { setConflicts(null); confirmed.current = false; setRemoving(false); setFreed(list => list.includes(day) ? list.filter(item => item !== day) : [...list, day].sort()) }
  const openingLine = day => {
    const label = dateLabel(day, { weekday: 'short', day: 'numeric', month: 'short' })
    if (!hours) return `${label} will be free again.`
    const special = hours.overrides?.find(item => item.date === day)
    const entry = special || usualHoursFor(day, hours.weekly)
    if (entry.available) return `${label} will be open for bookings again (${hoursLine(entry)}).`
    return special ? `${label} stays closed: it is set as a day off in Day settings.` : `${label} stays closed: you don't usually work on ${dateLabel(day, { weekday: 'long' })}s.`
  }

  const edit = patch => {
    setConflicts(null); confirmed.current = false
    const next = { ...form, ...patch }
    if (next.end_date < next.start_date) next.end_date = next.start_date
    setForm(next)
  }

  async function save(event) {
    event.preventDefault()
    if (busy || problem) return
    if (freeing && freed.length >= rows.length) { setRemoving(true); return }
    setBusy(true); setError('')
    try {
      if (freeing) { await api.freeBlockDays(block.group_id, freed); saved(); return }
      if (!confirmed.current) {
        const found = await api.rangeConflicts(form)
        if (found.length) { setConflicts(found); confirmed.current = true; return }
      }
      await api.saveBlock(block?.group_id, form)
      saved()
    } catch (failure) { setError(failure.message) }
    finally { setBusy(false) }
  }
  async function remove() {
    if (busy) return
    setBusy(true); setError('')
    try { await api.deleteBlock(block.group_id); saved() } catch (failure) { setError(failure.message) } finally { setBusy(false) }
  }

  return <dialog ref={ref} className="admin-confirm admin-action" aria-labelledby="block-title" onCancel={event => { event.preventDefault(); event.stopPropagation(); if (!busy) close() }}>
    <form onSubmit={save}>
      <h2 id="block-title">{block ? 'Change blocked time' : 'Block time'}</h2>
      <fieldset className="admin-who"><legend>What is it?</legend>
        <label><input type="radio" name="block-kind" checked={form.kind === 'blocked'} disabled={locked} onChange={() => edit({ kind: 'blocked' })} /> Time I am not available</label>
        <label><input type="radio" name="block-kind" checked={form.kind === 'personal_event'} disabled={locked} onChange={() => edit({ kind: 'personal_event' })} /> A personal event</label>
      </fieldset>
      <label className="admin-field">{form.kind === 'personal_event' ? 'Name of the event' : 'Label (optional)'}<input value={form.title} maxLength={120} disabled={locked} onChange={event => edit({ title: event.target.value })} /></label>
      <label className="admin-who-row"><input type="checkbox" checked={allDay} disabled={locked || loading} onChange={event => edit(event.target.checked ? { start_minutes: 0, end_minutes: 1440 } : { start_minutes: 720, end_minutes: 780 })} /> All day</label>
      <div className="admin-hours-fields">
        <label className="admin-field">Start date<input type="date" required min={block ? undefined : today()} value={form.start_date} disabled={locked || loading} onChange={event => edit({ start_date: event.target.value })} /></label>
        <label className="admin-field">End date<input type="date" required min={form.start_date || undefined} value={form.end_date} disabled={locked || loading} onChange={event => edit({ end_date: event.target.value })} /></label>
      </div>
      {!allDay && <div className="admin-hours-fields">
        <label className="admin-field">Start time<select value={form.start_minutes} disabled={locked} onChange={event => edit({ start_minutes: Number(event.target.value) })}>{START_OPTIONS.map(minutes => <option key={minutes} value={minutes}>{clock(minutes)}</option>)}</select></label>
        <label className="admin-field">End time<select value={form.end_minutes} disabled={locked} onChange={event => edit({ end_minutes: Number(event.target.value) })}>{END_OPTIONS.map(minutes => <option key={minutes} value={minutes}>{clock(minutes)}</option>)}</select></label>
      </div>}
      {!problem && <p className="admin-detail-hint" role="status">{allDay
        ? (days === 1 ? `${dateLabel(form.start_date, { weekday: 'long', day: 'numeric', month: 'long' })}, all day` : `${dateLabel(form.start_date, { weekday: 'short', day: 'numeric', month: 'short' })} to ${dateLabel(form.end_date, { weekday: 'short', day: 'numeric', month: 'short' })}, ${days} whole days`)
        : (days === 1 ? `${stamp(form.start_date, form.start_minutes)} to ${clock(form.end_minutes)}` : `${stamp(form.start_date, form.start_minutes)} to ${stamp(form.end_date, form.end_minutes)}, ${days} days`)}</p>}
      {rows.length > 1 && <BlockDays rows={rows} freed={freed} here={block?.date} disabled={busy || edited} toggle={toggleDay} />}
      {rows.length > 1 && edited && !freeing && <p className="admin-detail-hint">To free a day, save your other changes first.</p>}
      {freeing && freed.length < rows.length && <div className="admin-detail-hint admin-freed-days" role="status"><ul>{freed.map(day => <li key={day}>{openingLine(day)}</li>)}</ul>
        <p>The other days stay blocked, with the same label and notes. To change anything else, save this first.</p></div>}
      <label className="admin-field">Notes (only you see this)<textarea rows={2} maxLength={500} value={form.notes} disabled={locked} onChange={event => edit({ notes: event.target.value })} /></label>
      <p className="admin-detail-hint">Travel time around a block is kept free too.</p>
      {problem && <p role="alert" className="admin-field-error">{problem}</p>}
      {conflicts && <div role="alert" className="admin-conflicts" ref={warning}><strong>This clashes with {conflicts.length === 1 ? 'a booking' : `${conflicts.length} bookings`}:</strong>
        <ul>{conflicts.map(item => <li key={item.booking_id}>{dateLabel(item.date, { weekday: 'short', day: 'numeric', month: 'short' })}, {item.client_name}, {clock(item.start_minutes)} ({getBookingStatusLabel(item).toLowerCase()})</li>)}</ul>
        <p>Those appointments will not be moved or cancelled for you. Save again if you still want to block this time.</p></div>}
      {error && <p role="alert">{error}</p>}
      {block && !removing && <button type="button" className="btn--danger btn--small admin-remove" disabled={busy} onClick={() => setRemoving(true)}>Remove</button>}
      {removing && <div role="alert" className="admin-conflicts" ref={removeQuestion}><p>{freeing && freed.length >= rows.length ? 'Every day is unticked, so this removes the whole ' : 'Remove this '}{form.kind === 'personal_event' ? 'event' : 'blocked time'}{days > 1 ? ` (all ${days} days)` : ''}? The time becomes available again.</p>
        <div className="admin-payment-buttons"><button type="button" disabled={busy} onClick={() => setRemoving(false)}>Keep it</button><button type="button" className="btn--danger-solid" disabled={busy} onClick={remove}>{busy ? 'Removing…' : 'Yes, remove'}</button></div></div>}
      <div className="admin-payment-buttons admin-sticky-actions">
        <button type="button" className="btn--quiet" disabled={busy} onClick={close}>Go back</button>
        <button type="submit" className="btn--primary" disabled={busy || loading || removing || Boolean(problem)}>{busy ? 'Saving…' : freeing ? (freed.length >= rows.length ? 'Remove it all' : `Free ${freed.length === 1 ? '1 day' : `${freed.length} days`}`) : conflicts ? 'Save anyway' : block ? 'Save changes' : 'Block this time'}</button>
      </div>
    </form>
  </dialog>
}

// One pill per day of the block, ticked while the day is blocked. Days already gone by cannot be freed. The day the sheet was opened from has
// a ring, so it is easy to find in a long block, and a block that runs into another month gets each month's name above its days.
function BlockDays({ rows, freed, here, disabled, toggle }) {
  const now = today()
  const months = []
  for (const row of [...rows].sort((a, b) => a.date.localeCompare(b.date))) {
    const month = row.date.slice(0, 7)
    if (months.at(-1)?.month !== month) months.push({ month, days: [] })
    months.at(-1).days.push(row.date)
  }
  return <fieldset className="admin-block-days"><legend>Days blocked <span>Untick a day to free it</span></legend>
    {months.map(({ month, days }) => <div key={month}>
      {months.length > 1 && <p className="admin-block-month">{dateLabel(`${month}-01`, { month: 'long' })}</p>}
      <div className="admin-block-day-list">{days.map(day => {
        const past = day < now
        return <label key={day} className={`admin-block-day${day === here ? ' is-here' : ''}`}>
          <input type="checkbox" checked={!freed.includes(day)} disabled={disabled || past} onChange={() => toggle(day)} aria-label={`${dateLabel(day, { weekday: 'long', day: 'numeric', month: 'long' })}${past ? ', already gone by' : ''}`} />
          <span>{dateLabel(day, { weekday: 'short' })}</span><strong>{dateLabel(day, { day: 'numeric' })}</strong>
        </label>
      })}</div>
    </div>)}
  </fieldset>
}
