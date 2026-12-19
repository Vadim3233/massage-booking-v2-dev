import { describe, expect, it } from 'vitest'
import { emptyDetails, newDraft } from './bookingDraft.js'
import { congestionFree, createBookingApi, finalizeParams, quoteKey, visitTime } from './bookingApi.js'

const draft = details => ({
  ...newDraft(), areaId: 'a1', serviceId: 's1', sessions: [{ duration_minutes: 60, recipient_name: '', preference_ids: [] }],
  hold: { hold_id: 'h1', hold_token: 't1' }, details: { ...emptyDetails, ...details },
})

describe('the request that makes a booking', () => {
  it('sends the address as one text, without the padding around it, and the four old boxes empty', () => {
    const params = finalizeParams(draft({ address: '  10 Test Street\nLondon SW1A 1AA \n', entry_instructions: ' Ring twice ' }), 'client-key', 'request-1')
    expect(params).toMatchObject({ p_address: '10 Test Street\nLondon SW1A 1AA', p_address_line_1: null, p_address_line_2: null, p_city: null, p_postcode: null, p_entry_instructions: 'Ring twice' })
  })
  it('sends no address text when a saved address is chosen, or when there is nothing but spaces', () => {
    expect(finalizeParams(draft({ savedAddressId: 'addr1', address: '' }), 'k', 'r')).toMatchObject({ p_saved_address_id: 'addr1', p_address: null })
    expect(finalizeParams(draft({ address: '   ' }), 'k', 'r')).toMatchObject({ p_saved_address_id: null, p_address: null })
  })
})

// The congestion charge only in the charging hours (20270105100000).
describe('the price knows the time', () => {
  const timed = { ...draft({}), date: '2026-12-20', start: 1170 }
  it('sends the day and time once a time is chosen, and never to the booking itself', () => {
    expect(visitTime(draft({}))).toEqual({})
    expect(visitTime(timed)).toEqual({ p_date: '2026-12-20', p_start_minutes: 1170 })
    expect(finalizeParams(timed, 'k', 'r')).not.toHaveProperty('p_date')
    expect(quoteKey(timed)).not.toBe(quoteKey({ ...timed, start: 840 }))
  })
  it('asks the quote with the time, and again without it on a database that does not know it yet', async () => {
    const calls = []
    const client = { rpc: async (name, params) => {
      calls.push(params)
      if ('p_date' in params) return { data: null, error: { code: 'PGRST202', message: 'not found' } }
      return { data: [{ total_gbp: 188, congestion_fee_gbp: 18 }], error: null }
    } }
    const quote = await createBookingApi(client).quote(timed)
    expect(quote.total_gbp).toBe(188)
    expect(calls.map(params => 'p_date' in params)).toEqual([true, false])
  })
  it('a special offer is priced at its own time, so no time is sent', async () => {
    const calls = []
    const client = { rpc: async (name, params) => { calls.push([name, params]); return { data: [{ total_gbp: 55 }], error: null } } }
    await createBookingApi(client).quote({ ...timed, offer: { code: 'ABC' } })
    expect(calls[0][0]).toBe('quote_offer_booking')
    expect(calls[0][1]).not.toHaveProperty('p_date')
  })
  it('says "no congestion charge" only for an area that has one, a chosen time, and a price without it', () => {
    const catalogue = { areas: [{ id: 'a1', congestion_fee_gbp: '18.00' }, { id: 'a2', congestion_fee_gbp: '0.00' }] }
    expect(congestionFree(timed, catalogue, { congestion_fee_gbp: '0.00' })).toBe(true)
    expect(congestionFree(timed, catalogue, { congestion_fee_gbp: '18.00' })).toBe(false)
    expect(congestionFree({ ...timed, areaId: 'a2' }, catalogue, { congestion_fee_gbp: '0.00' })).toBe(false)
    expect(congestionFree({ ...timed, start: null }, catalogue, { congestion_fee_gbp: '0.00' })).toBe(false)
    expect(congestionFree({ ...timed, offer: { code: 'X' } }, catalogue, { congestion_fee_gbp: '0.00' })).toBe(false)
    expect(congestionFree(timed, catalogue, null)).toBe(false)
  })
})
