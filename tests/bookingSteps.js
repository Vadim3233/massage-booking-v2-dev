import { expect } from '@playwright/test'

// Step 3 of the booking is People & length: first "How many people?" (nothing is chosen for the client), then the lengths for that many.
// This answers both: "Just me" (or "2 people"…) when the question is showing, then the length, which goes straight on to the time.
export async function chooseLength(page, minutes = 60, people = 1) {
  const who = page.getByRole('button', { name: people === 1 ? /^Just me/ : new RegExp(`^${people} people`) })
  const length = page.getByRole('button', { name: new RegExp(`^${minutes} minutes`) })
  await expect(who.or(length).first()).toBeVisible()
  if (await who.isVisible()) await who.click()
  await length.click()
}

// The last page asks the health question, then how to pay, before the appointment is reserved; nothing is chosen in advance. Nothing applies here, so
// it is "None of these" (or No, for a client who answered before), then the bank transfer where there is a choice, then the button.
export async function reserve(page) {
  await page.getByRole('button', { name: /^(None of these|No)$/ }).click()
  const button = page.locator('.action-bar button')
  await expect(button).toHaveText(/^(Choose how to pay|Reserve my appointment)$/)
  const bank = page.getByRole('group', { name: 'How would you like to pay?' }).getByRole('button', { name: 'Bank transfer' })
  if (await bank.isVisible()) await bank.click()
  await page.getByRole('button', { name: 'Reserve my appointment', exact: true }).click()
}
