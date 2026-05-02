import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals'
import { inferClaude } from '../src/infrastructure/adapters/providers/claude.js'
import { inferOpenAI } from '../src/infrastructure/adapters/providers/openai.js'
import { inferGemini } from '../src/infrastructure/adapters/providers/gemini.js'
import { inferOllama } from '../src/infrastructure/adapters/providers/ollama.js'
import { humanizeError } from '../src/infrastructure/adapters/providers/helpers.js'
import type { HistoryTurn } from '../src/infrastructure/adapters/providers/types.js'

// ─── helpers ─────────────────────────────────────────────────────────────────

const logger = { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() } as any

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

function textResponse(body: string, status: number): Response {
  return new Response(body, { status })
}

function makeStream(lines: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder()
  return new ReadableStream({
    start(controller) {
      for (const line of lines) controller.enqueue(encoder.encode(line))
      controller.close()
    },
  })
}

function streamResponse(lines: string[]): Response {
  return new Response(makeStream(lines), { status: 200 })
}

// ─── humanizeError ────────────────────────────────────────────────────────────

describe('humanizeError', () => {
  it('maps 429 to rate-limit message', () => {
    const msg = humanizeError('claude', 429, '{}')
    expect(msg).toContain('quota')
    expect(msg).toContain('Claude')
  })

  it('maps 401 to invalid API key message', () => {
    const msg = humanizeError('openai', 401, '{}')
    expect(msg).toContain('API key')
    expect(msg).toContain('OpenAI')
  })

  it('maps 404 to model-not-found message', () => {
    const msg = humanizeError('gemini', 404, '{}')
    expect(msg).toContain('model')
    expect(msg).toContain('Gemini')
  })

  it('maps 503 to overload message', () => {
    const msg = humanizeError('openai', 503, '{}')
    expect(msg).toContain('overloaded')
  })

  it('extracts error.message from JSON body', () => {
    const body = JSON.stringify({ error: { message: 'token limit exceeded' } })
    const msg = humanizeError('claude', 400, body)
    expect(msg).toContain('token limit exceeded')
  })

  it('truncates long raw body to 200 chars', () => {
    const body = 'x'.repeat(500)
    const msg = humanizeError('openai', 500, body)
    expect(msg.length).toBeLessThan(300)
    expect(msg).toContain('…')
  })
})

// ─── inferClaude ─────────────────────────────────────────────────────────────

describe('inferClaude', () => {
  const savedKey = process.env.ANTHROPIC_API_KEY

  beforeEach(() => { process.env.ANTHROPIC_API_KEY = 'test-key' })
  afterEach(() => {
    process.env.ANTHROPIC_API_KEY = savedKey
    jest.restoreAllMocks()
  })

  it('throws when API key is missing', async () => {
    delete process.env.ANTHROPIC_API_KEY
    await expect(inferClaude(logger, 'hello', 'claude-3', 128))
      .rejects.toThrow('ANTHROPIC_API_KEY')
  })

  it('sends system in top-level field when provided', async () => {
    jest.spyOn(global, 'fetch').mockResolvedValue(jsonResponse({
      content: [{ type: 'text', text: 'ok' }],
      usage: { input_tokens: 5, output_tokens: 2 },
      model: 'claude-3',
    }))

    await inferClaude(logger, 'user msg', 'claude-3', 128, undefined, undefined, 'be helpful')

    const [, init] = (global.fetch as jest.Mock).mock.calls[0] as [string, RequestInit]
    const body = JSON.parse(init.body as string)
    expect(body.system).toBe('be helpful')
  })

  it('includes history turns before current user message', async () => {
    jest.spyOn(global, 'fetch').mockResolvedValue(jsonResponse({
      content: [{ type: 'text', text: 'ok' }],
      usage: { input_tokens: 10, output_tokens: 3 },
      model: 'claude-3',
    }))

    const history: HistoryTurn[] = [
      { role: 'user', content: 'prev question' },
      { role: 'assistant', content: 'prev answer' },
    ]

    await inferClaude(logger, 'new question', 'claude-3', 128, undefined, undefined, undefined, history)

    const [, init] = (global.fetch as jest.Mock).mock.calls[0] as [string, RequestInit]
    const body = JSON.parse(init.body as string)
    expect(body.messages).toHaveLength(3)
    expect(body.messages[0]).toEqual({ role: 'user', content: 'prev question' })
    expect(body.messages[1]).toEqual({ role: 'assistant', content: 'prev answer' })
    expect(body.messages[2]).toEqual({ role: 'user', content: 'new question' })
  })

  it('returns content and tokensUsed for non-streaming response', async () => {
    jest.spyOn(global, 'fetch').mockResolvedValue(jsonResponse({
      content: [{ type: 'text', text: 'Hello world' }],
      usage: { input_tokens: 4, output_tokens: 3 },
      model: 'claude-3',
    }))

    const result = await inferClaude(logger, 'hi', 'claude-3', 128)
    expect(result.content).toBe('Hello world')
    expect(result.tokensUsed).toBe(7)
    expect(result.provider).toBe('claude')
  })

  it('throws humanized error on 429', async () => {
    jest.spyOn(global, 'fetch').mockResolvedValue(textResponse('{"error":{"message":"rate limited"}}', 429))
    await expect(inferClaude(logger, 'hi', 'claude-3', 128)).rejects.toThrow(/quota|rate/i)
  })

  it('throws humanized error on 401', async () => {
    jest.spyOn(global, 'fetch').mockResolvedValue(textResponse('{}', 401))
    await expect(inferClaude(logger, 'hi', 'claude-3', 128)).rejects.toThrow(/API key/i)
  })

  it('collects streaming tokens via onToken callback', async () => {
    const sseLines = [
      'data: {"type":"content_block_delta","delta":{"text":"Hello"}}\n',
      'data: {"type":"content_block_delta","delta":{"text":" world"}}\n',
      'data: {"type":"message_stop"}\n',
    ]
    jest.spyOn(global, 'fetch').mockResolvedValue(streamResponse(sseLines))

    const tokens: string[] = []
    const result = await inferClaude(logger, 'hi', 'claude-3', 128, (t) => tokens.push(t))

    expect(tokens).toEqual(['Hello', ' world'])
    expect(result.content).toBe('Hello world')
    expect(result.provider).toBe('claude')
  })

  it('sends stream:true when onToken provided', async () => {
    const sseLines = ['data: {"type":"content_block_delta","delta":{"text":"ok"}}\n']
    jest.spyOn(global, 'fetch').mockResolvedValue(streamResponse(sseLines))

    await inferClaude(logger, 'hi', 'claude-3', 128, () => {})

    const [, init] = (global.fetch as jest.Mock).mock.calls[0] as [string, RequestInit]
    expect(JSON.parse(init.body as string).stream).toBe(true)
  })
})

// ─── inferOpenAI ─────────────────────────────────────────────────────────────

describe('inferOpenAI', () => {
  const savedKey = process.env.OPENAI_API_KEY

  beforeEach(() => { process.env.OPENAI_API_KEY = 'test-key' })
  afterEach(() => {
    process.env.OPENAI_API_KEY = savedKey
    jest.restoreAllMocks()
  })

  it('throws when API key is missing', async () => {
    delete process.env.OPENAI_API_KEY
    await expect(inferOpenAI(logger, 'hi', 'gpt-4o-mini', 128)).rejects.toThrow('OPENAI_API_KEY')
  })

  it('inserts system as first message when provided', async () => {
    jest.spyOn(global, 'fetch').mockResolvedValue(jsonResponse({
      choices: [{ message: { content: 'ok' } }],
      usage: { total_tokens: 10 },
      model: 'gpt-4o-mini',
    }))

    const history: HistoryTurn[] = [{ role: 'user', content: 'prev' }]
    await inferOpenAI(logger, 'new', 'gpt-4o-mini', 128, undefined, undefined, 'be snarky', history)

    const [, init] = (global.fetch as jest.Mock).mock.calls[0] as [string, RequestInit]
    const body = JSON.parse(init.body as string)
    expect(body.messages[0]).toEqual({ role: 'system', content: 'be snarky' })
    expect(body.messages[1]).toEqual({ role: 'user', content: 'prev' })
    expect(body.messages[2]).toEqual({ role: 'user', content: 'new' })
  })

  it('sends only user message when no system or history', async () => {
    jest.spyOn(global, 'fetch').mockResolvedValue(jsonResponse({
      choices: [{ message: { content: 'reply' } }],
      usage: { total_tokens: 5 },
      model: 'gpt-4o-mini',
    }))

    await inferOpenAI(logger, 'hello', 'gpt-4o-mini', 128)

    const [, init] = (global.fetch as jest.Mock).mock.calls[0] as [string, RequestInit]
    const body = JSON.parse(init.body as string)
    expect(body.messages).toHaveLength(1)
    expect(body.messages[0].role).toBe('user')
  })

  it('returns content for non-streaming response', async () => {
    jest.spyOn(global, 'fetch').mockResolvedValue(jsonResponse({
      choices: [{ message: { content: 'Answer here' } }],
      usage: { total_tokens: 8 },
      model: 'gpt-4o-mini',
    }))

    const result = await inferOpenAI(logger, 'q', 'gpt-4o-mini', 128)
    expect(result.content).toBe('Answer here')
    expect(result.tokensUsed).toBe(8)
    expect(result.provider).toBe('openai')
  })

  it('throws humanized error on 429', async () => {
    jest.spyOn(global, 'fetch').mockResolvedValue(textResponse('{}', 429))
    await expect(inferOpenAI(logger, 'q', 'gpt-4o-mini', 128)).rejects.toThrow(/quota|rate/i)
  })

  it('collects streaming tokens and stops at [DONE]', async () => {
    const sseLines = [
      'data: {"choices":[{"delta":{"content":"Hi"}}]}\n',
      'data: {"choices":[{"delta":{"content":" there"}}]}\n',
      'data: [DONE]\n',
      'data: {"choices":[{"delta":{"content":"IGNORED"}}]}\n',
    ]
    jest.spyOn(global, 'fetch').mockResolvedValue(streamResponse(sseLines))

    const tokens: string[] = []
    const result = await inferOpenAI(logger, 'q', 'gpt-4o-mini', 128, (t) => tokens.push(t))

    expect(tokens).toEqual(['Hi', ' there'])
    expect(result.content).toBe('Hi there')
  })
})

// ─── inferGemini ─────────────────────────────────────────────────────────────

describe('inferGemini', () => {
  const savedKey = process.env.GOOGLE_API_KEY

  beforeEach(() => { process.env.GOOGLE_API_KEY = 'test-key' })
  afterEach(() => {
    process.env.GOOGLE_API_KEY = savedKey
    jest.restoreAllMocks()
  })

  it('throws when API key is missing', async () => {
    delete process.env.GOOGLE_API_KEY
    await expect(inferGemini(logger, 'hi', 'gemini-2.5-flash', 128)).rejects.toThrow('GOOGLE_API_KEY')
  })

  it('adds systemInstruction when system provided', async () => {
    jest.spyOn(global, 'fetch').mockResolvedValue(jsonResponse({
      candidates: [{ content: { parts: [{ text: 'ok' }] } }],
    }))

    await inferGemini(logger, 'q', 'gemini-2.5-flash', 128, undefined, undefined, 'be brief')

    const [, init] = (global.fetch as jest.Mock).mock.calls[0] as [string, RequestInit]
    const body = JSON.parse(init.body as string)
    expect(body.systemInstruction).toEqual({ parts: [{ text: 'be brief' }] })
  })

  it('maps assistant history turns to model role', async () => {
    jest.spyOn(global, 'fetch').mockResolvedValue(jsonResponse({
      candidates: [{ content: { parts: [{ text: 'ok' }] } }],
    }))

    const history: HistoryTurn[] = [
      { role: 'user',      content: 'u1' },
      { role: 'assistant', content: 'a1' },
    ]
    await inferGemini(logger, 'u2', 'gemini-2.5-flash', 128, undefined, undefined, undefined, history)

    const [, init] = (global.fetch as jest.Mock).mock.calls[0] as [string, RequestInit]
    const body = JSON.parse(init.body as string)
    expect(body.contents[1].role).toBe('model')
    expect(body.contents[1].parts[0].text).toBe('a1')
  })

  it('returns content for non-streaming response', async () => {
    jest.spyOn(global, 'fetch').mockResolvedValue(jsonResponse({
      candidates: [{ content: { parts: [{ text: 'Gemini reply' }] } }],
      usageMetadata: { totalTokenCount: 12 },
    }))

    const result = await inferGemini(logger, 'q', 'gemini-2.5-flash', 128)
    expect(result.content).toBe('Gemini reply')
    expect(result.tokensUsed).toBe(12)
    expect(result.provider).toBe('gemini')
  })

  it('throws humanized error on 503', async () => {
    jest.spyOn(global, 'fetch').mockResolvedValue(textResponse('{}', 503))
    await expect(inferGemini(logger, 'q', 'gemini-2.5-flash', 128)).rejects.toThrow(/overloaded/i)
  })

  it('collects streaming tokens via onToken callback', async () => {
    const lines = [
      '[\n',
      '{"candidates":[{"content":{"parts":[{"text":"Good"}]}}]}\n',
      ',{"candidates":[{"content":{"parts":[{"text":" day"}]}}]}\n',
      ']\n',
    ]
    jest.spyOn(global, 'fetch').mockResolvedValue(streamResponse(lines))

    const tokens: string[] = []
    const result = await inferGemini(logger, 'q', 'gemini-2.5-flash', 128, (t) => tokens.push(t))

    expect(tokens).toEqual(['Good', ' day'])
    expect(result.content).toBe('Good day')
  })
})

// ─── inferOllama ─────────────────────────────────────────────────────────────

describe('inferOllama', () => {
  afterEach(() => jest.restoreAllMocks())

  it('uses /api/chat endpoint', async () => {
    jest.spyOn(global, 'fetch').mockResolvedValue(jsonResponse({
      message: { role: 'assistant', content: 'hi' },
      model: 'llama4',
      eval_count: 3,
      prompt_eval_count: 2,
    }))

    await inferOllama(logger, 'hello', 'llama4', 128)

    const [url] = (global.fetch as jest.Mock).mock.calls[0] as [string, RequestInit]
    expect(url).toContain('/api/chat')
  })

  it('inserts system as first message when provided', async () => {
    jest.spyOn(global, 'fetch').mockResolvedValue(jsonResponse({
      message: { role: 'assistant', content: 'ok' },
      model: 'llama4',
    }))

    await inferOllama(logger, 'q', 'llama4', 128, undefined, 'be direct')

    const [, init] = (global.fetch as jest.Mock).mock.calls[0] as [string, RequestInit]
    const body = JSON.parse(init.body as string)
    expect(body.messages[0]).toEqual({ role: 'system', content: 'be direct' })
    expect(body.messages[1]).toEqual({ role: 'user', content: 'q' })
  })

  it('includes history in messages array', async () => {
    jest.spyOn(global, 'fetch').mockResolvedValue(jsonResponse({
      message: { role: 'assistant', content: 'ok' },
      model: 'llama4',
    }))

    const history: HistoryTurn[] = [
      { role: 'user',      content: 'q1' },
      { role: 'assistant', content: 'a1' },
    ]
    await inferOllama(logger, 'q2', 'llama4', 128, undefined, undefined, history)

    const [, init] = (global.fetch as jest.Mock).mock.calls[0] as [string, RequestInit]
    const body = JSON.parse(init.body as string)
    expect(body.messages).toHaveLength(3)
    expect(body.messages[0].role).toBe('user')
    expect(body.messages[1].role).toBe('assistant')
    expect(body.messages[2]).toEqual({ role: 'user', content: 'q2' })
  })

  it('returns content and tokensUsed for non-streaming', async () => {
    jest.spyOn(global, 'fetch').mockResolvedValue(jsonResponse({
      message: { role: 'assistant', content: 'Ollama says hi' },
      model: 'llama4',
      eval_count: 4,
      prompt_eval_count: 6,
    }))

    const result = await inferOllama(logger, 'hi', 'llama4', 128)
    expect(result.content).toBe('Ollama says hi')
    expect(result.tokensUsed).toBe(10)
    expect(result.provider).toBe('ollama')
  })

  it('throws model-not-found error on 404', async () => {
    jest.spyOn(global, 'fetch').mockResolvedValue(textResponse('{}', 404))
    await expect(inferOllama(logger, 'q', 'nomodel', 128)).rejects.toThrow(/not found.*ollama pull/i)
  })

  it('collects streaming tokens via onToken callback', async () => {
    const ndjson = [
      '{"message":{"content":"Hey"},"done":false}\n',
      '{"message":{"content":" there"},"done":false}\n',
      '{"done":true}\n',
    ]
    jest.spyOn(global, 'fetch').mockResolvedValue(streamResponse(ndjson))

    const tokens: string[] = []
    const result = await inferOllama(logger, 'q', 'llama4', 128, (t) => tokens.push(t))

    expect(tokens).toEqual(['Hey', ' there'])
    expect(result.content).toBe('Hey there')
  })
})
