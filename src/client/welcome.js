import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase.js'

// Shown until the Admin writes her own welcome (More, Welcome message). Vadim's words, split into three short points because one long paragraph was
// too much to read (his choice, 27 Dec 2026).
export const WELCOME_POINTS = [
  { icon: 'home', title: 'I come to you', text: 'No stress, no preparation.' },
  { icon: 'car', title: 'No drive home', text: 'The last thing you want after a massage is to drive.' },
  { icon: 'heart', title: 'Strong or gentle', text: 'Years of practice melting away tension and pain, with your safety and comfort first.' },
]

export const paragraphs = text => String(text || '').split(/\n{2,}/).map(part => part.trim()).filter(Boolean)

export function welcomeFromRow(row) {
  const text = value => (typeof value === 'string' ? value.trim() : '')
  return { welcome: text(row?.welcome), about: text(row?.about) }
}

const hoursWord = hours => `${hours} ${hours === 1 ? 'hour' : 'hours'}`

// What a visitor needs to know before they start, in words that match the Admin's own cancellation window.
export function changesNote(rules) {
  if (!rules.freeHours) return 'You can change or cancel your appointment any time before it begins.'
  return `Free to change or cancel more than ${hoursWord(rules.freeHours)} before your appointment.`
}

export function useWelcome(client = supabase) {
  const [welcome, setWelcome] = useState({ welcome: '', about: '' })
  useEffect(() => {
    let live = true
    client.rpc('get_public_welcome').then(({ data, error }) => { if (live && !error && data) setWelcome(welcomeFromRow(data)) }, () => {})
    return () => { live = false }
  }, [client])
  return welcome
}
