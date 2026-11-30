import { describe, expect, it } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import SettingsBookWithAi from './SettingsBookWithAi.jsx'
import { bookWithAiLink, bookWithAiMessage } from '../client/ai/aiConnector.js'

describe('More › Book with AI', () => {
  it('shows the client link, the connector address and a WhatsApp message with the link', () => {
    const html = renderToStaticMarkup(createElement(SettingsBookWithAi, { origin: 'https://book.example' }))
    expect(html).toContain('value="https://book.example/book-with-ai"')
    expect(html).toContain('value="https://book.example/mcp"')
    expect(html).toContain(`https://wa.me/?text=${encodeURIComponent(bookWithAiMessage('https://book.example/book-with-ai'))}`.replaceAll("'", '&#x27;'))
    expect(html).toContain('Copy link')
    expect(html).toContain('Send on WhatsApp')
  })
  it('names only the assistants that can sign in and signs off as Vadim', () => {
    const text = bookWithAiMessage(bookWithAiLink('https://x.test'))
    expect(text).toContain('https://x.test/book-with-ai')
    expect(text).toContain('Claude or ChatGPT')
    expect(text).toContain('Warm wishes, Vadim')
  })
})
