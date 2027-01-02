import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

// The colours live in one place, src/index.css. These tests keep two promises about them: text and interface colours stay readable (WCAG AA), and
// the style files use the tokens instead of colour values of their own.
const here = fileURLToPath(new URL('.', import.meta.url))
const withoutComments = css => css.replace(/\/\*[\s\S]*?\*\//g, '')
const index = withoutComments(readFileSync(join(here, 'index.css'), 'utf8'))
const read = start => Object.fromEntries([...index.slice(start, index.indexOf('}', start)).matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/g)].map(([, name, value]) => [name, value.trim()]))
// One set of colours for the booking pages and the Admin, and the ones that change by night (ADR-129, ADR-132).
const light = read(index.indexOf(':root {'))
const dark = { ...light, ...read(index.indexOf(':root.dark {')) }

const channels = hex => [1, 3, 5].map(at => parseInt(hex.slice(at, at + 2), 16))
const linear = value => { const c = value / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4 }
const luminance = hex => { const [r, g, b] = channels(hex); return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b) }
const contrast = (tokens, a, b) => { const x = luminance(tokens[a]); const y = luminance(tokens[b]); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05) }

const GROUNDS = ['--paper', '--surface', '--cream', '--primary-soft']
const TEXT = [
  // The three text colours on every ground the app puts text on.
  ...['--ink', '--ink-soft', '--muted'].flatMap(text => GROUNDS.map(ground => [text, ground])),
  ['--ink', '--cancel-surface'], ['--ink-soft', '--cancel-surface'], ['--muted', '--cancel-surface'],
  // White on the brand colour and on what it turns into when pressed, on the alert badge and on the destructive button.
  ['--on-primary', '--primary'], ['--on-primary', '--primary-strong'], ['--on-alert', '--alert-dot'], ['--on-primary', '--danger'],
  // The brand colour as text and as an icon: links, outline buttons, the selected tab.
  ...GROUNDS.map(ground => ['--primary', ground]), ['--primary-strong', '--primary-soft'],
  // Each status: its words on its own background, and on the page and white, where a bare label can sit.
  ['--ok-ink', '--ok-bg'], ['--needs-ink', '--needs-bg'], ['--done-ink', '--done-bg'], ['--cancel-ink', '--cancel-bg'], ['--noshow-ink', '--noshow-bg'],
  ['--danger', '--danger-soft'], ['--accent-ink', '--accent-soft'],
  ...['--ok-ink', '--needs-ink', '--wait-ink', '--cancel-ink', '--noshow-ink', '--danger', '--accent-ink'].flatMap(text => ['--paper', '--surface'].map(ground => [text, ground])),
  ['--cancel-ink', '--cancel-surface'], ['--cancel-ink', '--cream'], ['--ok-ink', '--cream'], ['--needs-ink', '--cream'], ['--done-ink', '--primary-soft'],
  // The tints the Day view and the cards sit on: a card that needs the Admin, a block of time, travel, free time, a pressed pale button, the alert badge.
  ['--ink', '--needs-tint'], ['--ink-soft', '--needs-tint'], ['--muted', '--needs-tint'], ['--needs-ink', '--needs-tint'],
  ['--block-ink', '--block-bg'], ['--ink-soft', '--buffer-bg'], ['--ok-ink', '--free-bg'], ['--primary', '--primary-line'], ['--on-action', '--needs-badge'],
  ['--on-primary', '--ink'], ['--ink-soft', '--hairline'], ['--on-primary', '--accent'],
  ['--sunrise-ink', '--sunrise-low'], ['--sunrise-ink-soft', '--sunrise-low'],
  // The main button (and pressed), and the grey one that waits for an answer. What is chosen, and the second colour for words. The congestion tag.
  ['--on-action', '--action'], ['--on-action', '--action-strong'], ['--hold-ink', '--hold-bg'],
  ['--ink', '--pick-bg'], ['--primary-strong', '--pick-bg'], ['--ink', '--primary-mid'], ['--ink-soft', '--pick-bg'], ['--mark', '--paper'], ['--mark', '--surface'], ['--tag-ink', '--tag-bg'],
  // Edit hours: the words on a working half hour, a booking and its travel.
  ['--grid-open-ink', '--grid-open-bg'], ['--grid-open-ink', '--grid-open-line'], ['--grid-booking-ink', '--grid-booking-bg'], ['--grid-travel-ink', '--grid-travel-bg'],
  // The Admin's booking boxes: the name, time and price on the sage and sand tints (and on their pressed colour), the softer words under them, and the pill
  // that names the state on its own, deeper, tint.
  // The gift's own page, in each envelope's paper colour: its words, its softer words, and the dark words on its gold buttons.
  ...['ivory', 'blush', 'sage'].flatMap(paper => [[`--gift-env-${paper}-ink`, `--gift-env-${paper}`], [`--gift-env-${paper}-soft`, `--gift-env-${paper}`]]),
  ['--gift-env-gold-ink', '--gift-env-gold'], ['--gift-env-gold-ink', '--gift-env-gold-hover'],
  ...['--sage', '--sand'].flatMap(family => [
    [`${family}-ink`, `${family}-bg`], [`${family}-ink`, `${family}-hover`], [`${family}-ink`, `${family}-chip`],
    [`${family}-ink-soft`, `${family}-bg`], [`${family}-ink-soft`, `${family}-hover`],
    [`${family}-ink`, '--paper'], [`${family}-ink`, '--surface'],
  ]),
]
const INTERFACE = [
  // The edge of a field, and of anything tapped that has no other outline, must be seen (3:1); so must the coloured edge of a card.
  ...['--paper', '--surface', '--cream'].map(ground => ['--control-border', ground]),
  ...['--ok-rail', '--needs-rail', '--wait-rail', '--cancel-rail', '--noshow-rail', '--danger-line'].map(rail => [rail, '--surface']),
  // The rail of a sage or sand box stands out from white and from its own tint.
  ...['--sage', '--sand'].flatMap(family => [[`${family}-rail`, '--surface'], [`${family}-rail`, `${family}-bg`]]),
  ['--primary', '--paper'], ['--pick-line', '--paper'],
  // Edit hours: a changed half hour's edge, and the Day off switch when on.
  ['--grid-changed', '--surface'], ['--grid-changed', '--grid-open-bg'], ['--grid-switch-on', '--surface'],
]

const adminDark = { ...dark, ...read(index.indexOf(':root.dark:not(.client) {')) }
// Colours only the Admin puts words on.
const ADMIN_ONLY = /^--(sunrise|primary-mid)/
const every = () => true
const THEMES = [['the app by day', light, every], ['the client pages by night', dark, pair => !pair.some(name => ADMIN_ONLY.test(name))], ['the Admin by night', adminDark, every]]

describe('the page by night', () => {
  it('starts a little lighter at the top, where words still read', () => {
    for (const text of ['--ink', '--ink-soft', '--muted', '--mark', '--primary']) expect(contrast(dark, text, '--page-top'), text).toBeGreaterThanOrEqual(4.5)
  })
})

describe.each(THEMES)('the colour tokens of %s', (_, tokens, used) => {
  it('are all plain hex colours or shadows, with the ones the checks below rely on present', () => {
    for (const name of new Set([...TEXT, ...INTERFACE].flat())) expect(tokens[name], name).toMatch(/^#[0-9a-f]{6}$/)
  })

  it.each(TEXT.filter(used))('%s reads on %s (text, 4.5:1)', (text, ground) => {
    expect(contrast(tokens, text, ground), `${text} ${tokens[text]} on ${ground} ${tokens[ground]}`).toBeGreaterThanOrEqual(4.5)
  })

  it.each(INTERFACE.filter(used))('%s stands out against %s (interface part, 3:1)', (part, ground) => {
    expect(contrast(tokens, part, ground), `${part} ${tokens[part]} on ${ground} ${tokens[ground]}`).toBeGreaterThanOrEqual(3)
  })
})

describe('the style files', () => {
  const styleFiles = dir => readdirSync(dir).flatMap(name => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return styleFiles(path)
    return path.endsWith('.css') && !path.endsWith(`${join('src', 'index.css')}`) ? [path] : []
  })
  const files = styleFiles(here)

  it('are found', () => { expect(files.length).toBeGreaterThan(5) })

  it('use the colour tokens, with no colour values of their own', () => {
    const own = []
    for (const file of files) {
      withoutComments(readFileSync(file, 'utf8')).split('\n').forEach((line, number) => {
        for (const match of line.matchAll(/#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?|color-mix)\(/g)) own.push(`${file.slice(here.length)}:${number + 1} ${match[0]}`)
      })
    }
    expect(own).toEqual([])
  })
})
