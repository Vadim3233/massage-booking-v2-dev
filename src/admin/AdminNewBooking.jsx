import { useCallback, useEffect, useRef, useState } from 'react'
import { adminNewBookingApi as api, bookingRequest } from './newBookingApi.js'
import { useAdminBookingDraft } from './useAdminBookingDraft.js'
import ClientStep from './newBooking/ClientStep.jsx'
import { clientLabel, defaultsFromLast, emptyAddress, isPaidArrangement, pastQuestion } from './newBooking/presentation.js'
import TreatmentStep from './newBooking/TreatmentStep.jsx'
import { DateTimeStep, PaymentStep, Summary } from './newBooking/BookingSteps.jsx'
import { money } from './calendarPresentation.js'
import { glideTo } from '../client/booking/glide.js'
import { afterClient, afterRadio, STEP } from './newBooking/nextStep.js'
import { repeatProblem, repeatRequest } from './repeatPattern.js'
import './newBooking/newBooking.css'

const message = error => error?.message || 'Something went wrong. Please retry.'
const EMPTY_CATALOGUE = { areas: [], services: [], prices: [], preferences: [], conflicts: [], enhancements: [] }

export default function AdminNewBooking({ initialDate, initialClientId, ownerId, onCancel, onCreated, registerGuard, openClient }) {
  const { draft, patch, clear, meaningful } = useAdminBookingDraft(initialDate, ownerId)
  const [catalogue, setCatalogue] = useState(null)
  const [catalogueError, setCatalogueError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [query, setQuery] = useState('')
  const [search, setSearch] = useState({ clients: [], loading: true, error: '' })
  const [addressState, setAddressState] = useState({ clientId: '', addresses: [], loading: false, error: '' })
  const [clientBusy, setClientBusy] = useState(false)
  const [clientError, setClientError] = useState('')
  const [quoteState, setQuoteState] = useState(null)
  const [availabilityState, setAvailabilityState] = useState(null)
  const [availabilityAttempt, setAvailabilityAttempt] = useState(0)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const busyRef = useRef(false)
  const completed = useRef(false)
  const errorRef = useRef(null)
  // A booking brought back (from the client's page, or after a reload) keeps what she chose: defaults fill in only for a client chosen now.
  const [defaultsForStart] = useState(draft.client?.id || '')
  const defaultsFor = useRef(defaultsForStart)
  // The client whose last booking has been looked up (found or not): only then is the page complete enough to glide on.
  const [defaultsReady, setDefaultsReady] = useState(defaultsForStart)
  // Choices made by touch or mouse glide on; with the keyboard the page stays where the focus is. `clientTapped`: a client was tapped, and the
  // page moves on once their details are in, unless Vadim does anything else first.
  const byHand = useRef(false)
  const clientTapped = useRef(false)
  const section = useRef(null)
  const patchRef = useRef(patch)
  useEffect(() => { patchRef.current = patch })
  const current = useRef({ draft, meaningful })
  useEffect(() => { current.current = { draft, meaningful } }, [draft, meaningful])
  const duration = draft.sessions.reduce((sum, session) => sum + session.duration_minutes, 0)
  // The client is part of it: one with "No travel fee" is priced without it.
  const quoteKey = JSON.stringify([draft.areaId, draft.serviceId, draft.sessions, draft.enhancementIds, draft.client?.id || null])
  const availabilityKey = `${draft.date}:${duration}:${availabilityAttempt}`
  const quote = quoteState?.key === quoteKey ? quoteState.data : null
  const quoteError = quoteState?.key === quoteKey ? quoteState.error : ''
  const availability = availabilityState?.key === availabilityKey ? availabilityState : null
  const locked = busy || Boolean(draft.submission)
  // Only an appointment at a usual time, for a day still to come, can repeat.
  const repeating = Boolean(draft.repeat?.on) && !draft.anyTime && !draft.past

  useEffect(() => {
    let live = true
    api.catalogue().then(data => { if (live) { setCatalogue(data); setCatalogueError('') } }, failure => { if (live) setCatalogueError(message(failure)) })
    return () => { live = false }
  }, [attempt])
  useEffect(() => {
    let live = true
    const timer = setTimeout(() => {
      setSearch(previous => ({ ...previous, loading: true, error: '' }))
      api.search(query).then(clients => { if (live) setSearch({ clients, loading: false, error: '' }) }, failure => { if (live) setSearch({ clients: [], loading: false, error: message(failure) }) })
    }, query ? 250 : 0)
    return () => { live = false; clearTimeout(timer) }
  }, [query, attempt])
  useEffect(() => {
    if (!draft.client) return
    let live = true
    const id = draft.client.id
    api.addresses(id).then(addresses => {
      if (!live) return
      setAddressState({ clientId: id, addresses, loading: false, error: '' })
    }, failure => { if (live) setAddressState({ clientId: id, addresses: [], loading: false, error: message(failure) }) })
    return () => { live = false }
  }, [draft.client, attempt])
  useEffect(() => {
    if (!draft.areaId || !draft.serviceId || !duration) return
    let live = true
    api.quote(current.current.draft).then(data => { if (live) setQuoteState({ key: quoteKey, data, error: '' }) }, failure => { if (live) setQuoteState({ key: quoteKey, data: null, error: message(failure) }) })
    return () => { live = false }
  }, [quoteKey, draft.areaId, draft.serviceId, duration, attempt])
  useEffect(() => {
    // The usual times mean nothing for a day that has gone: an appointment that has already happened is checked by the database when it is recorded.
    if (!draft.date || !duration || draft.past) return
    let live = true
    api.availability(draft.date, duration).then(slots => { if (live) setAvailabilityState({ key: availabilityKey, slots, error: '' }) }, failure => { if (live) setAvailabilityState({ key: availabilityKey, slots: [], error: message(failure) }) })
    return () => { live = false }
  }, [availabilityKey, draft.date, draft.past, duration])
  // When a client is chosen, fill the treatment, length, area and payment from their last booking.
  const clientId = draft.client?.id
  useEffect(() => {
    if (!clientId || !catalogue || defaultsFor.current === clientId) return
    defaultsFor.current = clientId
    let live = true
    api.lastBooking(clientId).then(last => {
      if (!live) return
      const change = defaultsFromLast(current.current.draft, catalogue, last)
      if (Object.keys(change).length) patchRef.current(change)
    }, () => { /* Defaults are a convenience; the Admin can still choose everything. */ }).then(() => { if (current.current.draft.client?.id === clientId) setDefaultsReady(clientId) })
    return () => { live = false }
  }, [clientId, catalogue])
  useEffect(() => {
    function guard() {
      if (completed.current || !current.current.meaningful) return true
      if (busyRef.current) return false
      if (current.current.draft.submission) return window.confirm('It is not clear yet whether this booking was saved. Your details are kept. Leave this screen?')
      if (!window.confirm('Discard this unsaved booking?')) return false
      clear()
      return true
    }
    registerGuard?.(guard)
    const unload = event => { if (!completed.current && current.current.meaningful) { event.preventDefault(); event.returnValue = '' } }
    window.addEventListener('beforeunload', unload)
    return () => { registerGuard?.(null); window.removeEventListener('beforeunload', unload) }
  }, [registerGuard, clear])
  const startingClient = useRef(false)
  const choose = useRef(null)
  useEffect(() => { choose.current = selectClient })
  useEffect(() => {
    if (!initialClientId || startingClient.current) return
    startingClient.current = true
    api.client(initialClientId).then(found => { if (found && !current.current.draft.client) choose.current(found) }, () => { /* The Admin can still search for the client. */ })
  }, [initialClientId])
  // A booking brought back reads its client again, since their page may have been opened to change something: the name and contact details, and
  // the saved address chosen (an address edited there is used as it is now; one removed there falls back to the default).
  const refreshed = useRef(false)
  useEffect(() => {
    const start = current.current.draft
    if (refreshed.current || !start.client || start.submission) return
    refreshed.current = true
    const id = start.client.id
    Promise.all([api.client(id), api.addresses(id)]).then(([found, addresses]) => {
      const now = current.current.draft
      if (!found || now.client?.id !== id || now.submission) return
      const savedId = now.details.savedAddressId
      const saved = savedId && (addresses.find(address => address.id === savedId) || addresses.find(address => address.is_default) || addresses[0])
      patchRef.current({ client: { ...now.client, ...found }, ...(savedId ? { details: saved ? { ...emptyAddress, ...saved, savedAddressId: saved.id } : { ...emptyAddress } } : {}) })
    }, () => { /* The booking still shows the client as chosen. */ })
  }, [])
  useEffect(() => { if (error) errorRef.current?.focus() }, [error])
  // Glides once the page has drawn what the choice changed.
  const glide = useCallback(selector => {
    if (selector) requestAnimationFrame(() => requestAnimationFrame(() => glideTo(section.current?.querySelector(selector))))
  }, [])
  useEffect(() => {
    const touched = () => { byHand.current = true; clientTapped.current = false }
    const other = () => { byHand.current = false; clientTapped.current = false }
    const listeners = [['pointerdown', touched], ['wheel', other], ['touchmove', other], ['keydown', other]]
    for (const [name, listener] of listeners) window.addEventListener(name, listener, { capture: true, passive: true })
    return () => { for (const [name, listener] of listeners) window.removeEventListener(name, listener, { capture: true }) }
  }, [])
  // A client was tapped: their address and usual choices are filled in first, then the page moves on to Treatment, or to what is missing.
  const addressRead = addressState.clientId === clientId && !addressState.loading && !addressState.error
  useEffect(() => {
    if (!clientTapped.current || !clientId || !addressRead || defaultsReady !== clientId) return
    // A saved address is about to be filled in: wait for it, as it changes how tall this step is.
    if (addressState.addresses.length && !draft.details.savedAddressId) return
    clientTapped.current = false
    glide(afterClient({ address: draft.details.address, areaId: draft.areaId }))
  }, [clientId, addressRead, defaultsReady, addressState.addresses, draft.details.savedAddressId, draft.details.address, draft.areaId, glide])

  function edit(change) { if (!locked) { patch(change); setError('') } }
  function tapClient(client) {
    clientTapped.current = byHand.current
    selectClient(client)
  }
  function selectClient(client) {
    patch({ client, details: { ...emptyAddress } })
    setError('')
    setAddressState({ clientId: client.id, addresses: [], loading: true, error: '' })
    setClientError('')
    api.addresses(client.id).then(addresses => {
      if (current.current.draft.client?.id !== client.id) return
      const saved = addresses.find(address => address.is_default) || addresses[0]
      if (saved) patch({ details: { ...emptyAddress, ...saved, savedAddressId: saved.id } })
    }).catch(() => { /* Address effect supplies the visible error. */ })
    // The search gives only the name and contacts; the full record says whether the client pays the travel fee.
    if (client.no_travel_fee === undefined) api.client(client.id).then(found => {
      const now = current.current.draft.client
      if (found && now?.id === client.id) patch({ client: { ...now, no_travel_fee: found.no_travel_fee } })
    }, () => { /* The quote still comes from the database. */ })
  }
  async function createClient(details) {
    if (clientBusy) return false
    clientTapped.current = byHand.current
    setClientBusy(true); setClientError('')
    try {
      // savedAddressId is a form-only field; the server accepts only real client and address fields.
      const payload = { ...details }
      delete payload.savedAddressId
      const result = await api.createClient(payload, crypto.randomUUID())
      const client = result.client || result
      selectClient(client)
      setQuery(client.email || client.phone || client.first_name)
      setAttempt(value => value + 1)
      return true
    } catch (failure) { clientTapped.current = false; setClientError(message(failure)); setQuery(details.email || details.phone || details.first_name); return false }
    finally { setClientBusy(false) }
  }
  // The first thing still missing, in the order the page reads, with a plain sentence.
  function validation() {
    // One thing at a time, naming only what is actually missing.
    if (!draft.client) return 'Choose a client.'
    if (!draft.details.address?.trim()) return 'Add the appointment address.'
    if (!draft.areaId) return 'Choose a service area.'
    if (!draft.serviceId || !draft.sessions.length || draft.sessions.length > 4 || duration > 240 || draft.sessions.some(session => !catalogue.prices.some(price => price.service_id === draft.serviceId && price.duration_minutes === session.duration_minutes))) return 'Choose a treatment and an available duration.'
    // A time chosen from "Show all times", or for an appointment that has already happened, is checked by the database when the booking is made: it refuses a double booking.
    if (!draft.date || draft.start === null || (!draft.anyTime && !draft.past && (!availability || availability.error || !availability.slots.some(slot => slot.start_minutes === draft.start)))) return draft.past ? 'Choose the day and time it happened.' : 'Choose an available appointment time.'
    if (repeating) return repeatProblem(draft.repeat, draft.date)
    return ''
  }
  async function create() {
    if (busyRef.current) return
    if (!draft.submission) {
      const issue = validation()
      if (issue) { setError(issue); return }
      if (!quote) { setError('Wait for the current price, or retry loading it.'); return }
      // A paid appointment that has already happened is completed for good (it cannot be cancelled or changed from here afterwards), so she is
      // asked once more, with the client, the day and the year in front of her. (Not again when a booking is being retried after a dropped connection.)
      if (draft.past && isPaidArrangement(draft.payment)
        && !window.confirm(pastQuestion({ who: clientLabel(draft.client), date: draft.date, start: draft.start, minutes: duration, total: money(quote.total_gbp), payment: draft.payment }))) return
    }
    busyRef.current = true; setBusy(true); setError('')
    const submission = draft.submission || { id: crypto.randomUUID(), payload: bookingRequest(draft), repeat: repeating ? repeatRequest(draft.repeat, draft.date) : null }
    patch({ submission })
    try {
      const result = submission.repeat ? await api.createSeries(submission.payload, submission.repeat.endDate, submission.id, submission.repeat.pattern) : await api.create(submission.payload, submission.id)
      completed.current = true; clear()
      onCreated({ ...result, date: submission.payload.date })
    } catch (failure) {
      const definitive = /^[0-9A-Z]{5}$/.test(failure.code || '') && !['57014', '08000', '08006'].includes(failure.code)
      if (definitive) {
        patch({ submission: null })
        if (/slot|available|occupied|past|hold|schedule|blocked|overlaps/i.test(message(failure))) { patch({ start: null, submission: null }); setAvailabilityAttempt(value => value + 1) }
        // The database refuses a "past" request it does not know about only until its update is made: say that in words, not as a field name.
        setError(draft.past && /Unsupported booking fields/.test(failure.message || '') ? 'Recording an appointment that has already happened is not ready yet.' : message(failure))
      } else setError('The connection dropped, so it is not clear whether this booking was saved. Press Retry creation to check: it will not book twice. Nothing you entered is lost.')
    } finally { busyRef.current = false; setBusy(false) }
  }
  const loadDay = useCallback(date => api.availability(date, duration).then(slots => slots.map(slot => slot.start_minutes)), [duration])
  const data = catalogue || EMPTY_CATALOGUE
  const addressCurrent = addressState.clientId === draft.client?.id
  // A tap on a choice that is already made moves on too, so what was filled in from the last booking can simply be tapped through.
  function tapped(event) {
    if (!locked && byHand.current && event.target.matches?.('input[type="radio"]')) glide(afterRadio(event.target.name, draft.sessions.length))
  }
  function editClient(change) {
    edit(change)
    if (byHand.current && change.areaId && draft.details.address?.trim()) glide(STEP.treatment)
  }
  // With a note beside the times that a client has one of them open, the page stays, so the note is read.
  function editTime(change) {
    edit(change)
    if (byHand.current && change.start !== null && change.start !== undefined && !section.current.querySelector('.anb-time-note--held')) glide(STEP.payment)
  }
  // A choice belongs to the touch it came with. Only a list, such as the service area, tells its choice later.
  function touchOver(event) {
    if (!event.target.closest?.('select, label:has(select)')) setTimeout(() => { byHand.current = false })
  }
  return <section className="admin-new-booking" aria-labelledby="new-booking-title" ref={section} onClickCapture={touchOver} onClick={tapped}>
    <header className="anb-header"><h1 id="new-booking-title">New booking</h1><button type="button" className="btn--quiet" disabled={busy} onClick={onCancel}>Cancel</button></header>
    {error && <p className="anb-error" role="alert" ref={errorRef} tabIndex={-1}>{error}</p>}
    {!catalogue && !catalogueError && <p role="status">Loading booking options…</p>}
    {catalogueError && <><p role="alert">{catalogueError}</p><button onClick={() => setAttempt(value => value + 1)}>Retry booking options</button></>}
    {catalogue && <><fieldset className="anb-content" disabled={locked}>
      <section className="anb-block" aria-labelledby="anb-client-title"><h2 id="anb-client-title">Client</h2>
        <ClientStep draft={draft} patch={editClient} catalogue={data} query={query} setQuery={setQuery} clients={search.clients} searchLoading={search.loading} searchError={search.error} selectClient={tapClient} addresses={addressCurrent ? addressState.addresses : []} addressLoading={Boolean(draft.client) && (!addressCurrent || addressState.loading)} addressError={addressCurrent ? addressState.error : ''} createClient={createClient} clientBusy={clientBusy} clientError={clientError} openClient={openClient && !locked ? openClient : undefined} /></section>
      <section className="anb-block" aria-labelledby="anb-treatment-title"><h2 id="anb-treatment-title">Treatment</h2>
        <TreatmentStep draft={draft} patch={edit} catalogue={data} /></section>
      <section className="anb-block" aria-labelledby="anb-time-title"><h2 id="anb-time-title">Date and time</h2>
        <DateTimeStep draft={draft} patch={editTime} duration={duration} loadDay={loadDay} loadTimes={api.times} loadPastTimes={api.pastTimes} reloadKey={availabilityAttempt} /></section>
      <section className="anb-block" aria-labelledby="anb-payment-title"><h2 id="anb-payment-title">Payment, note and repeat</h2>
        <PaymentStep draft={draft} patch={edit} /></section>
    </fieldset>
    <Summary draft={draft} catalogue={data} quote={quote} />
    {!quote && !quoteError && draft.serviceId && draft.areaId && <p role="status">Updating price…</p>}
    {quoteError && <><p role="alert">{quoteError}</p><button type="button" disabled={locked} onClick={() => setAttempt(value => value + 1)}>Retry price</button></>}
    <footer className="anb-footer"><span className="anb-footer-total">{quote ? <><span>Total</span> <b className="figure">{money(quote.total_gbp)}</b></> : 'Total to come'}</span>
      <button type="button" className="btn--primary btn--lg" disabled={busy || clientBusy} onClick={create}>{busy ? (draft.past ? 'Recording…' : 'Creating booking…') : draft.submission ? 'Retry creation' : draft.past ? 'Record booking' : 'Create booking'}</button></footer></>}
  </section>
}
