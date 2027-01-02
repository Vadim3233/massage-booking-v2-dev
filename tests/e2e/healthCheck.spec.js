import { test, expect } from '@playwright/test'
import { chooseLength, reserve } from '../bookingSteps.js'
import { localFixture } from '../localSupabase.js'
import { unwrap } from '../../src/client/booking/bookingApi.js'

let fixture
test.beforeEach(async () => { fixture = await localFixture(26) })
test.afterEach(async ({ page }) => {
  if (fixture && page.url().startsWith('http://127.0.0.1:5174')) fixture.trackKey(await page.evaluate(() => localStorage.getItem('vad-v2-hold-client-v1')))
  await fixture?.cleanup()
})
const shot = (page, name) => page.screenshot({ path: `test-results/health-${name}.png`, fullPage: true })
const booked = () => unwrap(fixture.admin.from('bookings').select('id,health_check,booking_status').eq('client_id', fixture.profile.client_id))
const tap = (page, name) => page.getByRole('button', { name, exact: true }).click()

async function toQuestion(page, people = 1, time = '10:00', signIn = true) {
  await page.setViewportSize({ width: 360, height: 780 })
  await page.goto('/')
  await page.getByRole('button', { name: /Integration area/ }).click()
  await page.getByRole('button', { name: /Integration massage/ }).click()
  await chooseLength(page, 60, people)
  await page.getByLabel('Appointment date').fill(fixture.date)
  await tap(page, time)
  await tap(page, 'Review booking')
  await tap(page, 'Continue to your details')
  if (signIn) {
    await tap(page, 'Sign in with email')
    await page.getByLabel('Email address', { exact: true }).fill(fixture.email)
    await page.getByLabel('Password', { exact: true }).fill(fixture.password)
    await tap(page, 'Sign in')
  }
  const address = page.getByRole('textbox', { name: 'Address', exact: true })
  if (signIn) await address.fill('10 Browser Street, London, SW1A 1AA')
  await tap(page, 'Continue to payment')
  await expect(page.getByRole('heading', { name: /Anything (I should know|changed)/ })).toBeVisible()
}

test('nothing is chosen in advance; none of these, then reserve; and next time only "Anything changed?"', async ({ page }) => {
  const errors = []; page.on('pageerror', error => errors.push(error.message))
  await toQuestion(page)
  await shot(page, 'question')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  // The grey button is a way to the question, not a way past it.
  await expect(page.locator('.health-tile[data-picked], .health-tile[aria-pressed=true]')).toHaveCount(0)
  await tap(page, 'Answer the question above')
  await expect(page.getByRole('heading', { name: 'Anything I should know?' })).toBeFocused()
  expect(await booked()).toEqual([])
  await reserve(page)
  await expect(page.getByRole('button', { name: 'Copy payment reference' })).toBeVisible()
  expect(await booked()).toMatchObject([{ health_check: 'none' }])
  expect(errors).toEqual([])
})

test('an orange answer is a request: no bank details until Vadim says yes', async ({ page }) => {
  await toQuestion(page, 2)
  await tap(page, 'Pregnant')
  await tap(page, '15 weeks or more')
  await shot(page, 'orange')
  await tap(page, 'Say who it is about')
  await expect(page.getByRole('alert')).toContainText('who it is about')
  // The first person is the client, by name: they have said who they are already.
  const who = page.getByRole('group', { name: /Who is it about/ }).getByRole('button')
  await expect(who).toHaveText([/^(?!Guest)\S+/, 'Guest 2'])
  await who.nth(1).click()
  await tap(page, 'Tick the box above')
  await expect(page.getByRole('alert')).toContainText('tick the box')
  await page.getByLabel(/happy for Vadim to keep/).check()
  await tap(page, 'Send my request')
  await expect(page.getByRole('heading', { name: "I've received your request" })).toBeVisible()
  await expect(page.getByText("Please don't make a transfer yet.", { exact: false })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Copy payment reference' })).toHaveCount(0)
  await shot(page, 'request')
  const [row] = await booked()
  expect(row).toMatchObject({ health_check: 'ask', booking_status: 'awaiting_transfer' })
  const [record] = await unwrap(fixture.admin.from('booking_health_checks').select('people,consent,outcome').eq('booking_id', row.id))
  expect(record).toMatchObject({ consent: true, outcome: 'ask' })
  expect(record.people.map(person => person.codes)).toEqual([[], ['pregnant_later']])
})

test('a contagious rash: no booking, a later date is one tap away', async ({ page }) => {
  await toQuestion(page)
  await tap(page, 'Skin infection or rash')
  await page.getByRole('button', { name: /^Contagious, can spread/ }).click()
  await expect(page.getByRole('button', { name: /reserve|request/i })).toHaveCount(0)
  await shot(page, 'red')
  await tap(page, 'Choose a later date')
  await expect(page.getByRole('heading', { name: 'Choose date and time' })).toBeVisible()
  expect(await booked()).toEqual([])
})

test('under 16: never without the parent’s tick', async ({ page }) => {
  await toQuestion(page)
  await tap(page, 'Someone is under 18')
  await tap(page, 'Under 16')
  await page.getByLabel(/happy for Vadim to keep/).check()
  await tap(page, 'Tick the box above')
  await expect(page.getByRole('alert')).toContainText('adult who will be there')
  await page.getByLabel(/I'm their parent or guardian/).check()
  await shot(page, 'under-18')
  await tap(page, 'Send my request')
  await expect(page.getByRole('heading', { name: "I've received your request" })).toBeVisible()
})
