import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { supabase } from '../lib/supabase.js'
import { createCalendarApi } from './calendarApi.js'
import { useQuietRetry, useReturnRefresh } from './useReturnRefresh.js'
import BookingCard from './BookingCard.jsx'
import CancelledToggle from './CancelledToggle.jsx'
import { listedBookings, useShowCancelled } from './cancelledBookings.js'
import { bookingOutsideNotes, dateLabel, dayTimeline, shiftDate, time, today } from './calendarPresentation.js'
import Icon from '../ui/icons.jsx'
import { dayHoursLine } from './agendaDays.js'
import { canOffer, isUsualPrice, londonClock, offerPrice, roomAround, withOffers } from './slotOffers.js'
const BlockDialog = lazy(() => import('./BlockDialog.jsx'))
const OfferDialog = lazy(() => import('./OfferDialog.jsx'))
const api = createCalendarApi(supabase)
// The small picture at the start of a free, travel or held stretch of the day.
const ENTRY_ICON = { free: 'clock', buffer: 'car', hold: 'clock' }
// One owner for all Calendar reads, including StrictMode's repeated mount effect. A later change or refresh is a new read.
let inFlight
function load(date, version) {
  const key = `${date}:${version}`
  if (inFlight?.key === key) return inFlight.promise
  const promise = api.loadCalendarRange(date, shiftDate(date, 1)).finally(() => { if (inFlight?.promise === promise) inFlight = null })
  inFlight = { key, promise }; return promise
}
export default function Calendar({ signOut, openBooking, openDay, openHours, revision, initialDate, onDate, newIds }) {
  const [date, setDate] = useState(() => initialDate || today())
  // The day last read stays on screen while it is read again, so a change never blanks the page or loses the place.
  const [loaded, setLoaded] = useState(null)
  const [failure, setFailure] = useState(null)
  const [attempt, setAttempt] = useState(0)
  const shownDate = useRef(null)
  const reread = useCallback(() => setAttempt(value => value + 1), [])
  const quiet = useQuietRetry(reread)
  const [now, setNow] = useState(Date.now)
  const [headerHidden, setHeaderHidden] = useState(false)
  const [accountOpen, setAccountOpen] = useState(false)
  const [blockDialog, setBlockDialog] = useState(null)
  const [offerDialog, setOfferDialog] = useState(null)
  const [showCancelled, setShowCancelled] = useShowCancelled()
  // The day on screen is the day a new booking starts on, so the page that owns the New booking button needs to know it.
  useEffect(() => { onDate?.(date); return () => onDate?.(undefined) }, [date, onDate])
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 30000); return () => clearInterval(timer) }, [])
  useEffect(() => {
    let previous = window.scrollY, distance = 0
    function scroll() {
      const position = Math.max(0, window.scrollY)
      const delta = position - previous
      distance = Math.sign(delta) === Math.sign(distance) ? distance + delta : delta
      if (position < 80 || distance < -6) setHeaderHidden(false)
      else if (distance > 32) setHeaderHidden(true)
      previous = position
    }
    window.addEventListener('scroll', scroll, { passive: true })
    return () => window.removeEventListener('scroll', scroll)
  }, [])
  useEffect(() => {
    let live = true
    load(date, `${attempt}:${revision}`).then(data => {
      if (!live) return
      shownDate.current = date
      quiet.succeeded()
      setLoaded({ date, data })
      setFailure(null)
    }, error => {
      if (!live) return
      // A day already on screen that cannot be refreshed just now is tried once more, quietly, before anyone is told.
      if (shownDate.current === date && quiet.failed()) return
      setFailure({ date, message: error.message })
    })
    return () => { live = false }
  }, [date, attempt, revision, quiet])
  useReturnRefresh(reread)
  const data = loaded?.date === date ? loaded.data : null
  const failed = failure?.date === date
  // Cancelled bookings are left out unless asked for (the choice made in the Agenda), so a day's free time reads as one stretch.
  const listed = data && listedBookings(data.bookings, showCancelled)
  const timeline = data && dayTimeline({ ...data, bookings: listed }, date, now)
  // Open special-price offers sit in the free time they take; a free stretch still to come can be offered (tap it).
  const rows = timeline ? withOffers(timeline.rows, data.offers) : []
  const [nowHour, nowMinute] = londonClock(new Date(now)).split(':').map(Number)
  const offerable = row => row.kind === 'free' && canOffer(date, row, today(), nowHour * 60 + nowMinute)
  function navigate(value) { if (!value) return; setDate(value); setHeaderHidden(false) }
  return <>
    <header className={`admin-header ${headerHidden && !accountOpen ? 'is-hidden' : ''}`} onFocusCapture={() => setHeaderHidden(false)}>
      <div className="admin-toolbar">
        <label className="admin-date-control"><span>{dateLabel(date)}</span><span className="admin-date-chevron" aria-hidden="true"><Icon name="down" size={18} /></span>
          <input aria-label="Calendar date" type="date" value={date} onChange={event => navigate(event.target.value)} onClick={event => { try { event.currentTarget.showPicker?.() } catch { /* Native date entry remains available. */ } }} />
        </label>
        <button className="admin-today" onClick={() => navigate(today())}>Today</button>
        <button aria-label="Refresh calendar" title="Refresh calendar" onClick={() => { quiet.asked(); reread() }}><Icon name="refresh" size={20} /></button>
        <div className="admin-account" onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setAccountOpen(false) }} onKeyDown={event => { if (event.key === 'Escape') { setAccountOpen(false); event.currentTarget.querySelector('button').focus() } }}>
          <button aria-label="Account menu" title="Account" aria-expanded={accountOpen} aria-controls="admin-account-actions" onClick={() => setAccountOpen(value => !value)}><Icon name="more" size={20} filled /></button>
          <div id="admin-account-actions" className="admin-account-actions grow-menu" data-open={accountOpen || undefined}><button onClick={signOut}>Sign out</button></div>
        </div>
      </div>
      <nav className="admin-date-strip" aria-label="Calendar navigation">
        <button aria-label="Previous day" onClick={() => navigate(shiftDate(date, -1))}><Icon name="left" size={22} /></button>
        {[-2, -1, 0, 1, 2].map(offset => {
          const day = shiftDate(date, offset)
          return <button key={day} className="admin-day-choice" aria-label={dateLabel(day, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })} aria-current={offset === 0 ? 'date' : undefined} data-today={day === today() ? 'true' : undefined} onClick={() => navigate(day)}><span>{dateLabel(day, { weekday: 'short' })}</span>{' '}<strong>{Number(day.slice(-2))}</strong></button>
        })}
        <button aria-label="Next day" onClick={() => navigate(shiftDate(date, 1))}><Icon name="right" size={22} /></button>
      </nav>
    </header>
    <div className="admin-create-entry">
      {openDay && <button className="admin-secondary-entry admin-entry--settings btn--small" onClick={() => openDay(date)}><Icon name="gear" size={18} />Day settings</button>}
      <button className="admin-secondary-entry admin-entry--block btn--small" onClick={() => setBlockDialog({ date })}><Icon name="block" size={18} />Block time</button>
    </div>
    <section className="admin-day" aria-label="Day appointments">
      <h1 className="admin-sr-only">Appointments for {dateLabel(date, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</h1>
      <p className="admin-day-caption">London time</p>
      {!data && !failed && <div className="skeleton-rows" role="status" aria-label="Loading calendar"><span className="skeleton" /><span className="skeleton" /><span className="skeleton" /></div>}
      {failed && <div role={data ? 'status' : 'alert'} className="error"><p>{data ? 'Could not refresh the calendar just now.' : 'Could not load calendar. Please check your connection and try again.'}</p><button className="btn--small" onClick={() => { quiet.asked(); reread() }}>{data ? 'Try again' : 'Retry calendar'}</button></div>}
      {data && <>
        <div className="admin-working-hours-row">
          <p className="admin-working-hours"><Icon name="clock" size={20} /><span>{dayHoursLine(timeline.hours) || 'Not a working day'}</span></p>
          {openHours && date >= today() && <button className="admin-edit-hours btn--small" onClick={() => openHours(date)}>Edit hours</button>}
        </div>
        {!listed.length && <p className="admin-day-note">No appointments for this day.</p>}
        <CancelledToggle bookings={data.bookings} on={showCancelled} change={setShowCancelled} />
        <ol role="list" className="admin-timeline" aria-label="Day timeline">
          {rows.map(row => <li key={`${row.kind}-${row.id}`} className={`admin-timeline-row admin-timeline-${row.kind}`} data-start={row.start}>
            {row.kind === 'booking' ? <><BookingCard booking={row.booking} isNew={newIds?.has(row.booking.id)} open={() => openBooking(row.booking.id)} changed={reread} now={new Date(now)} /><OutsideNotes notes={bookingOutsideNotes(row.booking, data.blocks, timeline.hours, date)} /></> : row.kind === 'offer' ? <button className="admin-timeline-entry offer admin-offer-button" onClick={() => setOfferDialog({ offer: row.offer })}>
                <span>{isUsualPrice(row.offer) ? 'Offered' : 'Special offer'} · {offerPrice(row.offer)}</span>
                <small>{time(row.start)} – {time(row.end)} · open until {londonClock(new Date(row.offer.closes_at))} · tap to share</small>
            </button> : offerable(row) ? <button className="admin-timeline-entry free admin-free-button" onClick={() => setOfferDialog({ free: roomAround(rows, row) })}>
                <Icon name="clock" size={18} />
                <span>Free</span>
                <small>{time(row.start)} – {time(row.end)} · {row.end - row.start} min · tap to offer it to clients</small>
            </button> : row.kind === 'block' && row.block.kind !== 'series_hold' ? <button className="admin-timeline-entry block admin-block-button" onClick={() => setBlockDialog({ date, block: row.block })}>
                <span>{row.title}</span>
                <small>{time(row.start)} – {time(row.end)} · tap to change</small>
            </button> : <div className={`admin-timeline-entry ${row.kind}`}>{ENTRY_ICON[row.kind] && <Icon name={ENTRY_ICON[row.kind]} size={18} />}
                <span>{row.kind === 'free' ? 'Free' : row.kind === 'buffer' ? 'Travel / buffer' : row.kind === 'hold' ? 'Temporary hold' : row.title}</span>
                <small>{time(row.start)} – {time(row.end)}{row.kind === 'free' ? ` · ${row.end - row.start} min` : ''}</small>
            </div>}
          </li>)}
        </ol>
      </>}
    </section>
    {offerDialog && <Suspense fallback={null}><OfferDialog date={date} free={offerDialog.free} offer={offerDialog.offer} close={() => setOfferDialog(null)} changed={reread} /></Suspense>}
    {blockDialog && <Suspense fallback={null}><BlockDialog date={blockDialog.date} block={blockDialog.block} close={() => setBlockDialog(null)} saved={() => { setBlockDialog(null); setAttempt(value => value + 1) }} /></Suspense>}
  </>
}

// A quiet amber line under a booking that sits where clients could not book (see bookingOutsideNotes).
function OutsideNotes({ notes }) {
  if (!notes.length) return null
  return <p className="admin-outside-note"><Icon name="block" size={16} /><span>{notes.join(' · ')}</span></p>
}
