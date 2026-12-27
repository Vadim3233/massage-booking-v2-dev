import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { supabase } from '../../lib/supabase.js'
import { createBookingApi } from './bookingApi.js'
import { createBookingStore } from './bookingStore.js'
import Icon from '../../ui/icons.jsx'
import { activeHold, browserClientKey, draftKey, money, newSession, STEPS, timeLabel } from './bookingDraft.js'
import { dayParts } from './dateStrip.js'
import { presetFromSearch, stepForPreset } from './deepLink.js'
import { readUsual, rememberUsual } from './usualBooking.js'
import { friendlyError } from './friendlyError.js'
import { useBookingHistory } from './useBookingHistory.js'
import { useClientAuth } from '../auth/useClientAuth.js'
import { useLinkProblem } from '../auth/linkProblem.js'
import AuthPanel from '../auth/AuthPanel.jsx'
import { AreaStep, TimeStep, TreatmentStep } from './components/SelectionSteps.jsx'
import PeopleLengthStep from './components/PeopleLengthStep.jsx'
import ReviewStep from './components/ReviewStep.jsx'
import DetailsStep from './components/DetailsStep.jsx'
import PaymentStep from './components/PaymentStep.jsx'
import ConfirmationStep from './components/ConfirmationStep.jsx'
import HoldNotice from './components/HoldNotice.jsx'
import { bankFromSettings, chooseBank, paymentConfig } from './paymentConfig.js'
import { useBookingRules } from '../bookingRules.js'
import { useWelcome } from '../welcome.js'
import { useWhatsApp, WHATSAPP_HELLO } from '../whatsapp.js'
import WhatsAppButton from '../WhatsAppButton.jsx'
import { minimumFor } from '../../booking/bookingWords.js'
import { createVisitLog, STEP_KINDS } from './visitLog.js'
import { catalogueForOffer, offerCodeFromPath, offerFromRow } from './slotOffer.js'
import { OfferCard, OfferGone, OfferTimeStep } from './components/OfferPanel.jsx'
import { giftCodeFromSearch, giftFromRow, giftSessions } from './giftCode.js'
import { GiftCard, GiftCodeBox } from './components/GiftPanel.jsx'
import './booking.css'

const api = createBookingApi(supabase)
const fallbackBank = paymentConfig(import.meta.env)
// How long a screen takes to fade away: the same as .is-leaving in booking.css.
const LEAVE_MS = 350

export default function BookingFlow() {
  const [store] = useState(() => createBookingStore({ api, storage: sessionStorage, clientKey: browserClientKey(localStorage) }))
  const { draft, step, busy, error, quote, quoteError, result } = useSyncExternalStore(store.subscribe, store.getSnapshot)
  // The time is held only while the client is on the page: let go when it closes or they go elsewhere, held again if they come back
  // (but not when they came back through an offer or gift link: that starts the booking afresh).
  useEffect(() => {
    if (offerCodeFromPath(window.location.pathname) || giftCodeFromSearch(window.location.search)) store.forget()
    else store.resume()
  }, [store])
  useEffect(() => {
    const leave = () => store.leave()
    const back = event => { if (event.persisted) store.resume() }
    window.addEventListener('pagehide', leave)
    window.addEventListener('pageshow', back)
    return () => { window.removeEventListener('pagehide', leave); window.removeEventListener('pageshow', back) }
  }, [store])
  const jump = useBookingHistory(store, step)
  // One screen fades away before the next one fades in, so a tap never cuts from page to page (Vadim, 27 Dec 2026). The phone's own Back button,
  // and links that open part-way through, go straight there.
  const latestJump = useRef(jump)
  useEffect(() => { latestJump.current = jump })
  const [leavingStep, setLeavingStep] = useState(null)
  const leaveTimer = useRef(0)
  function navigate(target) {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) { jump(target); return }
    clearTimeout(leaveTimer.current)
    setLeavingStep(step)
    leaveTimer.current = setTimeout(() => {
      latestJump.current(target)
      leaveTimer.current = setTimeout(() => setLeavingStep(null), 400)
    }, LEAVE_MS)
  }
  useEffect(() => {
    // Back pressed while a screen is fading: Back wins.
    const stay = () => { clearTimeout(leaveTimer.current); setLeavingStep(null) }
    window.addEventListener('popstate', stay)
    return () => { window.removeEventListener('popstate', stay); clearTimeout(leaveTimer.current) }
  }, [])
  const auth = useClientAuth(supabase)
  const [loadedCatalogue, setCatalogue] = useState(null)
  const [travelFee, setTravelFee] = useState({ user: null, free: false })
  const [catalogueAttempt, setCatalogueAttempt] = useState(0)
  const [catalogueFailed, setCatalogueFailed] = useState(false)
  // A second tap that lands just after a screen has changed is the first tap arriving twice: for a moment the new screen takes no taps.
  const [settledStep, setSettledStep] = useState(step)
  useEffect(() => {
    const timer = setTimeout(() => setSettledStep(step), 400)
    return () => clearTimeout(timer)
  }, [step])
  const settling = settledStep !== step
  const [clock, setClock] = useState(Date.now)
  const [savedBank, setSavedBank] = useState(null)
  const rules = useBookingRules(supabase)
  // The visit log for the Visitors page (ADR-095): which steps this visit reached. Kept in memory only.
  const [visit] = useState(() => createVisitLog((id, kind, detail) => api.recordVisit(id, kind, detail)))
  const opened = useRef(false)
  useEffect(() => {
    if (opened.current) return
    opened.current = true
    visit.record('opened', { step })
  }, [visit, step])
  const totalMinutes = draft.sessions.reduce((sum, session) => sum + session.duration_minutes, 0)
  useEffect(() => {
    const kind = STEP_KINDS[step]
    if (!kind) return
    visit.record(kind, step === 3 ? { minutes: totalMinutes, people: draft.sessions.length } : step === 4 ? { date: draft.date, start: draft.start } : {})
  }, [visit, step]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (draft.bookingId) visit.record('booked', { booking_id: draft.bookingId }) }, [visit, draft.bookingId])
  const welcome = useWelcome(supabase)
  const whatsapp = useWhatsApp(supabase)
  // A special-price offer's link (/offer/<code>): read what it offers, then start the booking with its time, length and price fixed.
  // 'loading', 'open', 'busy' (someone else is booking it right now) or why it cannot be booked ('taken', 'closed', 'missing').
  const [offerCode] = useState(() => offerCodeFromPath(window.location.pathname))
  // Booked from this link already (on this page): the confirmation shows, as for any booking, and the link is not read again.
  const [bookedHere] = useState(() => { const mine = store.getSnapshot().draft; return Boolean(offerCode && mine.offer?.code === offerCode && mine.bookingId) })
  const [offerState, setOfferState] = useState(() => (offerCode ? (bookedHere ? 'open' : 'loading') : null))
  useEffect(() => {
    if (!offerCode || bookedHere) return undefined
    let live = true
    api.offer(offerCode, browserClientKey(localStorage)).then(async (row) => {
      if (!live) return
      if (row.state === 'open' || row.state === 'busy') await store.startOffer(offerFromRow(offerCode, row))
      if (live) setOfferState(row.state)
    }, (err) => { if (live) { setOfferState('closed'); store.setError(friendlyError(err)) } })
    return () => { live = false }
  }, [offerCode, bookedHere, store])
  // A gift voucher's link (/?gift=<code>, ADR-101): check the code, then the booking carries it. Its length and people are set with the treatment.
  const [giftCode] = useState(() => giftCodeFromSearch(window.location.search))
  useEffect(() => {
    const mine = store.getSnapshot().draft
    if (!giftCode || offerCode || mine.bookingId || mine.gift?.code === giftCode) return undefined
    let live = true
    api.checkGift(giftCode).then(row => { if (live) store.startGift(giftFromRow(giftCode, row)) }, err => { if (live) store.setError(friendlyError(err)) })
    return () => { live = false }
  }, [giftCode, offerCode, store])
  function bookWithoutGift() {
    store.removeGift()
    const url = new URL(window.location.href)
    url.searchParams.delete('gift')
    window.history.replaceState(window.history.state, '', url)
  }
  // The test-client helper exists only in development builds: the live page and its previews never offer it.
  const testMode = import.meta.env.DEV
  useEffect(() => {
    let live = true
    api.catalogue().then((data) => { if (live) { setCatalogue(data); setCatalogueFailed(false) } }).catch((err) => { if (live) { setCatalogueFailed(true); store.setError(friendlyError(err)) } })
    return () => { live = false }
  }, [store, catalogueAttempt])
  useEffect(() => {
    // Timers can pause in a sleeping tab. Reconcile the absolute server deadline
    // immediately on return, as well as while the page is active.
    const refresh = () => { setClock(Date.now()); store.expireHold() }
    const timer = setInterval(refresh, 1000)
    window.addEventListener('focus', refresh)
    window.addEventListener('pageshow', refresh)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      clearInterval(timer)
      window.removeEventListener('focus', refresh)
      window.removeEventListener('pageshow', refresh)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [store])
  const signedInUser = auth.session?.user?.id
  // Vadim can let a client off the travel fee, and off an area's minimum booking. Once they are signed in, the areas and prices then show no
  // travel fee and every length is offered (the database decides either way).
  const [minimumOff, setMinimumOff] = useState({ user: null, off: false })
  useEffect(() => {
    if (!signedInUser) return undefined
    let live = true
    supabase.from('clients').select('no_travel_fee,no_minimum_booking').eq('auth_user_id', signedInUser).maybeSingle()
      .then(({ data }) => {
        if (!live) return
        setTravelFee({ user: signedInUser, free: Boolean(data?.no_travel_fee) })
        setMinimumOff({ user: signedInUser, off: Boolean(data?.no_minimum_booking) })
      }, () => { /* The usual fees and minimums are shown. */ })
    return () => { live = false }
  }, [signedInUser])
  const freeTravel = Boolean(signedInUser) && travelFee.user === signedInUser && travelFee.free
  // A gift voucher was sold for its length, so an area's minimum booking does not apply to it (the database agrees).
  const noMinimum = Boolean(draft.gift) || (Boolean(signedInUser) && minimumOff.user === signedInUser && minimumOff.off)
  const plainCatalogue = useMemo(() => (loadedCatalogue && freeTravel
    ? { ...loadedCatalogue, areas: loadedCatalogue.areas.map(area => ({ ...area, travel_surcharge_gbp: 0 })) }
    : loadedCatalogue), [loadedCatalogue, freeTravel])
  // An offer allows only its own length, at its own all-in price, with no extras.
  const offer = draft.offer
  const catalogue = useMemo(() => catalogueForOffer(plainCatalogue, offer), [plainCatalogue, offer])
  useEffect(() => {
    if (!signedInUser || step < 6) return undefined
    let live = true
    api.bankDetails().then(row => { if (live) setSavedBank(bankFromSettings(row)) }, () => { /* The build-time details remain the fallback. */ })
    return () => { live = false }
  }, [signedInUser, step])
  const bank = chooseBank(savedBank, fallbackBank)
  // An email link that was used already, or has run out, brings the person back here with the reason in the address.
  const linkProblem = useLinkProblem()
  const held = activeHold(draft, clock)
  const remaining = draft.hold ? Math.max(0, Math.ceil((Date.parse(draft.hold.expires_at) - clock) / 1000)) : 0
  useEffect(() => { store.expireHold() }, [store, clock, busy])
  // A new screen starts at its heading: named in the tab, read out first by a screen reader, and the page back at the top.
  // Signing in or carrying on as a guest swaps the content inside a step, so that counts as a new screen too.
  const needsAuth = step >= 5 && !auth.session
  const screen = `${step}:${needsAuth ? 'sign-in' : 'main'}`
  const lastScreen = useRef(null)
  useEffect(() => {
    document.title = `${STEPS[Math.min(step, STEPS.length - 1)]} · Book a massage · VadMassage`
    if (lastScreen.current === null) { lastScreen.current = screen; return }
    if (lastScreen.current === screen) return
    lastScreen.current = screen
    window.scrollTo(0, 0)
    document.querySelector('.booking-main h1')?.focus({ preventScroll: true })
  }, [screen, step])
  // A message about what just went wrong is brought into view: the button that caused it may be far below.
  const alertBox = useRef(null)
  useEffect(() => { if (error && step !== 6) alertBox.current?.scrollIntoView({ block: 'center' }) }, [error, step])
  // A link with the area, treatment and length in it (see deepLink.js) opens the booking part-way through, unless a booking is already under way.
  const presetChecked = useRef(false)
  useEffect(() => {
    if (!catalogue || presetChecked.current) return
    presetChecked.current = true
    if (offerCode || step !== 0 || draft.areaId || draft.serviceId || draft.sessions.length || draft.bookingId) return
    const preset = presetFromSearch(window.location.search, catalogue)
    if (!preset?.areaId) return
    store.changeSelection({ areaId: preset.areaId, ...(preset.serviceId ? { serviceId: preset.serviceId, sessions: preset.minutes ? [newSession(preset.minutes)] : [], enhancementIds: [] } : {}) })
      // A length under the area's minimum stops at the lengths, where the reason is shown.
      .then((saved) => { if (saved) jump(preset.minutes && preset.minutes < minimumFor(catalogue.areas.find(area => area.id === preset.areaId)) ? 2 : stepForPreset(preset)) })
  }, [catalogue, step, draft, store, jump, offerCode])
  // The last booking made on this phone is offered again, so a regular client is two taps from choosing a time.
  useEffect(() => { if (draft.bookingId) rememberUsual(localStorage, draft) }, [draft])
  const usual = useMemo(() => (catalogue && !draft.bookingId && !offer ? readUsual(localStorage, catalogue) : null), [catalogue, draft.bookingId, offer])
  async function bookUsual(go) {
    const total = usual.durations.reduce((sum, minutes) => sum + minutes, 0)
    const short = total < minimumFor(catalogue.areas.find(area => area.id === usual.areaId), noMinimum)
    if (await store.changeSelection({ areaId: usual.areaId, serviceId: usual.serviceId, sessions: usual.durations.map(newSession), enhancementIds: [] })) go(short ? 2 : 3)
  }
  // "Book another session" starts again with the same treatment and length, straight at the times (ADR-097); otherwise from the beginning.
  function startAgain(another = false) {
    sessionStorage.removeItem(draftKey)
    window.location.assign(another ? '/?another=1' : '/')
  }
  const anotherChecked = useRef(false)
  useEffect(() => {
    if (!catalogue || anotherChecked.current) return
    anotherChecked.current = true
    const url = new URL(window.location.href)
    if (url.searchParams.get('another') !== '1') return
    url.searchParams.delete('another')
    window.history.replaceState(window.history.state, '', url)
    if (usual && step === 0 && !draft.bookingId && !draft.sessions.length) bookUsual(jump)
  }, [catalogue, usual, step, draft]) // eslint-disable-line react-hooks/exhaustive-deps
  // The payment page asks the health question before the appointment is reserved, so nothing is reserved on the way there (ADR-126).
  async function goWithQuote(target) {
    if (await store.loadQuote()) navigate(target)
  }
  const isGuest = Boolean(auth.session?.user?.is_anonymous)
  async function startGuest() {
    const { error: guestError } = await supabase.auth.signInAnonymously()
    if (guestError) throw guestError
  }
  // A guest who changes their mind: the guest login is ended on this device and the choices come back with sign-in open. The booking so far
  // (the choices, the held time, anything typed) stays in the draft, and a signed-in account takes it over when the details screen opens.
  // This is only offered on the details screen, before any booking exists.
  const [wantsAccount, setWantsAccount] = useState(false)
  if (auth.session && wantsAccount) setWantsAccount(false)
  async function leaveGuest() {
    if (!isGuest || draft.bookingId) return
    const { error: signOutError } = await supabase.auth.signOut()
    if (signOutError) { store.setError(friendlyError(signOutError)); return }
    setWantsAccount(true)
  }
  // Signing in from the top of any page, before anything is chosen: the details are then filled in later and the guest question never comes up.
  // A guest can do the same until a booking is made; once there is a booking the page has no way back, as before.
  const [signInOpen, setSignInOpen] = useState(false)
  if (signInOpen && auth.session && !isGuest) setSignInOpen(false)
  const signedInAccount = Boolean(auth.session) && !isGuest
  async function signOut() {
    const { error: signOutError } = await supabase.auth.signOut()
    if (signOutError) store.setError(friendlyError(signOutError))
  }
  useEffect(() => { if (signInOpen) document.getElementById('gate-title')?.focus() }, [signInOpen])
  async function startNewTestGuest(details) {
    if (!testMode || !auth.session?.user?.is_anonymous) {
      throw new Error('The test client helper is only available for an anonymous guest session.')
    }
    const previousUserId = auth.session.user.id
    const { error: signOutError } = await supabase.auth.signOut()
    if (signOutError) throw signOutError
    const { data, error: signInError } = await supabase.auth.signInAnonymously()
    if (signInError) throw signInError
    const userId = data.user?.id
    if (!userId || userId === previousUserId) throw new Error('Unable to create a fresh test client. Please retry.')
    store.edit({ details, ownerUserId: userId })
    return userId
  }
  const canGoBack = step > 0 && step < 7 && !draft.pending && !draft.bookingId
  const shown = Math.min(step, STEPS.length - 1)
  // The gate on the details screen has its own sign-in, and once a booking exists there is no way back, so the top of the page offers neither then.
  const showSignIn = signInOpen && !needsAuth && !signedInAccount && !draft.bookingId
  const accountControl = !auth.ready || draft.bookingId ? null
    : signedInAccount ? <button type="button" className="btn--quiet btn--small" onClick={signOut}>Sign out</button>
      : needsAuth ? null
        : <button type="button" className="btn--quiet btn--small" aria-expanded={showSignIn} aria-controls={showSignIn ? 'header-sign-in' : undefined} onClick={() => setSignInOpen(open => !open)}>Sign in</button>
  return <div className="booking-shell booking-flow">
    <header className="brand"><a className="brand-link" href="/"><b className="brand-mark" aria-hidden="true">VM</b>VadMassage</a>
      <div className="brand-actions">{accountControl}<a className="brand-aside" href="/account">Your bookings</a><span className="sr-only" role="status">{signedInAccount ? 'You are signed in.' : ''}</span></div></header>
    {showSignIn && <div className="header-sign-in" id="header-sign-in"><AuthPanel client={supabase} level={2} heading="Sign in" redirectTo={`${window.location.origin}${window.location.pathname}?step=${step}`} /></div>}
    <main className={`booking-main ${settling ? 'is-settling' : ''}`}>
      <nav className="stepper" aria-label="Booking progress">
        <div className="stepper-row">
          {catalogue && canGoBack ? <button className="btn--quiet btn--small back" disabled={busy} onClick={() => navigate((offer || draft.gift) && step === 3 ? 1 : step - 1)}><Icon name="left" size={20} />Back</button> : <span />}
          <p className="progress-summary">Step {shown + 1} of {STEPS.length} · {STEPS[shown]}</p>
        </div>
        <div className="progress-bar" aria-hidden="true">{STEPS.map((label, index) => <span key={label} className={index < shown ? 'done' : index === shown ? 'current' : ''} />)}</div>
        <ol role="list" className="progress">{STEPS.map((label, index) => <li key={label} aria-current={step === index ? 'step' : undefined}>{label}</li>)}</ol>
      </nav>
      <p className="sr-only" role="status">{busy ? 'Please wait…' : ''}</p>
      <div className={`busy-bar ${busy ? 'is-on' : ''}`} aria-hidden="true" />
      {!draft.bookingId && <HoldNotice hold={draft.hold} remaining={remaining} busy={busy} pending={draft.pending} error={error} extend={store.extendHold} release={store.releaseHold} />}
      {error && step !== 6 && <p role="alert" className="error" ref={alertBox}>{error}</p>}
      {auth.error && <p role="alert" className="error">{auth.error}</p>}
      {linkProblem && <p role="alert" className="error">{linkProblem}</p>}
      {offerCode && offerState && !['loading', 'open', 'busy'].includes(offerState) && !draft.bookingId ? <OfferGone state={offerState} />
        : offerState === 'loading' ? <div className="skeleton-rows" role="status"><span className="sr-only">Getting your special offer…</span><span className="skeleton" /><span className="skeleton" /></div>
        : !catalogue ? (catalogueFailed
        ? <>{step === 6 && error && <p role="alert" className="error">{error}</p>}<button className="btn--tonal" onClick={() => { setCatalogueFailed(false); store.setError(''); setCatalogueAttempt(catalogueAttempt + 1) }}>Try again</button></>
        : <div className="skeleton-rows" role="status"><span className="sr-only">Just getting things ready…</span><span className="skeleton" /><span className="skeleton" /><span className="skeleton" /></div>) : <>
        {!held && step >= 4 && step < 7 && !draft.pending && !draft.bookingId && <button className="btn--tonal" onClick={() => navigate(3)}>Choose a time again</button>}
        {/* Details and Payment: what is being booked, always in sight, so nobody pays without seeing it. */}
        {(step === 5 || step === 6) && draft.date && draft.start != null && <p className="trip-pill" aria-label="Your booking">
          <span>{(({ weekday, day, month }) => `${weekday} ${day} ${month}`)(dayParts(draft.date))}</span><span>{timeLabel(draft.start)}</span>{quote && <b>{money(quote.to_pay_gbp ?? quote.total_gbp)}</b>}</p>}
        <fieldset className={`screen enter ${busy ? 'is-busy' : ''} ${leavingStep === step ? 'is-leaving' : ''}`} key={step}>
          {step === 0 && <AreaStep welcome={welcome} whatsapp={whatsapp} rules={rules} catalogue={catalogue} usual={usual} bookUsual={() => bookUsual(navigate)} intro={offer ? <OfferCard offer={offer} busy={offerState === 'busy'} /> : draft.gift ? <GiftCard gift={draft.gift} remove={bookWithoutGift} /> : null} choose={async (areaId) => { if (areaId === draft.areaId || await store.changeSelection({ areaId })) navigate(1) }} />}
          {step === 0 && !offer && !draft.gift && <GiftCodeBox />}
          {step === 1 && <TreatmentStep catalogue={catalogue} choose={async (serviceId) => {
            // An offer's length is fixed, so the people-and-length step is skipped.
            if (offer) { if ((serviceId === draft.serviceId && draft.sessions.length) || await store.changeSelection({ serviceId, sessions: [newSession(offer.minutes)], enhancementIds: [] })) navigate(3); return }
            // A gift voucher sets the people and the length too (a longer time can still be chosen from the review screen).
            if (draft.gift) { if ((serviceId === draft.serviceId && draft.sessions.length === draft.gift.people) || await store.changeSelection({ serviceId, sessions: giftSessions(draft.gift, newSession), enhancementIds: draft.gift.extraIds || [] })) navigate(3); return }
            if (serviceId === draft.serviceId || await store.changeSelection({ serviceId, sessions: [], enhancementIds: [] })) navigate(2)
          }} />}
          {offer && (step === 2 || step === 3) && <OfferTimeStep offer={offer} busy={busy} hold={async () => { if (await store.holdOffer()) await goWithQuote(4) }} />}
          {!offer && step === 2 && <PeopleLengthStep draft={draft} catalogue={catalogue} edit={store.edit} noMinimum={noMinimum}
            choose={async (durations) => {
              const same = durations.length === draft.sessions.length && durations.every((minutes, index) => draft.sessions[index].duration_minutes === minutes)
              if (same || await store.changeSelection({ sessions: durations.map(newSession) })) navigate(3)
            }} />}
          {!offer && step === 3 && <TimeStep rules={rules} draft={draft} loadAvailability={store.availability} next={() => goWithQuote(4)}
            selectSlot={(start, date) => { visit.record('time', { date, start, minutes: totalMinutes }); return store.selectSlot(start, date) }}
            wanted={{ load: api.wantedTimes, ask: api.askForTime, record: visit.record, signedIn: Boolean(auth.session) }} />}
          {step === 4 && <ReviewStep draft={draft} catalogue={catalogue} quote={quote} quoteError={quoteError} edit={store.edit} navigate={navigate} refreshQuote={store.refreshQuote} retryQuote={store.retryQuote} next={() => goWithQuote(5)} />}
          {!auth.ready && step >= 5 && <p role="status">Checking your account…</p>}
          {auth.ready && needsAuth && <AuthPanel client={supabase} onGuest={startGuest} startOpen={wantsAccount} />}
          {step === 5 && auth.session && <DetailsStep key={auth.session.user.id} draft={draft} areas={catalogue?.areas || []} chooseArea={(areaId) => store.edit({ areaId })} user={auth.session.user} api={api} edit={store.edit} report={store.setError} guest={isGuest} onSwitchToAccount={isGuest && !draft.bookingId ? leaveGuest : undefined} newTestGuest={startNewTestGuest} next={() => goWithQuote(6)} />}
          {step === 6 && auth.session && <PaymentStep rules={rules} draft={draft} quote={quote} quoteError={quoteError} bank={bank} api={api} store={store} finalize={(health) => store.finalize(auth.session.user.id, health)} held={held} error={error} chooseTimeAgain={() => navigate(3)} />}
          {step === 7 && auth.session && <ConfirmationStep id={draft.bookingId} result={result} api={api} bank={bank} quote={quote} again={startAgain} />}
        </fieldset>
      </>}
    </main>
    <WhatsAppButton number={whatsapp} text={WHATSAPP_HELLO.booking} note="A question, or something came up?" />
    <footer>Personal treatments, thoughtfully arranged. <a href="https://vadmassage.com">Contact Vadim</a>
      <p className="privacy-note">To make booking easier, I note which steps of this page are used and which times people look for. This uses no cookies, saves nothing on your phone, and is deleted after 90 days.</p></footer>
  </div>
}
