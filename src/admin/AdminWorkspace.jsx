import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import Calendar from './Calendar.jsx'
import { useUnreadAlerts } from './useUnreadAlerts.js'
import { useNewBookings } from './useNewBookings.js'
import NewBookings from './NewBookings.jsx'
import { useToCheck } from './useToCheck.js'
import { today } from './calendarPresentation.js'
import { forgetDraftFor } from './adminBookingDraft.js'
import GlidePill from '../ui/GlidePill.jsx'
import Icon from '../ui/icons.jsx'
import { Loading, PageLoading } from '../ui/Loading.jsx'
import { toast } from '../ui/toast.js'
import ToastHost from '../ui/ToastHost.jsx'
import './agenda.css'
import './calendarViews.css'
import { readLastView, writeLastView } from './calendarGrid.js'
import { useNarrow } from './calendarHooks.js'
const Agenda = lazy(() => import('./Agenda.jsx'))
const MonthView = lazy(() => import('./MonthView.jsx'))
const WeekView = lazy(() => import('./WeekView.jsx'))
const VIEW_PATHS = { day: '/admin', week: '/admin/week', month: '/admin/month', agenda: '/admin/agenda' }
const VIEW_OF_SURFACE = { '/admin': 'day', '/admin/week': 'week', '/admin/month': 'month', '/admin/agenda': 'agenda' }
const PaymentReview = lazy(() => import('./PaymentReview.jsx'))
const Alerts = lazy(() => import('./Alerts.jsx'))
const ScheduleSettings = lazy(() => import('./ScheduleSettings.jsx'))
const DaySettings = lazy(() => import('./DaySettings.jsx'))
const DayHoursGrid = lazy(() => import('./DayHoursGrid.jsx'))
const Clients = lazy(() => import('./Clients.jsx'))
const ServicesSettings = lazy(() => import('./SettingsCatalogue.jsx').then(module => ({ default: module.ServicesSettings })))
const AreasSettings = lazy(() => import('./SettingsCatalogue.jsx').then(module => ({ default: module.AreasSettings })))
const BankSettings = lazy(() => import('./SettingsBank.jsx'))
const ReceiptSettings = lazy(() => import('./SettingsReceipts.jsx'))
const RulesSettings = lazy(() => import('./SettingsRules.jsx'))
const WelcomeSettings = lazy(() => import('./SettingsWelcome.jsx'))
const WhatsAppSettings = lazy(() => import('./SettingsWhatsApp.jsx'))
const BookWithAiSettings = lazy(() => import('./SettingsBookWithAi.jsx'))
const ShareLink = lazy(() => import('./ShareLink.jsx'))
const Income = lazy(() => import('./Income.jsx'))
const ShareMessageSettings = lazy(() => import('./SettingsShareMessage.jsx'))
const ReviewSettings = lazy(() => import('./SettingsReviews.jsx'))
const HelpPage = lazy(() => import('./HelpPage.jsx'))
const GoogleCalendarSettings = lazy(() => import('./SettingsGoogleCalendar.jsx'))
const FamilyAlertsSettings = lazy(() => import('./SettingsFamilyAlerts.jsx'))
const Waitlist = lazy(() => import('./Waitlist.jsx'))
const Visitors = lazy(() => import('./Visitors.jsx'))
const ExtrasSettings = lazy(() => import('./SettingsCatalogue.jsx').then(module => ({ default: module.ExtrasSettings })))
const ClientProfile = lazy(() => import('./ClientProfile.jsx'))
const CombineClients = lazy(() => import('./CombineClients.jsx'))
const BookingDestination = lazy(() => import('./BookingDestination.jsx'))
const AdminNewBooking = lazy(() => import('./AdminNewBooking.jsx'))
const GiftVouchers = lazy(() => import('./GiftVouchers.jsx'))

// The More menu, grouped by what she is doing. Each pair is a route and the words on the link.
const MORE_GROUPS = [
  ['Every day', [['/admin/visitors', 'Visitors'], ['/admin/waitlist', 'Waitlist'], ['/admin/schedule', 'Working hours and special days'], ['/admin/settings/link', 'Your booking link'], ['/admin/settings/google-calendar', 'Google Calendar'], ['/admin/settings/family-alerts', 'Family alerts']]],
  ['Money', [['/admin/income', 'Income'], ['/admin/gifts', 'Gift vouchers']]],
  ['What you offer', [['/admin/settings/services', 'Services and prices'], ['/admin/settings/extras', 'Extras'], ['/admin/settings/areas', 'Areas and travel fees']]],
  ['Payments and rules', [['/admin/settings/bank', 'Bank transfer details'], ['/admin/settings/receipts', 'Receipt details'], ['/admin/settings/rules', 'Booking rules']]],
  ['What clients read', [['/admin/settings/welcome', 'Welcome message'], ['/admin/settings/whatsapp', 'WhatsApp button'], ['/admin/settings/book-with-ai', 'Book with AI'], ['/admin/settings/share-message', 'Share message'], ['/admin/settings/google-reviews', 'Google reviews']]],
  ['Help', [['/admin/help', 'Help: how the app works']]],
]
const SETTINGS_PAGES = MORE_GROUPS.flatMap(([, links]) => links.map(([path]) => path))
// Each settings page is named in the tab and read out first by its own name, not as "Settings".
const SETTINGS_TITLES = Object.fromEntries(MORE_GROUPS.flatMap(([, links]) => links))
const plainClick = event => !event.ctrlKey && !event.metaKey && !event.shiftKey && event.button === 0
function AdminLink({ href, navigate, children, ...rest }) {
  return <a href={href} onClick={event => { if (plainClick(event)) { event.preventDefault(); navigate(href) } }} {...rest}>{children}</a>
}
const readRoute = () => ({ path: window.location.pathname.replace(/\/$/, '') || '/admin', search: window.location.search, background: window.history.state?.adminBackground, returnTo: window.history.state?.adminReturnTo, fromBooking: Boolean(window.history.state?.adminFromBooking) })
export default function AdminWorkspace({ signOut, ownerId }) {
  const [route, setRoute] = useState(readRoute)
  const [revision, setRevision] = useState(0)
  const [agendaHome, setAgendaHome] = useState(0)
  const [opener, setOpener] = useState(null)
  const [unreadAlerts, refreshAlerts] = useUnreadAlerts()
  const [toCheck, refreshToCheck] = useToCheck(revision)
  const [newBookings, bookingSeen, refreshNewBookings] = useNewBookings(revision)
  // Something was dealt with on another page: the card, and both numbers, are read again at once.
  const settled = useCallback(() => { refreshAlerts(); refreshNewBookings(); refreshToCheck() }, [refreshAlerts, refreshNewBookings, refreshToCheck])
  const [fabCompact, setFabCompact] = useState(false)
  const guard = useRef(null)
  const viewedDay = useRef(undefined)
  const rememberDay = useCallback(day => { viewedDay.current = day }, [])
  const currentRoute = useRef(route)
  useEffect(() => { currentRoute.current = route }, [route])
  const registerGuard = useCallback(fn => { guard.current = fn }, [])
  // The New booking button shrinks to a plus while she scrolls, and opens out again at the top.
  useEffect(() => {
    const scroll = () => setFabCompact(window.scrollY > 120)
    window.addEventListener('scroll', scroll, { passive: true })
    return () => window.removeEventListener('scroll', scroll)
  }, [])
  useEffect(() => {
    const pop = () => {
      const next = readRoute()
      const previous = currentRoute.current
      if (previous.path === '/admin/bookings/new' && next.path !== previous.path && guard.current && !guard.current()) {
        window.history.pushState({ adminWizard: true, adminReturnTo: previous.returnTo }, '', previous.path + previous.search)
        return
      }
      setRoute(next)
    }
    window.addEventListener('popstate', pop)
    return () => window.removeEventListener('popstate', pop)
  }, [])
  function navigate(path, background) {
    if (route.path === '/admin/bookings/new' && !path.startsWith('/admin/bookings/new') && guard.current && !guard.current()) return
    window.history.pushState(background ? { adminBackground: background } : {}, '', path)
    if (!background && (path === '/admin' || path === '/admin/agenda')) setAgendaHome(value => value + 1)
    setRoute(readRoute())
    if (!background) window.scrollTo(0, 0)
  }
  const creating = route.path === '/admin/bookings/new'
  const match = !creating && route.path.match(/^\/admin\/bookings\/([^/]+)$/)
  const context = match ? route.background : route.path + route.search
  const rawSurface = context?.split('?')[0]
  const date = new URLSearchParams(context?.split('?')[1]).get('date') || undefined
  // Opening the Admin, or pressing Calendar, shows the calendar view used last on this device (the Agenda the first time). The day view lives at
  // /admin/day (or /admin?date=...), the Week and Month views at /admin/week and /admin/month (ADR-112).
  const surface = rawSurface === '/admin/day' ? '/admin' : rawSurface === '/admin' && !date ? VIEW_PATHS[readLastView()] : rawSurface
  const clientParam = new URLSearchParams(context?.split('?')[1]).get('client') || undefined
  const profile = context?.split('?')[0].match(/^\/admin\/clients\/([0-9a-f-]{36})$/i)
  // Two profiles to look at side by side: /admin/clients/combine?a=<id>&b=<id>
  const pairParams = new URLSearchParams(context?.split('?')[1])
  const [pairA, pairB] = [pairParams.get('a') || '', pairParams.get('b') || '']
  const combining = surface === '/admin/clients/combine' && /^[0-9a-f-]{36}$/i.test(pairA) && /^[0-9a-f-]{36}$/i.test(pairB) && pairA.toLowerCase() !== pairB.toLowerCase()
  // Opening a booking, from wherever, is seeing it: its alerts are read and its card goes (unless it still needs a yes).
  const openId = match ? match[1] : null
  useEffect(() => { if (openId) bookingSeen(openId).then(refreshAlerts, () => {}) }, [openId, bookingSeen, refreshAlerts])
  // A decision made on a booking also settles its alerts, so the number is read again with everything else.
  useEffect(() => { if (revision) refreshAlerts() }, [revision, refreshAlerts])
  const newIds = new Set(newBookings.filter(row => row.is_new !== false).map(row => row.id))
  const cardIds = new Set(newBookings.map(row => row.id))
  const calendarSurface = ['/admin', '/admin/agenda', '/admin/week', '/admin/month'].includes(surface)
  const daySettingsSurface = surface === '/admin/day-settings'
  const daySettingsBack = (!match && route.returnTo) || (date ? `/admin?date=${date}` : '/admin')
  const dayHoursSurface = surface === '/admin/day-hours'
  const clientsSurface = surface === '/admin/clients' || Boolean(profile) || combining
  function close() {
    if (route.background) window.history.back()
    else { window.history.replaceState({}, '', '/admin'); setRoute(readRoute()) }
  }
  // Week and Month keep the week or month on show in the address as it changes, so a booking opened from them comes back to that one.
  const openBooking = id => { setOpener(document.activeElement); navigate(`/admin/bookings/${id}`, !match && ['/admin/week', '/admin/month'].includes(window.location.pathname) ? window.location.pathname + window.location.search : context) }
  const newBooking = (date, clientId) => {
    const returnTo = clientId ? `/admin/clients/${clientId}` : surface === '/admin/agenda' ? surface : ['/admin/week', '/admin/month'].includes(surface) ? `${surface}?date=${date}` : `/admin?date=${date}`
    window.history.pushState({ adminReturnTo: returnTo }, '', `/admin/bookings/new?date=${date}${clientId ? `&client=${clientId}` : ''}`)
    setRoute(readRoute())
    window.scrollTo(0, 0)
  }
  // The client's name in New booking opens their page without the discard question: the half-made booking is saved as she goes, and the page's back
  // link goes back one step, to the booking as it was (with where it was started from).
  const openClientFromBooking = id => {
    window.history.pushState({ adminFromBooking: true }, '', `/admin/clients/${id}`)
    setRoute(readRoute())
    window.scrollTo(0, 0)
  }
  // One date's settings, a page of its own with the date in the address. Back goes to where it was opened from.
  const openDaySettings = (day, returnTo) => {
    window.history.pushState({ adminReturnTo: returnTo }, '', `/admin/day-settings?date=${day}`)
    setRoute(readRoute())
    window.scrollTo(0, 0)
  }
  // A day as half-hour blocks, opened with Edit hours from the Day view. Cancel and Save go back to that day.
  const openDayHours = (day, returnTo = `/admin?date=${day}`) => {
    window.history.pushState({ adminReturnTo: returnTo }, '', `/admin/day-hours?date=${day}`)
    setRoute(readRoute())
    window.scrollTo(0, 0)
  }
  function created(result) {
    guard.current = null
    setRevision(value => value + 1)
    // The booking opens over the page she started from: the Agenda or the client's page, or else the day it is on.
    const startedFrom = route.returnTo
    const background = startedFrom === '/admin/agenda' || startedFrom?.startsWith('/admin/clients/') || startedFrom?.startsWith('/admin/week') || startedFrom?.startsWith('/admin/month') ? startedFrom : `/admin?date=${result.date}`
    window.history.replaceState({}, '', background)
    window.history.pushState({ adminBackground: background }, '', `/admin/bookings/${result.booking_id}`)
    setOpener(null)
    setRoute(readRoute())
    window.scrollTo(0, 0)
  }
  const moreSurface = ['/admin/more', ...SETTINGS_PAGES].includes(surface)
  const openCombine = (a, b) => navigate(`/admin/clients/combine?a=${a}&b=${b}`)
  const screen = creating ? 'New booking' : match ? 'Booking' : profile ? 'Client' : combining ? 'Same person?' : ({ '/admin': 'Day', '/admin/week': 'Week', '/admin/month': 'Month', '/admin/agenda': 'Agenda', '/admin/review': 'To check', '/admin/alerts': 'Alerts', '/admin/clients': 'Clients', '/admin/more': 'More', '/admin/waitlist': 'Waitlist', '/admin/schedule': 'Working hours', '/admin/day-settings': 'Day settings' }[surface] || (SETTINGS_PAGES.includes(surface) ? SETTINGS_TITLES[surface] : 'Admin'))
  const previousScreen = useRef(null)
  const headingFocusWanted = useRef(false)
  useEffect(() => {
    document.title = `${screen} \u00b7 Admin \u00b7 VadMassage`
    const before = previousScreen.current
    previousScreen.current = screen
    // Closing a booking returns focus to where it was opened. Leaving it for another page on purpose (to the receipt details) puts focus on that page's heading.
    const headingWanted = headingFocusWanted.current
    headingFocusWanted.current = false
    if (before === null || before === screen) return
    if (!headingWanted && (before === 'Booking' || screen === 'Booking')) return
    // Most pages load a moment after they are opened, and the page being left stays in place, hidden, until then. So the heading to take focus is
    // the first one that can be seen, and the wait for it is measured in time, because a phone on a slow connection can take seconds to fetch a page.
    const started = performance.now()
    let stopped = false
    const focusHeading = () => {
      if (stopped) return
      const heading = [...document.querySelectorAll('#admin-main h1')].find(item => item.getClientRects().length > 0)
      if (heading) { heading.setAttribute('tabindex', '-1'); heading.focus({ preventScroll: true }) }
      else if (performance.now() - started < 8000) requestAnimationFrame(focusHeading)
    }
    focusHeading()
    return () => { stopped = true }
  }, [screen])
  const needsYou = toCheck.needs.length
  const narrow = useNarrow()
  // The calendar view on show is remembered on this device, so Calendar in the bottom bar opens it next time.
  const currentView = calendarSurface && !match ? VIEW_OF_SURFACE[surface] : null
  useEffect(() => { if (currentView) writeLastView(currentView) }, [currentView])
  // Changing view keeps the day being looked at: Month of November goes to the week (or the day) of the day in view.
  const openView = view => navigate(view === 'agenda' ? '/admin/agenda' : `${view === 'day' ? '/admin/day' : VIEW_PATHS[view]}${viewedDay.current ? `?date=${viewedDay.current}` : ''}`)
  const openViewRef = useRef(openView)
  useEffect(() => { openViewRef.current = openView })
  // Keys on a computer, as in Google Calendar: D, W, M and A change the view.
  useEffect(() => {
    if (!currentView) return
    const press = event => {
      if (event.defaultPrevented || event.repeat || event.ctrlKey || event.metaKey || event.altKey) return
      if (event.target?.closest?.('input, textarea, select, [contenteditable="true"], [role="dialog"], dialog') || document.querySelector('[role="dialog"], dialog[open]')) return
      const view = { d: 'day', w: 'week', m: 'month', a: 'agenda' }[event.key.toLowerCase()]
      if (view && view !== currentView) { event.preventDefault(); openViewRef.current(view) }
    }
    window.addEventListener('keydown', press)
    return () => window.removeEventListener('keydown', press)
  }, [currentView])
  return <>
    <a className="skip-link" href="#admin-main">Skip to the page</a>
    {!creating && <nav inert={Boolean(match)} className="admin-primary-nav" aria-label="Admin navigation">
      <AdminLink href="/admin" navigate={navigate} aria-current={calendarSurface || daySettingsSurface || dayHoursSurface ? 'page' : undefined}><Icon name="calendar" /><span>Calendar</span></AdminLink>
      <AdminLink href="/admin/review" navigate={navigate} aria-current={surface === '/admin/review' ? 'page' : undefined}><Icon name="check" /><span>To check</span>{needsYou > 0 && <small className="admin-badge admin-badge--needs" aria-label={`${needsYou} to check`}>{needsYou > 99 ? '99+' : needsYou}</small>}</AdminLink>
      <AdminLink href="/admin/alerts" navigate={navigate} aria-current={surface === '/admin/alerts' ? 'page' : undefined}><Icon name="bell" /><span>Alerts</span>{unreadAlerts > 0 && <small className="admin-badge" aria-label={`${unreadAlerts} unread`}>{unreadAlerts > 99 ? '99+' : unreadAlerts}</small>}</AdminLink>
      <AdminLink href="/admin/clients" navigate={navigate} aria-current={clientsSurface ? 'page' : undefined}><Icon name="users" /><span>Clients</span></AdminLink>
      <AdminLink href="/admin/more" navigate={navigate} aria-current={moreSurface ? 'page' : undefined}><Icon name="more" filled /><span>More</span></AdminLink>
    </nav>}
    <Suspense fallback={<div className="skeleton-rows" role="status" aria-label="Loading Admin"><span className="skeleton" /><span className="skeleton" /><span className="skeleton" /></div>}>
      <main id="admin-main" className="admin-content" inert={Boolean(match)}>
      {calendarSurface && <nav className="admin-calendar-views glide" aria-label="Calendar views">
        {[['day', 'Day'], ['week', narrow ? '3 days' : 'Week'], ['month', 'Month'], ['agenda', 'Agenda']].map(([view, text]) => <a key={view} href={view === 'day' ? '/admin/day' : VIEW_PATHS[view]} aria-current={currentView === view ? 'page' : undefined} onClick={event => { if (plainClick(event)) { event.preventDefault(); openView(view) } }}>{text}</a>)}
        <GlidePill selector="[aria-current=page]" />
      </nav>}
      {calendarSurface && <NewBookings rows={newBookings} open={openBooking} seen={id => { bookingSeen(id).then(refreshAlerts, failure => toast(failure.message)) }} />}
      {SETTINGS_PAGES.includes(surface) && <AdminLink className="admin-back-link" href="/admin/more" navigate={navigate}>← More</AdminLink>}
      {/* The first visit to a screen fetches it: meanwhile the calendar's views stay put, and any other page keeps its navy band (ADR-130). */}
      <Suspense fallback={calendarSurface ? <Loading label="Loading Admin" /> : <PageLoading label="Loading Admin" back={Boolean(profile)} lines={profile ? 1 : 2} />}>
      {surface === '/admin' && <Calendar newIds={newIds} key={date || 'today'} initialDate={date} signOut={signOut} openBooking={openBooking} openDay={day => openDaySettings(day, `/admin?date=${day}`)} openHours={openDayHours} revision={revision} onDate={rememberDay} />}
      {surface === '/admin/week' && <WeekView key={`week-${agendaHome}`} initialDate={date} openBooking={openBooking} openHours={day => openDayHours(day, `/admin/week?date=${day}`)} openDayView={day => navigate(`/admin?date=${day}`)} revision={revision} onDate={rememberDay} />}
      {surface === '/admin/month' && <MonthView newIds={newIds} key={`month-${agendaHome}`} initialDate={date} openBooking={openBooking} openHours={day => openDayHours(day, `/admin/month?date=${day}`)} openDayView={day => navigate(`/admin?date=${day}`)} revision={revision} onDate={rememberDay} />}
      {daySettingsSurface && <AdminLink className="admin-back-link" href={daySettingsBack} navigate={navigate}>← {daySettingsBack === '/admin/agenda' ? 'Agenda' : 'Day'}</AdminLink>}
      {daySettingsSurface && <DaySettings key={`settings-${date}`} date={date} revision={revision} openBooking={openBooking} changed={() => setRevision(value => value + 1)} done={() => navigate(daySettingsBack)} />}
      {dayHoursSurface && <DayHoursGrid key={`hours-${date}`} date={date} changed={() => setRevision(value => value + 1)} done={() => navigate(daySettingsBack)} />}
      {surface === '/admin/agenda' && <Agenda newIds={newIds} cardIds={cardIds} home={agendaHome} openBooking={openBooking} openDay={day => openDaySettings(day, '/admin/agenda')} revision={revision} toCheck={toCheck} checked={() => { setRevision(value => value + 1); refreshToCheck() }} seeAll={() => navigate('/admin/review')} />}
      {creating && <AdminNewBooking initialDate={date} initialClientId={clientParam} ownerId={ownerId} registerGuard={registerGuard} onCancel={() => navigate(route.returnTo || '/admin')} onCreated={created} openClient={openClientFromBooking} />}
      {surface === '/admin/review' && <PaymentReview openBooking={openBooking} revision={revision} changed={settled} />}
      {surface === '/admin/clients' && <Clients openClient={id => navigate(`/admin/clients/${id}`)} openCombine={openCombine} />}
      {profile && <ClientProfile key={profile[1]} id={profile[1]} back={route.fromBooking ? () => window.history.back() : () => navigate('/admin/clients')} backLabel={route.fromBooking ? 'Back to the booking' : 'Clients'} openBooking={openBooking} newBooking={(clientId, day) => newBooking(day || today(), clientId)} openCombine={openCombine} onDeleted={deletedId => { forgetDraftFor(ownerId, deletedId); refreshAlerts() }} />}
      {combining && <CombineClients key={`${pairA}:${pairB}`} a={pairA} b={pairB} back={() => navigate('/admin/clients')} openClient={id => navigate(`/admin/clients/${id}`)} resolved={refreshAlerts} />}
      {surface === '/admin/alerts' && <Alerts openBooking={openBooking} openPage={path => navigate(path)} changed={settled} unread={unreadAlerts} />}
      {surface === '/admin/more' && <section className="admin-review"><h1>More</h1>
        {MORE_GROUPS.map(([title, links]) => <section key={title} aria-label={title}><h2 className="admin-group-title">{title}</h2>
          <ul role="list" className="admin-menu">{links.map(([path, text]) => <li key={path}><AdminLink href={path} navigate={navigate}>{text}</AdminLink></li>)}</ul></section>)}
        <button className="btn--quiet" onClick={signOut}>Sign out</button></section>}
      {surface === '/admin/schedule' && <ScheduleSettings />}
      {surface === '/admin/settings/services' && <ServicesSettings />}
      {surface === '/admin/settings/extras' && <ExtrasSettings />}
      {surface === '/admin/settings/areas' && <AreasSettings />}
      {surface === '/admin/settings/bank' && <BankSettings />}
      {surface === '/admin/settings/receipts' && <ReceiptSettings />}
      {surface === '/admin/settings/rules' && <RulesSettings />}
      {surface === '/admin/settings/welcome' && <WelcomeSettings />}
      {surface === '/admin/settings/whatsapp' && <WhatsAppSettings />}
      {surface === '/admin/settings/book-with-ai' && <BookWithAiSettings />}
      {surface === '/admin/settings/link' && <ShareLink />}
      {surface === '/admin/income' && <Income openBooking={openBooking} openDay={day => navigate(`/admin?date=${day}`)} openHours={openDayHours} />}
      {surface === '/admin/gifts' && <GiftVouchers openBooking={openBooking} changed={settled} />}
      {surface === '/admin/settings/share-message' && <ShareMessageSettings />}
      {surface === '/admin/settings/google-reviews' && <ReviewSettings />}
      {surface === '/admin/help' && <HelpPage />}
      {surface === '/admin/settings/google-calendar' && <GoogleCalendarSettings />}
      {surface === '/admin/settings/family-alerts' && <FamilyAlertsSettings />}
      {surface === '/admin/visitors' && <Visitors openClient={id => navigate(`/admin/clients/${id}`)} openRules={() => navigate('/admin/settings/rules')} />}
      {surface === '/admin/waitlist' && <Waitlist bookFor={request => newBooking(request.requested_date, request.client_id)} />}
      {!creating && !match && !['/admin', '/admin/agenda', '/admin/week', '/admin/month', '/admin/day-settings', '/admin/day-hours', '/admin/review', '/admin/alerts', '/admin/more', '/admin/clients', ...SETTINGS_PAGES].includes(surface) && !profile && !combining && <section className="admin-review"><h1>Admin page not found</h1><a href="/admin">Back to Calendar</a></section>}
      </Suspense>
      </main>
      {match && <BookingDestination key={match[1]} id={match[1]} close={close} returnFocus={opener} changed={() => setRevision(value => value + 1)} openPage={path => { headingFocusWanted.current = true; navigate(path) }} />}
    </Suspense>
    {calendarSurface && !match && <button className={`btn btn--primary btn--lg admin-fab ${fabCompact ? 'is-compact' : ''}`} onClick={() => newBooking((['/admin', '/admin/week', '/admin/month'].includes(surface) && viewedDay.current) || date || today())}><span className="fab-plus">+</span><span className="fab-label"> New booking</span></button>}
    <ToastHost />
  </>
}
