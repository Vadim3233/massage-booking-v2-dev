import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { HEALTH_WAIT, agreements, deleteHealthQuestion, healthButton, healthLine, healthOutcome, healthPayload, healthProblem, healthStop, healthWait, newHealthAnswer, toggleAgreed, togglePerson, togglePick } from './healthCheck.js'

// The real wording, as the database will hold it, so a change of colour or words there is tried here too.
const sql = readFileSync('supabase/migrations/20270106100000_health_check.sql', 'utf8')
const wording = JSON.parse(sql.split('$json$')[1])
const form = { version: 1, wording, last: null }
const regular = { ...form, last: { at: '2026-10-01T10:00:00Z', ask: false } }
const choices = wording.items.flatMap(item => item.choices)
const codeWith = outcome => choices.find(choice => choice.outcome === outcome && !choice.agree).code
const pick = (code, people = 1) => togglePick(newHealthAnswer(), code, people)

describe('the wording', () => {
  it('gives every answer its own code and an outcome the page knows', () => {
    expect(new Set(choices.map(choice => choice.code)).size).toBe(choices.length)
    for (const choice of choices) expect(['note', 'ask', 'stop'], choice.code).toContain(choice.outcome)
  })
  it('has a "not yet" message for every red answer', () => {
    for (const choice of choices.filter(one => one.outcome === 'stop')) expect(wording.stop[choice.stop]?.body, choice.code).toBeTruthy()
  })
  it('has the colours Vadim chose on 22 December 2026', () => {
    const of = outcome => choices.filter(choice => choice.outcome === outcome).map(choice => choice.code).sort()
    expect(of('stop')).toEqual(['bp_high_unsure', 'clot_now', 'heart_recent', 'pregnant_early', 'skin_catching'])
    expect(of('ask')).toEqual(['age_16_17', 'bp_high', 'cancer', 'heart', 'implant_new', 'injury_recent', 'pregnant_later', 'under_16'])
    expect(of('note')).toEqual(['allergy', 'bp_low', 'breastfeeding', 'clot_past', 'diabetes', 'epilepsy', 'implant', 'injury_old', 'medication', 'other', 'skin_other', 'thinners'])
  })
  it('keeps to the words Vadim asked for', () => expect(JSON.stringify(wording)).not.toMatch(/unfortunately|hygiene|linen|DBS|—/i))
})

describe('a new client', () => {
  it('books with nothing tapped', () => {
    const answer = newHealthAnswer()
    expect(healthOutcome(form, answer)).toBe('none')
    expect(healthProblem(form, answer)).toBe('')
    expect(healthButton(form, answer)).toBe(wording.button_none)
    expect(healthPayload(form, answer, 2)).toEqual({ version: 1, kind: 'answer', consent: false, people: [{ position: 1, codes: [] }, { position: 2, codes: [] }] })
  })
  it('is asked to agree before a note is kept', () => {
    const answer = pick(codeWith('note'))
    expect(healthProblem(form, answer)).toMatch(/tick the box/)
    expect(healthProblem(form, { ...answer, consent: true })).toBe('')
    expect(healthButton(form, answer)).toBe(wording.button)
  })
  it('sends a request for an orange answer, and the most careful answer wins', () => {
    expect(healthButton(form, pick(codeWith('ask')))).toBe(wording.button_ask)
    const both = togglePick(pick(codeWith('note')), codeWith('stop'), 1)
    expect(healthOutcome(form, both)).toBe('stop')
    expect(healthStop(form, both).title).toBeTruthy()
  })
  it('can take an answer back', () => expect(togglePick(pick('epilepsy'), 'epilepsy', 1).picks).toEqual({}))
  it('says who, when there are several people', () => {
    const answer = { ...pick('epilepsy', 2), consent: true }
    expect(healthProblem(form, answer)).toMatch(/who it is about/)
    const said = togglePerson(answer, 'epilepsy', 2)
    expect(healthProblem(form, said)).toBe('')
    expect(healthPayload(form, said, 2).people).toEqual([{ position: 1, codes: [] }, { position: 2, codes: ['epilepsy'] }])
  })
})

describe('someone under 18', () => {
  for (const code of ['under_16', 'age_16_17']) it(`${code}: always looked at by Vadim, and never without the adult's tick`, () => {
    const answer = { ...pick(code), consent: true }
    expect(healthOutcome(form, answer)).toBe('ask')
    expect(agreements(form, answer)).toHaveLength(1)
    expect(healthProblem(form, answer)).toMatch(/adult/)
    const agreed = toggleAgreed(answer, code)
    expect(healthProblem(form, agreed)).toBe('')
    expect(healthPayload(form, agreed, 1)).toMatchObject({ agreed: [code], consent: true })
  })
  it('forgets the tick when the answer is taken away', () => expect(togglePick(toggleAgreed(pick('under_16'), 'under_16'), 'under_16', 1).agreed).toEqual([]))
})

describe('a regular', () => {
  it('only says whether anything changed', () => {
    const answer = newHealthAnswer()
    expect(healthPayload(regular, answer, 1)).toEqual({ version: 1, kind: 'no_change' })
    expect(healthProblem(regular, { ...answer, changed: true })).toMatch(/what has changed/)
    expect(healthOutcome({ ...regular, last: { ask: true } }, answer)).toBe('ask')
  })
})

it('tells a guest only that it is saved', () => {
  expect(healthLine({ state: 'note', answers: null })).toBe('Health check: saved. Something changed? Just tell me before your visit.')
  expect(healthLine({ state: 'note', answers: [{ name: 'Ana', labels: ['Something else: Epilepsy'] }] })).toContain('you told me Something else: Epilepsy.')
  expect(healthLine({ state: 'none', answers: [{ labels: [] }] })).toContain('none of these apply')
  expect(healthLine({ state: null })).toBe('')
})

describe('deleting the answers', () => {
  const deleted = { state: null, deleted_at: '2026-12-26T23:30:00Z', answers: null }
  it('says when, even while a request still waits', () => {
    expect(healthLine(deleted)).toBe('Health check: your answers were deleted on 26 December 2026.')
    expect(healthLine({ ...deleted, state: 'ask' })).toContain('were deleted')
  })
  it('does not speak of a note that is gone', () => {
    expect(healthWait({ ...deleted, state: 'ask' })).not.toMatch(/note/)
    expect(healthWait({ state: 'ask' })).toBe(HEALTH_WAIT)
  })
  it('asks about every booking for a client, and one from the email link', () => {
    expect(deleteHealthQuestion('all').join(' ')).toMatch(/on all your bookings.*can't be undone.*bookings stay as they are/)
    expect(deleteHealthQuestion('booking').join(' ')).toMatch(/on this booking\?.*booking stays as it is/)
  })
})
