import { describe, it, expect } from '@jest/globals'
import { buildConversationContext, MAX_HISTORY_TURNS, type ConversationTurn } from '../src/cli/commands/chat.js'

describe('buildConversationContext', () => {
  it('returns empty string for empty history', () => {
    expect(buildConversationContext([])).toBe('')
  })

  it('formats a single user turn', () => {
    const history: ConversationTurn[] = [{ role: 'user', content: 'What is the engine?' }]
    const result = buildConversationContext(history)
    expect(result).toContain('## CONVERSATION HISTORY')
    expect(result).toContain('User: What is the engine?')
  })

  it('formats alternating user and assistant turns', () => {
    const history: ConversationTurn[] = [
      { role: 'user',      content: 'What does engine.ts do?' },
      { role: 'assistant', content: 'It coordinates all components.' },
      { role: 'user',      content: 'How does watch() work?' },
    ]
    const result = buildConversationContext(history)
    expect(result).toContain('User: What does engine.ts do?')
    expect(result).toContain('Assistant: It coordinates all components.')
    expect(result).toContain('User: How does watch() work?')
  })

  it('preserves turn order', () => {
    const history: ConversationTurn[] = [
      { role: 'user',      content: 'first' },
      { role: 'assistant', content: 'second' },
      { role: 'user',      content: 'third' },
      { role: 'assistant', content: 'fourth' },
    ]
    const result = buildConversationContext(history)
    const firstIdx    = result.indexOf('User: first')
    const secondIdx   = result.indexOf('Assistant: second')
    const thirdIdx    = result.indexOf('User: third')
    const fourthIdx   = result.indexOf('Assistant: fourth')
    expect(firstIdx).toBeLessThan(secondIdx)
    expect(secondIdx).toBeLessThan(thirdIdx)
    expect(thirdIdx).toBeLessThan(fourthIdx)
  })

  it('includes section header exactly once', () => {
    const history: ConversationTurn[] = [
      { role: 'user',      content: 'q1' },
      { role: 'assistant', content: 'a1' },
    ]
    const result = buildConversationContext(history)
    const occurrences = (result.match(/## CONVERSATION HISTORY/g) ?? []).length
    expect(occurrences).toBe(1)
  })

  it('handles content with newlines without breaking format', () => {
    const history: ConversationTurn[] = [
      { role: 'user',      content: 'line one\nline two' },
      { role: 'assistant', content: 'answer one\nanswer two' },
    ]
    const result = buildConversationContext(history)
    expect(result).toContain('User: line one\nline two')
    expect(result).toContain('Assistant: answer one\nanswer two')
  })
})

describe('MAX_HISTORY_TURNS', () => {
  it('is a positive even number (user + assistant pairs)', () => {
    expect(MAX_HISTORY_TURNS).toBeGreaterThan(0)
    expect(MAX_HISTORY_TURNS % 2).toBe(0)
  })
})
