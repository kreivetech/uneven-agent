import { describe, it, expect } from '@jest/globals'
import { sanitizeEngineError } from '../src/infrastructure/utils/llm-error.js'

describe('sanitizeEngineError', () => {
  it('maps model-not-found errors to a friendly message', () => {
    const result = sanitizeEngineError(new Error('Cannot open ./models/llama.gguf: No such file or directory'))
    expect(result).toContain('uneven init')
    expect(result).not.toContain('.gguf')
    expect(result).not.toContain('No such file')
  })

  it('maps tokenizer-missing errors to a friendly message', () => {
    const result = sanitizeEngineError(new Error('Tokenizer not found at ./.uneven/models/llama-tokenizer.json'))
    expect(result).toContain('uneven init')
    expect(result).not.toContain('.json')
  })

  it('maps model-not-loaded errors to a friendly message', () => {
    const result = sanitizeEngineError(new Error('Local model not loaded'))
    expect(result).toContain('uneven init')
  })

  it('maps OOM errors to a friendly message', () => {
    const result = sanitizeEngineError(new Error('out of memory during inference'))
    expect(result).toContain('memory')
    expect(result).not.toContain('during inference')
  })

  it('maps timeout errors to a friendly message', () => {
    const result = sanitizeEngineError(new Error('LLM inference timed out after 120000ms'))
    expect(result).toContain('timed out')
    expect(result).not.toContain('120000ms')
  })

  it('maps "timed out" variant to friendly message', () => {
    const result = sanitizeEngineError(new Error('request timed out'))
    expect(result).toContain('timed out')
  })

  it('maps interrupted errors to a friendly message', () => {
    const result = sanitizeEngineError(new Error('Inference interrupted by safety guard'))
    expect(result).toContain('interrupted')
    expect(result).not.toContain('safety guard')
  })

  it('passes through context-window errors as internal error (masked)', () => {
    const msg = 'Inference unavailable: context window is too small for the requested output length'
    expect(sanitizeEngineError(new Error(msg))).toContain('Internal engine error')
  })

  it('masks unknown messages', () => {
    const msg = 'Inference unavailable: prompt could not be processed'
    expect(sanitizeEngineError(new Error(msg))).toContain('Internal engine error')
  })

  it('returns generic message for unknown errors without UNEVEN_DEBUG', () => {
    const original = process.env.UNEVEN_DEBUG
    delete process.env.UNEVEN_DEBUG
    const result = sanitizeEngineError(new Error('some internal rust panic at src/lib.rs:42'))
    expect(result).not.toContain('rust')
    expect(result).not.toContain('src/lib.rs')
    process.env.UNEVEN_DEBUG = original
  })

  it('accepts plain strings as well as Error objects', () => {
    const result = sanitizeEngineError('out of memory')
    expect(result).toContain('memory')
  })

  it('returns generic message for non-Error, non-string values', () => {
    const result = sanitizeEngineError(null)
    expect(typeof result).toBe('string')
    expect(result.length).toBeGreaterThan(0)
  })
})
