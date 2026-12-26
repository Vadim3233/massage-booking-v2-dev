// The one-tap health check on a booking (20270106100000_health_check.sql), Vadim's side. bookings.health_check says only which kind of answer
// there is: 'none' (nothing applies), 'note' (something was mentioned, booked as usual) or 'ask' (he looks at it before the client pays).
// Empty: never asked (a booking he or an AI app made, or one from before the check). What was tapped is read on the booking itself and
// nowhere else, so a health detail never shows in a list, a notification or a message.

const OPEN = ['awaiting_transfer', 'awaiting_payment_verification', 'awaiting_cash_approval', 'confirmed']
const londonClock = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })

// Waiting for Vadim to say it is fine: a live booking whose session is not over.
export function healthWaiting(booking, now = Date.now()) {
  if (booking?.health_check !== 'ask' || !OPEN.includes(booking.booking_status)) return false
  if (!booking.date) return true
  const parts = Object.fromEntries(londonClock.formatToParts(now).map(part => [part.type, part.value]))
  const day = `${parts.year}-${parts.month}-${parts.day}`
  const ends = Number(booking.start_minutes) + Number(booking.treatment_duration_minutes || 0)
  return booking.date > day || (booking.date === day && ends > Number(parts.hour) * 60 + Number(parts.minute))
}

const stamp = value => new Date(value).toLocaleString('en-GB', { timeZone: 'Europe/London', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
const WHO = { client: 'by the client', guest: 'by the client (booked as a guest)', link: 'by the client from their email link', admin: 'by you' }

const peopleLines = people => (people || []).filter(person => person.labels?.length).map((person, index) => ({
  key: person.position ?? index, name: people.length > 1 ? person.name || `Person ${person.position ?? index + 1}` : '', labels: person.labels, agreed: person.agreed || [],
}))

const clearedLine = cleared => (cleared ? `You said it is fine · ${stamp(cleared.created_at)}${cleared.note && !['Fine to go ahead', 'Booking confirmed'].includes(cleared.note) ? ` · ${cleared.note}` : ''}` : '')

// What the panel says, from admin_booking_health.
export function healthSummary(health) {
  if (!health) return null
  const records = health.records || []
  const answers = records.filter(record => record.kind !== 'cleared')
  const latest = answers.at(-1)
  const cleared = records.filter(record => record.kind === 'cleared' && (!latest || record.created_at >= latest.created_at)).at(-1)
  // Deleted at the client's request (ADR-128): the date, an adult's agreement for someone under 18, and his own yes if he gave one since.
  if (!latest && health.deleted) {
    return {
      tone: health.state === 'ask' ? 'note' : 'plain', title: "Health answers deleted at the client's request", people: [], last: '',
      when: `${stamp(health.deleted.at)} ${WHO[health.deleted.by] || ''}`.trim(),
      agreements: (health.deleted.agreements || []).map(one => `An adult ticked on ${stamp(one.at)}: “${one.words}”`), cleared: clearedLine(cleared),
    }
  }
  if (!latest) {
    const last = health.last
    return {
      tone: 'plain', title: 'Health check: not asked for this booking', when: '',
      people: last ? peopleLines(last.people) : [], cleared: '',
      last: last ? `${last.outcome === 'none' ? 'Last time nothing applied' : 'Mentioned last time'} · ${stamp(last.created_at)}` : '',
    }
  }
  const same = latest.kind === 'no_change' ? 'Said nothing changed' : 'Tapped'
  return {
    tone: health.state === 'none' ? 'ok' : 'note',
    title: health.state === 'none' ? 'Health check: none apply' : health.state === 'ask' ? 'Mentioned when booking, to check' : 'Mentioned when booking',
    when: `${same} ${stamp(latest.created_at)} ${WHO[latest.answered_by] || ''}`.trim(),
    people: peopleLines(latest.people), last: '',
    // An answer given before the latest one (a person was added since, say) still shows, so nothing mentioned is lost from sight.
    earlier: answers.slice(0, -1).reverse().map(record => ({ when: stamp(record.created_at), people: peopleLines(record.people) })).filter(record => record.people.length),
    cleared: clearedLine(cleared),
  }
}
