import { it, expect } from 'vitest'
import { paymentStatus } from './paymentPresentation.js'
import { bankFromSettings, chooseBank, paymentConfig } from './paymentConfig.js'
it('uses explicit client-friendly payment wording', () => {
 expect(paymentStatus({booking_payments:{status:'awaiting_transfer'}})).toBe('Awaiting your bank transfer')
 expect(paymentStatus({booking_payments:{status:'awaiting_verification'}})).toBe("Transfer sent — I'll check it shortly")
 expect(paymentStatus({booking_payments:{status:'awaiting_approval'}})).toBe('Cash on arrival')
 expect(paymentStatus({booking_payments:{status:'awaiting_transfer'},pay_after_session:{date:'2026-11-12'}})).toBe('To pay after your 12 Nov session')
 expect(paymentStatus({booking_payments:{status:'paid'},pay_after_session:{date:'2026-11-12'}})).toBe('Payment received')
})

it('prefers bank details saved in the app and falls back to the build-time ones', () => {
  const fallback = paymentConfig({ VITE_BANK_ACCOUNT_NAME: 'Env Name', VITE_BANK_SORT_CODE: '000000', VITE_BANK_ACCOUNT_NUMBER: '00000000' })
  const saved = bankFromSettings({ account_name: 'Saved Name', sort_code: '12-34-56', account_number: '12345678', note: 'Use the reference' })
  expect(saved).toMatchObject({ configured: true, accountName: 'Saved Name', note: 'Use the reference' })
  expect(chooseBank(saved, fallback).accountName).toBe('Saved Name')
  expect(chooseBank(null, fallback).accountName).toBe('Env Name')
  expect(chooseBank(bankFromSettings({ account_name: 'Half', sort_code: '12-34', account_number: '1' }), fallback).accountName).toBe('Env Name')
  expect(bankFromSettings(null)).toBeNull()
  expect(bankFromSettings({ account_name: 'A', sort_code: '12-34-56', account_number: '12345678', wise_link: 'https://wise.com/pay/me/vadims119' }).wiseLink).toBe('https://wise.com/pay/me/vadims119')
  expect(bankFromSettings({ account_name: 'A', sort_code: '12-34-56', account_number: '12345678', wise_link: 'https://evil.example/pay' }).wiseLink).toBe('')
  expect(paymentConfig({}).wiseLink).toBe('')
})
it('asks for nothing while Vadim has a health note to look at',()=>{
 for (const status of ['awaiting_transfer','awaiting_verification']) expect(paymentStatus({health:{state:'ask'},booking_payments:{status}})).toBe('Nothing to pay until I reply')
 expect(paymentStatus({health:{state:'ask'},booking_payments:{status:'paid'}})).toBe('Payment received')
})
