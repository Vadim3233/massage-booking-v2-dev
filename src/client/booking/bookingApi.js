import { withGuestNames } from '../../booking/guestNames.js'

// Explicit client contracts: no client IDs, prices, payment state or order writes.
export async function unwrap(request) {
  const { data, error } = await request
  if (error) throw error
  return data
}

async function one(request) {
  const rows = await unwrap(request)
  if (!Array.isArray(rows) || rows.length !== 1) throw new Error('The server did not return a result. Please retry.')
  return rows[0]
}

export function quoteParams(draft) {
  return {
    p_service_area_id: draft.areaId,
    p_sessions: withGuestNames(draft.sessions).map(({ duration_minutes, recipient_name, preference_ids }) => ({
      service_id: draft.serviceId, duration_minutes, recipient_name, preference_ids,
    })),
    p_enhancement_ids: [...draft.enhancementIds],
  }
}

// The day and time of the visit, once a time is chosen, so the price knows whether the congestion charge applies (20270105100000: only in
// the charging hours, with Vadim's travel time either side). Kept apart from quoteParams, which also go to finalize_client_booking.
export function visitTime(draft) {
  return draft?.date && Number.isInteger(draft?.start) ? { p_date: draft.date, p_start_minutes: draft.start } : {}
}

// What the price depends on: the choices and the time.
export const quoteKey = (draft) => JSON.stringify([quoteParams(draft), visitTime(draft)])

// A database without 20270105100000 does not know the day and time yet: ask again without them (the price is then as it always was).
export async function withTimeFallback(ask, params, time) {
  if (!time.p_date) return one(ask(params))
  try { return await one(ask({ ...params, ...time })) }
  catch (error) {
    if (error?.code === 'PGRST202') return one(ask(params))
    throw error
  }
}

// The area has a congestion charge, the time is chosen, and the price has none: the visit is outside the charging hours. Vadim's wish
// (19 Dec 2026): this is only said in the summary, never next to the times, so it is a nice surprise rather than something to pick by.
// A special offer's price is all-in anyway, so it is not said there.
export function congestionFree(draft, catalogue, quote) {
  const area = catalogue?.areas?.find((item) => item.id === draft.areaId)
  return Boolean(quote && !draft.offer && visitTime(draft).p_date && Number(area?.congestion_fee_gbp) > 0 && Number(quote.congestion_fee_gbp) === 0)
}

export function finalizeParams(draft, clientKey, idempotencyKey) {
  return {
    ...quoteParams(draft),
    p_hold_id: draft.hold.hold_id,
    p_hold_token: draft.hold.hold_token,
    p_hold_client_key: clientKey,
    p_saved_address_id: draft.details.savedAddressId || null,
    // The address goes as one text. (The four old boxes are still accepted by the database for a short while, and are sent empty.)
    p_address: draft.details.address.trim() || null,
    p_address_line_1: null,
    p_address_line_2: null,
    p_city: null,
    p_postcode: null,
    p_entry_instructions: draft.details.entry_instructions.trim() || null,
    p_client_note: draft.note.trim() || null,
    // Payment always starts as a provisional bank-transfer reservation.
    // Cash is selected afterwards through confirm_my_cash_booking.
    p_payment_method: 'bank_transfer',
    p_idempotency_key: idempotencyKey,
    // A booking from a special-price offer's link carries its code (the database then holds the offer's price). Others send nothing new.
    ...(draft.offer ? { p_offer_code: draft.offer.code } : {}),
    // A booking with a gift voucher carries its code: the database works out what the voucher pays (ADR-101).
    ...(draft.gift ? { p_gift_code: draft.gift.code } : {}),
  }
}

export function createBookingApi(client) {
  return {
    async catalogue() {
      const definitions = [
        ['areas', 'service_areas', 'id,name,travel_surcharge_gbp,congestion_fee_gbp,postcodes,minimum_booking_minutes', 'display_order'],
        ['services', 'services', 'id,name,short_description,long_description', 'display_order'],
        ['prices', 'service_duration_prices', 'service_id,duration_minutes,price_gbp', 'duration_minutes'],
        ['enhancements', 'enhancements', 'id,name,description,price_gbp', 'display_order'],
        ['preferences', 'session_preferences', 'id,label,category', 'display_order'],
      ]
      const entries = await Promise.all(definitions.map(async ([key, table, columns, sort]) =>
        [key, await unwrap(client.from(table).select(columns).eq('active', true).order(sort))]))
      entries.push(['conflicts', await unwrap(client.from('session_preference_conflicts').select('preference_id,conflicting_preference_id'))])
      return Object.fromEntries(entries)
    },
    availability: (date, duration, hold = null, key = null) => unwrap(client.rpc('get_booking_availability', {
      p_date: date, p_treatment_duration_minutes: duration,
      // The browser key goes even without a hold, so a hold this browser made (in another tab, or before signing up) never blocks it.
      ...(hold ? { p_hold_id: hold.hold_id, p_hold_token: hold.hold_token } : {}),
      ...(key ? { p_client_key: key } : {}),
    })),
    hold: (date, start, duration, key) => one(client.rpc('create_booking_hold', {
      p_date: date, p_start_minutes: start, p_treatment_duration_minutes: duration, p_client_key: key,
    })),
    release: (hold, key) => one(client.rpc('release_booking_hold', {
      p_hold_id: hold.hold_id, p_hold_token: hold.hold_token, p_client_key: key,
    })),
    // Letting a hold go as the page closes: a plain request marked keepalive, so the browser still sends it while the page goes away.
    // It answers nothing (the page is gone); a hold whose message is lost ends after its 20 minutes as before.
    releaseOnLeave: (hold, key) => {
      const url = client?.rest?.url
      const apikey = client?.supabaseKey
      if (!url || !apikey || !hold?.hold_id || typeof fetch !== 'function') return false
      try {
        fetch(`${url}/rpc/release_booking_hold`, {
          method: 'POST', keepalive: true,
          headers: { apikey, Authorization: `Bearer ${apikey}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ p_hold_id: hold.hold_id, p_hold_token: hold.hold_token, p_client_key: key }),
        }).catch(() => {})
        return true
      } catch { return false }
    },
    extend: (hold, key) => one(client.rpc('extend_booking_hold', {
      p_hold_id: hold.hold_id, p_hold_token: hold.hold_token, p_client_key: key,
    })),
    // A special offer's quote uses the offer's own day and time; the others are given the time chosen.
    quote: (draft) => draft.offer
      ? one(client.rpc('quote_offer_booking', { p_offer_code: draft.offer.code, ...quoteParams(draft) }))
      : draft.gift ? withTimeFallback((params) => client.rpc('quote_gift_booking', params), { p_gift_code: draft.gift.code, ...quoteParams(draft) }, visitTime(draft))
        : withTimeFallback((params) => client.rpc('quote_client_booking', params), quoteParams(draft), visitTime(draft)),
    // A gift voucher's code: what it gives, or why it cannot be used.
    checkGift: (code) => unwrap(client.rpc('check_gift_code', { p_code: code })),
    // A special-price offer's link (/offer/<code>): what it offers and whether it can still be booked, and holding its time.
    offer: (code, key = null) => one(client.rpc('get_slot_offer', { p_code: code, p_client_key: key })),
    offerHold: (code, key) => one(client.rpc('create_offer_hold', { p_code: code, p_client_key: key })),
    activate: (details = {}) => one(client.rpc('activate_my_client_account', {
      p_first_name: details.first_name?.trim() || null,
      p_last_name: details.last_name?.trim() || null,
      p_phone: details.phone?.trim() || null,
    })),
    activateGuest: (details = {}) => one(client.rpc('activate_guest_client_account', {
      p_first_name: details.first_name?.trim() || null,
      p_last_name: details.last_name?.trim() || null,
      p_email: details.email?.trim() || null,
      p_phone: details.phone?.trim() || null,
    })),
    addresses: () => unwrap(client.from('client_addresses')
      .select('id,label,address,entry_instructions,is_default')
      .order('is_default', { ascending: false })),
    finalize: (params) => one(client.rpc('finalize_client_booking', params)),
    booking: (id) => unwrap(client.rpc('get_my_booking', { p_booking_id: id })),
    declareTransfer: (id) => unwrap(client.rpc('declare_my_bank_transfer', { p_booking_id: id })),
    confirmCash: (id) => unwrap(client.rpc('confirm_my_cash_booking', { p_booking_id: id })),
    // Cash is for returning clients (a paid visit whose time has passed) and clients Vadim marks Trusted; a new client pays by transfer.
    cashAllowed: () => unwrap(client.rpc('my_cash_allowed')),
    // A later session: nothing to pay yet, it is paid after the client's earlier session (book_my_session_pay_later).
    payAfter: (id) => unwrap(client.rpc('book_my_session_pay_later', { p_booking_id: id })),
    bankDetails: () => unwrap(client.rpc('get_bank_details')),
    // The times a client could ask about on a day, free or not (ADR-095). Free ones are shown as usual, the rest faded.
    wantedTimes: (date, duration) => unwrap(client.rpc('wanted_times', { p_date: date, p_duration_minutes: duration })).then(rows => (rows || []).map(row => row.start_minutes)),
    // "Yes, let me know" on a faded time. Signed in, nothing else is needed; otherwise a phone number or an email address.
    async askForTime({ date, start, duration, contact = null }) {
      const { data, error } = await client.rpc('ask_for_time', { p_date: date, p_start_minutes: start, p_duration_minutes: duration, p_contact: contact?.trim() || null })
      if (error) {
        const problem = new Error(error.code === '22023' ? error.message : 'Sorry, that did not work. Please try again, or contact Vadim.')
        problem.needsContact = error.code === '22023' && /phone number or email/.test(error.message)
        throw problem
      }
      return data
    },
    recordVisit: (visit, kind, detail) => unwrap(client.rpc('record_visit', { p_visit: visit, p_kind: kind, p_detail: detail })),
    async joinWaitlist(details) {
      const { data, error } = await client.rpc('join_waitlist', { p_date: details.date, p_from_minutes: details.from, p_to_minutes: details.to, p_duration_minutes: details.duration,
        p_name: details.name, p_phone: details.phone?.trim() || null, p_email: details.email?.trim() || null, p_note: details.note?.trim() || null })
      // The server's sentences are written for clients (code 22023); anything else stays out of sight.
      if (error) throw new Error(error.code === '22023' ? error.message : 'Sorry, that did not work. Please try again, or contact Vadim.')
      return data
    },
  }
}
