import { jest, describe, it, expect, beforeEach } from '@jest/globals'
import { inferOpenAI } from '../../src/infrastructure/adapters/providers/openai.js'
import { inferGemini } from '../../src/infrastructure/adapters/providers/gemini.js'
import { inferClaude } from '../../src/infrastructure/adapters/providers/claude.js'
import { inferDeepSeek } from '../../src/infrastructure/adapters/providers/deepseek.js'
import { inferMistral } from '../../src/infrastructure/adapters/providers/mistral.js'
import { Logger } from '../../src/infrastructure/io/logger/index.js'

describe('LLM Providers Integration (Mocked Network)', () => {
  let logger: Logger

  beforeEach(() => {
    logger = {
      info: jest.fn(),
      debug: jest.fn(),
      warn: jest.fn(),
      error: jest.fn()
    } as any
    
    // Clear fetch mock
    global.fetch = jest.fn() as any
    process.env.OPENAI_API_KEY = 'sk-test'
    process.env.GOOGLE_API_KEY = 'goog-test'
    process.env.ANTHROPIC_API_KEY = 'ant-test'
  })

  describe('OpenAI Provider', () => {
    it('should correctly parse a non-streaming response', async () => {
      ;(global.fetch as jest.Mock).mockImplementation(() => Promise.resolve({
        ok: true,
        json: () => Promise.resolve({
          id: 'chatcmpl-123',
          model: 'gpt-4o-mini',
          choices: [{ message: { content: 'Hello from OpenAI' } }],
          usage: { total_tokens: 42 }
        })
      }))

      const result = await inferOpenAI(logger, 'Hi', 'gpt-4o-mini', 100)
      
      expect(result.content).toBe('Hello from OpenAI')
      expect(result.tokensUsed).toBe(42)
      expect(result.provider).toBe('openai')
      
      // Verify request structure
      const [url, init] = (global.fetch as jest.Mock).mock.calls[0] as [string, any]
      expect(url).toContain('api.openai.com')
      const body = JSON.parse(init.body)
      expect(body.messages).toHaveLength(1)
      expect(body.messages[0].content).toBe('Hi')
    })

    it('should handle OpenAI 429 Rate Limit error', async () => {
      ;(global.fetch as jest.Mock).mockImplementation(() => Promise.resolve({
        ok: false,
        status: 429,
        text: () => Promise.resolve(JSON.stringify({ error: { message: 'Rate limit reached' } }))
      }))

      await expect(inferOpenAI(logger, 'Hi', 'gpt-4', 100))
        .rejects.toThrow('[UE-06000004]')
    })

    it('should handle OpenAI streaming with usage chunk', async () => {
      const chunks = [
        'data: {"choices":[{"delta":{"content":"Hello"}}]}\n\n',
        'data: {"choices":[{"delta":{"content":" world"}}]}\n\n',
        'data: {"usage":{"total_tokens":15}}\n\n',
        'data: [DONE]\n\n'
      ]
      
      ;(global.fetch as jest.Mock).mockImplementation(() => Promise.resolve({
        ok: true,
        body: {
          getReader: () => {
            let i = 0
            return {
              read: () => Promise.resolve(i < chunks.length 
                ? { done: false, value: new TextEncoder().encode(chunks[i++]) }
                : { done: true }),
              cancel: () => {}
            }
          }
        }
      }))

      const onToken = jest.fn()
      const result = await inferOpenAI(logger, 'Hi', 'gpt-4', 100, onToken)
      
      expect(result.content).toBe('Hello world')
      expect(result.tokensUsed).toBe(15)
      expect(onToken).toHaveBeenCalledTimes(2)
    })
  })

  describe('Gemini Provider', () => {
    it('should correctly parse a non-streaming response', async () => {
      ;(global.fetch as jest.Mock).mockImplementation(() => Promise.resolve({
        ok: true,
        json: () => Promise.resolve({
          candidates: [{ content: { parts: [{ text: 'Hello from Gemini' }] } }],
          usageMetadata: { totalTokenCount: 55 }
        })
      }))

      const result = await inferGemini(logger, 'Hi', 'gemini-pro', 100)
      
      expect(result.content).toBe('Hello from Gemini')
      expect(result.tokensUsed).toBe(55)
      
      const [url, init] = (global.fetch as jest.Mock).mock.calls[0] as [string, any]
      expect(url).toContain('generativelanguage.googleapis.com')
      const body = JSON.parse(init.body)
      expect(body.contents[0].parts[0].text).toBe('Hi')
    })

    it('should handle Gemini 401 Invalid Key error', async () => {
      ;(global.fetch as jest.Mock).mockImplementation(() => Promise.resolve({
        ok: false,
        status: 401,
        text: () => Promise.resolve(JSON.stringify({ error: { message: 'API key not valid' } }))
      }))

      await expect(inferGemini(logger, 'Hi', 'gemini-pro', 100))
        .rejects.toThrow('[UE-06000005]')
    })

    it('should handle Gemini streaming', async () => {
      const chunks = [
        '[{"candidates":[{"content":{"parts":[{"text":"Hello"}]}}]}',
        ',{"candidates":[{"content":{"parts":[{"text":" world"}]}}]}',
        ']'
      ]
      
      ;(global.fetch as jest.Mock).mockImplementation(() => Promise.resolve({
        ok: true,
        body: {
          getReader: () => {
            let i = 0
            return {
              read: () => Promise.resolve(i < chunks.length 
                ? { done: false, value: new TextEncoder().encode(chunks[i++]) }
                : { done: true }),
              cancel: () => {}
            }
          }
        }
      }))

      const onToken = jest.fn()
      const result = await inferGemini(logger, 'Hi', 'gemini-1.5-pro', 100, onToken)
      
      expect(result.content).toBe('Hello world')
      expect(onToken).toHaveBeenCalledTimes(2)
    })
  })

  describe('Claude Provider', () => {
    it('should correctly parse a non-streaming response', async () => {
      ;(global.fetch as jest.Mock).mockImplementation(() => Promise.resolve({
        ok: true,
        json: () => Promise.resolve({
          id: 'msg_123',
          content: [{ type: 'text', text: 'Hello from Claude' }],
          usage: { input_tokens: 10, output_tokens: 20 }
        })
      }))

      const result = await inferClaude(logger, 'Hi', 'claude-3-sonnet', 100)
      
      expect(result.content).toBe('Hello from Claude')
      expect(result.tokensUsed).toBe(30)
      
      const [url, init] = (global.fetch as jest.Mock).mock.calls[0] as [string, any]
      expect(url).toContain('api.anthropic.com')
      expect(init.headers['x-api-key']).toBe('ant-test')
    })

    it('should handle Claude 503 Overloaded error', async () => {
      ;(global.fetch as jest.Mock).mockImplementation(() => Promise.resolve({
        ok: false,
        status: 503,
        text: () => Promise.resolve('Overloaded')
      }))

      await expect(inferClaude(logger, 'Hi', 'claude-3', 100))
        .rejects.toThrow('[UE-06000007]')
    })

    it('should handle Claude streaming', async () => {
      const chunks = [
        'data: {"type":"message_start","message":{"id":"msg_123","usage":{"input_tokens":10,"output_tokens":0}}}\n\n',
        'data: {"type":"content_block_start","index":0}\n\n',
        'data: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Hello"}}\n\n',
        'data: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":" world"}}\n\n',
        'data: {"type":"message_delta","usage":{"output_tokens":5}}\n\n',
        'data: {"type":"message_stop"}\n\n'
      ]
      
      ;(global.fetch as jest.Mock).mockImplementation(() => Promise.resolve({
        ok: true,
        body: {
          getReader: () => {
            let i = 0
            return {
              read: () => Promise.resolve(i < chunks.length 
                ? { done: false, value: new TextEncoder().encode(chunks[i++]) }
                : { done: true }),
              cancel: () => {}
            }
          }
        }
      }))

      const onToken = jest.fn()
      const result = await inferClaude(logger, 'Hi', 'claude-3', 100, onToken)
      
      expect(result.content).toBe('Hello world')
      expect(result.tokensUsed).toBe(15) // 10 input + 5 output
      expect(onToken).toHaveBeenCalledTimes(2)
    })
  })

  describe('DeepSeek Provider', () => {
    it('should correctly call DeepSeek endpoint', async () => {
      process.env.DEEPSEEK_API_KEY = 'ds-test'
      ;(global.fetch as jest.Mock).mockImplementation(() => Promise.resolve({
        ok: true,
        json: () => Promise.resolve({
          id: 'ds-123',
          choices: [{ message: { content: 'DeepSeek response' } }],
          usage: { total_tokens: 10 }
        })
      }))

      const result = await inferDeepSeek(logger, 'Hi', 'deepseek-chat', 100, undefined, 'ds-test', undefined, undefined)
      
      expect(result.content).toBe('DeepSeek response')
      const [url] = (global.fetch as jest.Mock).mock.calls[0] as [string, any]
      expect(url).toContain('api.deepseek.com/v1')
    })
  })

  describe('Mistral Provider', () => {
    it('should correctly call Mistral endpoint', async () => {
      process.env.MISTRAL_API_KEY = 'mis-test'
      ;(global.fetch as jest.Mock).mockImplementation(() => Promise.resolve({
        ok: true,
        json: () => Promise.resolve({
          id: 'mis-123',
          choices: [{ message: { content: 'Mistral response' } }],
          usage: { total_tokens: 10 }
        })
      }))

      const result = await inferMistral(logger, 'Hi', 'mistral-large', 100, undefined, 'mis-test', undefined, undefined)
      
      expect(result.content).toBe('Mistral response')
      const [url] = (global.fetch as jest.Mock).mock.calls[0] as [string, any]
      expect(url).toContain('api.mistral.ai/v1')
    })
  })
})
