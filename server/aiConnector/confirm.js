import { createHash, createHmac, timingSafeEqual } from 'node:crypto'

// Asking the client before anything that changes a booking, in a way that works for every assistant and keeps the connector stateless.
//
// - An app that can show a confirmation card (MCP 2026-07-28 with elicitation): the tool answers "input required" with a Yes / No card, and the
//   app sends the same call again with the client's answer and the signed state it was given (multi round-trip requests).
// - Any other assistant: the first call returns a preview and a one-time confirmation code. The assistant must show the preview and get a yes,
//   then call again with the code.
//
// Both the state and the code are signed (HMAC) and say who, which tool, exactly which details (and fee or total) and until when. Using one again
// is harmless: the request id the database is given comes from the code, so the same change is never made twice.

export const CONFIRM_MINUTES = 15
export const CONFIRM_KEY = 'confirm'

export function confirmSecret(env = {}) {
  if (env.MCP_CONFIRM_SECRET) return env.MCP_CONFIRM_SECRET
  // Derived, never the key itself: the service key is on the server already and never leaves it.
  if (env.SUPABASE_SERVICE_ROLE_KEY) return createHmac('sha256', env.SUPABASE_SERVICE_ROLE_KEY).update('vad-mcp-confirm-v1').digest('hex')
  return ''
}

const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url')
const decode = text => { try { return JSON.parse(Buffer.from(text, 'base64url').toString('utf8')) } catch { return null } }

// What a confirmation is bound to: the tool and its details (without the code itself), so a code for one change cannot confirm another.
export function digestOf(tool, details) {
  const sorted = Object.fromEntries(Object.entries(details || {}).filter(([key, value]) => key !== 'confirmation_code' && value !== undefined).sort(([a], [b]) => a.localeCompare(b)))
  return createHash('sha256').update(JSON.stringify([tool, sorted])).digest('base64url').slice(0, 32)
}

export function createConfirmer({ secret, userId, now = () => new Date() }) {
  const mac = body => createHmac('sha256', secret).update(body).digest('base64url')
  return {
    available: Boolean(secret),
    // kind: 'card' (a card's requestState) or 'code' (a confirmation code), so one can never stand in for the other.
    sign(tool, details, amount, kind = 'code') {
      const body = encode({ k: kind, u: userId, t: tool, d: digestOf(tool, details), a: amount ?? null, x: now().getTime() + CONFIRM_MINUTES * 60_000 })
      return `${body}.${mac(body)}`
    },
    // 'ok', 'expired', 'changed' (the amount moved since the preview) or 'invalid'.
    check(code, tool, details, amount, kind = 'code') {
      const claim = this.claim(code, tool, details, kind)
      if (!claim) return 'invalid'
      if (claim.x < now().getTime()) return 'expired'
      if ((claim.a ?? null) !== (amount ?? null)) return 'changed'
      return 'ok'
    },
    // The signed claim when the code is genuine and for exactly this change (expired or not), otherwise null.
    claim(code, tool, details, kind = 'code') {
      if (!secret || typeof code !== 'string') return null
      const parts = code.split('.')
      if (parts.length !== 2) return null
      const [body, signature] = parts
      const expected = Buffer.from(mac(body))
      const given = Buffer.from(signature)
      if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null
      const claim = decode(body)
      if (!claim || claim.k !== kind || claim.u !== userId || claim.t !== tool || claim.d !== digestOf(tool, details)) return null
      return claim
    },
    // A request id for the database, the same every time this code is used.
    requestId(code) {
      const hex = createHash('sha256').update(String(code)).digest('hex')
      return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`
    },
  }
}

// Whether the client's app said it can show a confirmation card (form elicitation). An empty elicitation object means form.
export function canShowCard(clientCapabilities) {
  const elicitation = clientCapabilities?.elicitation
  if (!elicitation || typeof elicitation !== 'object') return false
  return Object.keys(elicitation).length === 0 || Boolean(elicitation.form)
}

// The card itself: a message and one Yes switch.
export function cardRequest(message, yesLabel) {
  return {
    [CONFIRM_KEY]: {
      method: 'elicitation/create',
      params: {
        mode: 'form', message,
        requestedSchema: { type: 'object', properties: { confirm: { type: 'boolean', title: yesLabel, default: false } }, required: ['confirm'] },
      },
    },
  }
}

// What the client answered on the card: 'yes', 'no', or null when there is no answer yet.
export function cardAnswer(inputResponses) {
  const response = inputResponses?.[CONFIRM_KEY]
  if (!response) return null
  return response.action === 'accept' && response.content?.confirm === true ? 'yes' : 'no'
}

// A tool's answer that is a question for the person (a confirmation card), not a result: see answer() in mcp.js.
export const INPUT_REQUIRED = Symbol('input required')

// The yes before a change. Returns { go: true, code } when the person said yes, or { stop } with what to answer instead: a card for their app,
// a preview with a confirmation code for the assistant, or "nothing changed" when they said no. `who` is how the assistant is told about them.
export function createAsking({ confirmer, unavailable, problem: Problem = Error, who = 'the client', changed = 'The fee or price has changed' }) {
  const They = who[0].toUpperCase() + who.slice(1)
  return function confirmation(tool, details, amount, ctx, { message, yes, preview }) {
    if (!confirmer.available) throw new Problem(unavailable)
    const fresh = note => ({ stop: {
      needs_confirmation: true, done: false, ...(note ? { note } : {}), preview,
      confirmation_code: confirmer.sign(tool, details, amount), expires_in_minutes: CONFIRM_MINUTES,
      next: `Nothing has changed yet. Show ${who} this preview in your own words and ask for a clear yes. Only then call ${tool} again with the same details and this confirmation_code.`,
    } })
    if (ctx.card) {
      const answer = cardAnswer(ctx.inputResponses)
      const saidNo = { stop: { done: false, note: `${They} said no on the card. Nothing was changed.` } }
      // A no always stands. A yes counts only with the card's own state, for these exact details and amount; otherwise the card is shown again.
      if (answer === 'no') return saidNo
      if (answer === 'yes' && confirmer.check(ctx.requestState, tool, details, amount, 'card') === 'ok') return { go: true, code: ctx.requestState }
      return { stop: { [INPUT_REQUIRED]: { inputRequests: cardRequest(message, yes), requestState: confirmer.sign(tool, details, amount, 'card') } } }
    }
    const code = details.confirmation_code
    if (!code) return fresh()
    const state = confirmer.check(code, tool, details, amount)
    if (state === 'ok') return { go: true, code }
    if (state === 'expired') return fresh(`That confirmation code has expired. Here is a fresh preview: show it to ${who} again.`)
    if (state === 'changed') return fresh(`${changed} since the last preview. Show ${who} this new preview and ask again.`)
    throw new Problem(`That confirmation code is not for this change. Call ${tool} again without a confirmation_code for a fresh preview.`)
  }
}
