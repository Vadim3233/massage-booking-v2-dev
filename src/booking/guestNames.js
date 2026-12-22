// A booking for several people never asks for names. The first person is the one who is booking, by their own name, and the rest are
// Guest 2, Guest 3 and so on, unless someone has typed a name. A booking for one person is for the person who is booking.
export const guestLabel = index => `Guest ${index + 1}`

export const bookerName = details => [details?.first_name, details?.last_name].map(part => String(part || '').trim()).filter(Boolean).join(' ')

export function sessionNames(sessions, booking = '') {
  const booker = String(booking || '').trim()
  // "Guest 1" kept from an earlier booking is not a name anybody typed.
  const typed = sessions.map((session, index) => { const name = String(session.recipient_name || '').trim(); return name === guestLabel(index) ? '' : name })
  // Someone who typed their own name (or only their first name) for another place is not the first person as well.
  const elsewhere = typed.some((name, index) => index > 0 && name && [booker, booker.split(/\s+/)[0]].some(own => own.toLowerCase() === name.toLowerCase()))
  return typed.map((name, index) => name || (index === 0 && booker && !elsewhere ? booker : sessions.length > 1 ? guestLabel(index) : ''))
}

export function withGuestNames(sessions, booking = '') {
  const names = sessionNames(sessions, booking)
  return sessions.map((session, index) => ({ ...session, recipient_name: names[index] }))
}
