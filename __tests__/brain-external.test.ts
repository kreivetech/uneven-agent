/**
 * Tests: EngineBrain.infer — external provider path
 * Verifies that system prompt and chat history are forwarded correctly to
 * each cloud provider via the fetch body, without the local inference path.
 */
import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals'
import { EngineBrain } from '../src/application/orchestration/engine/ask/brain.js'
import type { HistoryTurn } from '../src/infrastructure/adapters/providers/types.js'

// ─── helpers ─────────────────────────────────────────────────────────────────

function makeCtx(provider: string, model: string, apiKey?: string) {
  return {
    config: {
      brain: {
        provider,
        model,
        maxTokens: 128,
        temperature: 0.0,
        // Short timeout so the withTimeout timer fires quickly and doesn't leak
        local: { inferTimeoutMs: 50 },
        ...(apiKey ? { apiKey } : {}),
      },
    },
    logger: { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() },
    projectRoot: '/tmp/test-project',
  } as any
}

function claudeResp(text: string) {
  return new Response(JSON.stringify({
    content: [{ type: 'text', text }],
    usage: { input_tokens: 4, output_tokens: 4 },
    model: 'claude-sonnet-4-6',
  }), { status: 200, headers: { 'Content-Type': 'application/json' } })
}

function openaiResp(text: string) {
  return new Response(JSON.stringify({
    choices: [{ message: { content: text } }],
    usage: { total_tokens: 8 },
    model: 'gpt-4o-mini',
  }), { status: 200, headers: { 'Content-Type': 'application/json' } })
}

function geminiResp(text: string) {
  return new Response(JSON.stringify({
    candidates: [{ content: { parts: [{ text }] } }],
    usageMetadata: { totalTokenCount: 8 },
  }), { status: 200, headers: { 'Content-Type': 'application/json' } })
}

function ollamaResp(text: string) {
  return new Response(JSON.stringify({
    message: { role: 'assistant', content: text },
    model: 'llama4',
    eval_count: 5,
    prompt_eval_count: 3,
  }), { status: 200, headers: { 'Content-Type': 'application/json' } })
}

// ─── Claude ──────────────────────────────────────────────────────────────────

describe('EngineBrain — Claude external path', () => {
  const savedKey = process.env.ANTHROPIC_API_KEY

  beforeEach(() => { process.env.ANTHROPIC_API_KEY = 'test-key' })
  afterEach(() => { process.env.ANTHROPIC_API_KEY = savedKey; jest.restoreAllMocks() })

  it('returns content from Claude response', async () => {
    jest.spyOn(global, 'fetch').mockResolvedValue(claudeResp('Hello from Claude'))
    const brain = new EngineBrain(makeCtx('claude', 'claude-sonnet-4-6'))
    const result = await brain.infer('hello')
    expect(result).toBe('Hello from Claude')
  })

  it('sends system prompt to Claude API', async () => {
    jest.spyOn(global, 'fetch').mockResolvedValue(claudeResp('ok'))
    const brain = new EngineBrain(makeCtx('claude', 'claude-sonnet-4-6'))
    await brain.infer('hello', undefined, undefined, 'You are Snatchy.')
    const body = JSON.parse(((global.fetch as jest.Mock).mock.calls[0][1] as any).body as string) as any
    expect(body.system).toBe('You are Snatchy.')
  })

  it('sends history turns to Claude messages array', async () => {
    jest.spyOn(global, 'fetch').mockResolvedValue(claudeResp('ok'))
    const brain = new EngineBrain(makeCtx('claude', 'claude-sonnet-4-6'))
    const history: HistoryTurn[] = [
      { role: 'user', content: 'first question' },
      { role: 'assistant', content: 'first answer' },
    ]
    await brain.infer('second question', undefined, undefined, undefined, history)
    const body = JSON.parse(((global.fetch as jest.Mock).mock.calls[0][1] as any).body as string) as any
    expect(body.messages).toHaveLength(3)
    expect(body.messages[0].content).toBe('first question')
    expect(body.messages[1].content).toBe('first answer')
    expect(body.messages[2].content).toBe('second question')
  })

  it('uses apiKey from config over env var', async () => {
    jest.spyOn(global, 'fetch').mockResolvedValue(claudeResp('ok'))
    const brain = new EngineBrain(makeCtx('claude', 'claude-sonnet-4-6', 'config-key'))
    await brain.infer('hello')
    const headers = ((global.fetch as jest.Mock).mock.calls[0][1] as any).headers
    expect(headers['x-api-key']).toBe('config-key')
  })

  it('does NOT strip think tokens on external path (cloud handles formatting)', async () => {
    const withThink = '<think>internal reasoning</think>Actual answer'
    jest.spyOn(global, 'fetch').mockResolvedValue(claudeResp(withThink))
    const brain = new EngineBrain(makeCtx('claude', 'claude-sonnet-4-6'))
    const result = await brain.infer('q')
    expect(result).toContain('<think>')
    expect(result).toContain('Actual answer')
  })
})

// ─── OpenAI ──────────────────────────────────────────────────────────────────

describe('EngineBrain — OpenAI external path', () => {
  const savedKey = process.env.OPENAI_API_KEY

  beforeEach(() => { process.env.OPENAI_API_KEY = 'test-key' })
  afterEach(() => { process.env.OPENAI_API_KEY = savedKey; jest.restoreAllMocks() })

  it('returns content from OpenAI response', async () => {
    jest.spyOn(global, 'fetch').mockResolvedValue(openaiResp('GPT says hi'))
    const brain = new EngineBrain(makeCtx('openai', 'gpt-4o-mini'))
    const result = await brain.infer('hello')
    expect(result).toBe('GPT says hi')
  })

  it('sends system as first message', async () => {
    jest.spyOn(global, 'fetch').mockResolvedValue(openaiResp('ok'))
    const brain = new EngineBrain(makeCtx('openai', 'gpt-4o-mini'))
    await brain.infer('hello', undefined, undefined, 'You are Snatchy.')
    const body = JSON.parse(((global.fetch as jest.Mock).mock.calls[0][1] as any).body as string) as any
    expect(body.messages[0]).toEqual({ role: 'system', content: 'You are Snatchy.' })
  })

  it('sends history before current user message', async () => {
    jest.spyOn(global, 'fetch').mockResolvedValue(openaiResp('ok'))
    const brain = new EngineBrain(makeCtx('openai', 'gpt-4o-mini'))
    const history: HistoryTurn[] = [{ role: 'user', content: 'prev' }, { role: 'assistant', content: 'ans' }]
    await brain.infer('now', undefined, undefined, 'sys', history)
    const body = JSON.parse(((global.fetch as jest.Mock).mock.calls[0][1] as any).body as string) as any
    // system, prev-user, prev-assistant, current
    expect(body.messages).toHaveLength(4)
    expect(body.messages[0].role).toBe('system')
    expect(body.messages[3].content).toBe('now')
  })
})

// ─── Gemini ──────────────────────────────────────────────────────────────────

describe('EngineBrain — Gemini external path', () => {
  const savedKey = process.env.GOOGLE_API_KEY

  beforeEach(() => { process.env.GOOGLE_API_KEY = 'test-key' })
  afterEach(() => { process.env.GOOGLE_API_KEY = savedKey; jest.restoreAllMocks() })

  it('returns content from Gemini response', async () => {
    jest.spyOn(global, 'fetch').mockResolvedValue(geminiResp('Gemini here'))
    const brain = new EngineBrain(makeCtx('gemini', 'gemini-2.5-flash'))
    expect(await brain.infer('hello')).toBe('Gemini here')
  })

  it('sends systemInstruction when system provided', async () => {
    jest.spyOn(global, 'fetch').mockResolvedValue(geminiResp('ok'))
    const brain = new EngineBrain(makeCtx('gemini', 'gemini-2.5-flash'))
    await brain.infer('q', undefined, undefined, 'be concise')
    const body = JSON.parse(((global.fetch as jest.Mock).mock.calls[0][1] as any).body as string) as any
    expect(body.systemInstruction).toEqual({ parts: [{ text: 'be concise' }] })
  })

  it('maps assistant history turns to model role', async () => {
    jest.spyOn(global, 'fetch').mockResolvedValue(geminiResp('ok'))
    const brain = new EngineBrain(makeCtx('gemini', 'gemini-2.5-flash'))
    const history: HistoryTurn[] = [
      { role: 'user', content: 'u1' },
      { role: 'assistant', content: 'a1' },
    ]
    await brain.infer('u2', undefined, undefined, undefined, history)
    const body = JSON.parse(((global.fetch as jest.Mock).mock.calls[0][1] as any).body as string) as any
    expect(body.contents[1].role).toBe('model')
  })
})

// ─── Ollama ──────────────────────────────────────────────────────────────────

describe('EngineBrain — Ollama external path', () => {
  afterEach(() => { jest.restoreAllMocks() })

  it('returns content from Ollama response', async () => {
    jest.spyOn(global, 'fetch').mockResolvedValue(ollamaResp('Ollama reply'))
    const brain = new EngineBrain(makeCtx('ollama', 'llama4'))
    expect(await brain.infer('hello')).toBe('Ollama reply')
  })

  it('sends system and history via /api/chat', async () => {
    jest.spyOn(global, 'fetch').mockResolvedValue(ollamaResp('ok'))
    const brain = new EngineBrain(makeCtx('ollama', 'llama4'))
    const history: HistoryTurn[] = [{ role: 'user', content: 'prev' }]
    await brain.infer('now', undefined, undefined, 'be direct', history)
    const [url, init] = (global.fetch as jest.Mock).mock.calls[0] as [string, any]
    expect(url).toContain('/api/chat')
    const body = JSON.parse(init.body as string) as any
    expect(body.messages[0]).toEqual({ role: 'system', content: 'be direct' })
    expect(body.messages[1]).toEqual({ role: 'user', content: 'prev' })
    expect(body.messages[2]).toEqual({ role: 'user', content: 'now' })
  })
})
