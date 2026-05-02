import { describe, it, expect } from '@jest/globals'
import {
  detectTemplate,
  applyTemplate,
  stripThinkingTokens,
  type ChatTemplate,
} from '../src/application/orchestration/engine/ask/chat-template.js'

// ─── detectTemplate ───────────────────────────────────────────────────────────

describe('detectTemplate', () => {
  it('detects llama3 for llama model IDs', () => {
    expect(detectTemplate('llama-3.2-1b-q4')).toBe('llama3')
    expect(detectTemplate('llama-3.2-1b-q8')).toBe('llama3')
    expect(detectTemplate('llama-3-8b-q4')).toBe('llama3')
  })

  it('detects llama3 for smollm IDs (Llama architecture)', () => {
    expect(detectTemplate('smollm2-1.7b-q8')).toBe('llama3')
  })

  it('detects chatml for qwen model IDs', () => {
    expect(detectTemplate('qwen-2.5-1.5b-q8')).toBe('chatml')
    expect(detectTemplate('qwen-2.5-3b-q4')).toBe('chatml')
  })

  it('detects deepseek-r1 for deepseek model IDs', () => {
    expect(detectTemplate('deepseek-r1-1.5b-q8')).toBe('deepseek-r1')
    expect(detectTemplate('deepseek-r1-distill-qwen-7b-q4')).toBe('deepseek-r1')
  })

  it('detects gemma3 for gemma model IDs', () => {
    expect(detectTemplate('gemma-3-1b-q8')).toBe('gemma3')
    expect(detectTemplate('gemma-2-2b-q4')).toBe('gemma3')
  })

  it('detects phi3 for phi model IDs', () => {
    expect(detectTemplate('phi-4-mini-q4')).toBe('phi3')
    expect(detectTemplate('phi-3-mini-q8')).toBe('phi3')
  })

  it('falls back to llama3 for unknown model IDs', () => {
    expect(detectTemplate('unknown-model-q4')).toBe('llama3')
    expect(detectTemplate('')).toBe('llama3')
  })
})

// ─── applyTemplate — token structure ─────────────────────────────────────────

describe('applyTemplate — llama3', () => {
  const t: ChatTemplate = 'llama3'

  it('opens with <|begin_of_text|>', () => {
    expect(applyTemplate(t, 'sys', [], 'user')).toMatch(/^<\|begin_of_text\|>/)
  })

  it('wraps system in header tokens', () => {
    const out = applyTemplate(t, 'my system', [], 'user')
    expect(out).toContain('<|start_header_id|>system<|end_header_id|>')
    expect(out).toContain('my system')
  })

  it('wraps user in header tokens', () => {
    const out = applyTemplate(t, 'sys', [], 'my question')
    expect(out).toContain('<|start_header_id|>user<|end_header_id|>')
    expect(out).toContain('my question')
  })

  it('closes user turn and opens assistant turn', () => {
    const out = applyTemplate(t, 'sys', [], 'user')
    expect(out).toContain('<|eot_id|><|start_header_id|>assistant<|end_header_id|>')
  })

  it('embeds history turns in correct order', () => {
    const history = [
      { role: 'user' as const, content: 'prev question' },
      { role: 'assistant' as const, content: 'prev answer' },
    ]
    const out = applyTemplate(t, 'sys', history, 'new question')
    const prevQ = out.indexOf('prev question')
    const prevA = out.indexOf('prev answer')
    const newQ = out.indexOf('new question')
    expect(prevQ).toBeLessThan(prevA)
    expect(prevA).toBeLessThan(newQ)
  })
})

describe('applyTemplate — chatml', () => {
  const t: ChatTemplate = 'chatml'

  it('starts system block with <|im_start|>system', () => {
    expect(applyTemplate(t, 'sys', [], 'user')).toContain('<|im_start|>system\nsys<|im_end|>')
  })

  it('wraps user in <|im_start|>user ... <|im_end|>', () => {
    const out = applyTemplate(t, 'sys', [], 'hello')
    expect(out).toContain('<|im_start|>user\nhello<|im_end|>')
  })

  it('ends with <|im_start|>assistant generation prompt', () => {
    const out = applyTemplate(t, 'sys', [], 'user')
    expect(out.trimEnd()).toMatch(/<\|im_start\|>assistant\s*$/)
  })

  it('includes history turns with <|im_start|> role markers', () => {
    const history = [
      { role: 'user' as const, content: 'hi' },
      { role: 'assistant' as const, content: 'hello' },
    ]
    const out = applyTemplate(t, 'sys', history, 'next')
    expect(out).toContain('<|im_start|>user\nhi<|im_end|>')
    expect(out).toContain('<|im_start|>assistant\nhello<|im_end|>')
  })
})

describe('applyTemplate — deepseek-r1', () => {
  const t: ChatTemplate = 'deepseek-r1'

  it('starts with <｜begin▁of▁sentence｜>', () => {
    expect(applyTemplate(t, 'sys', [], 'user')).toMatch(/^<｜begin▁of▁sentence｜>/)
  })

  it('includes system message after BOS', () => {
    const out = applyTemplate(t, 'my sys', [], 'user')
    expect(out).toContain('<｜begin▁of▁sentence｜>my sys')
  })

  it('wraps user in <｜User｜>', () => {
    const out = applyTemplate(t, 'sys', [], 'my question')
    expect(out).toContain('<｜User｜>my question')
  })

  it('ends with <｜Assistant｜> generation prompt', () => {
    const out = applyTemplate(t, 'sys', [], 'user')
    expect(out.trimEnd()).toMatch(/<｜Assistant｜>$/)
  })

  it('wraps assistant history turn with EOS token', () => {
    const history = [
      { role: 'user' as const, content: 'q1' },
      { role: 'assistant' as const, content: 'a1' },
    ]
    const out = applyTemplate(t, 'sys', history, 'q2')
    expect(out).toContain('<｜Assistant｜>a1<｜end▁of▁sentence｜>')
  })
})

describe('applyTemplate — gemma3', () => {
  const t: ChatTemplate = 'gemma3'

  it('starts with <start_of_turn>user', () => {
    expect(applyTemplate(t, 'sys', [], 'user')).toMatch(/^<start_of_turn>user/)
  })

  it('injects system into the user turn before the question', () => {
    const out = applyTemplate(t, 'be helpful', [], 'my question')
    expect(out).toContain('be helpful')
    expect(out).toContain('my question')
    expect(out.indexOf('be helpful')).toBeLessThan(out.indexOf('my question'))
  })

  it('ends with <start_of_turn>model generation prompt', () => {
    const out = applyTemplate(t, 'sys', [], 'user')
    expect(out.trimEnd()).toMatch(/<start_of_turn>model\s*$/)
  })

  it('closes user turn with <end_of_turn>', () => {
    const out = applyTemplate(t, 'sys', [], 'user')
    expect(out).toContain('<end_of_turn>')
  })
})

describe('applyTemplate — phi3', () => {
  const t: ChatTemplate = 'phi3'

  it('wraps system in <|system|> ... <|end|>', () => {
    const out = applyTemplate(t, 'my system', [], 'user')
    expect(out).toContain('<|system|>\nmy system<|end|>')
  })

  it('wraps user in <|user|> ... <|end|>', () => {
    const out = applyTemplate(t, 'sys', [], 'my question')
    expect(out).toContain('<|user|>\nmy question<|end|>')
  })

  it('ends with <|assistant|> generation prompt', () => {
    const out = applyTemplate(t, 'sys', [], 'user')
    expect(out.trimEnd()).toMatch(/<\|assistant\|>\s*$/)
  })

  it('includes history with correct role markers', () => {
    const history = [
      { role: 'user' as const, content: 'q1' },
      { role: 'assistant' as const, content: 'a1' },
    ]
    const out = applyTemplate(t, 'sys', history, 'q2')
    expect(out).toContain('<|user|>\nq1<|end|>')
    expect(out).toContain('<|assistant|>\na1<|end|>')
  })
})

// ─── applyTemplate — content integrity across all templates ──────────────────

describe('applyTemplate — content integrity', () => {
  const templates: ChatTemplate[] = ['llama3', 'chatml', 'deepseek-r1', 'gemma3', 'phi3']

  for (const t of templates) {
    it(`[${t}] preserves system and user content`, () => {
      const out = applyTemplate(t, 'SYS_CONTENT', [], 'USER_CONTENT')
      expect(out).toContain('SYS_CONTENT')
      expect(out).toContain('USER_CONTENT')
    })

    it(`[${t}] works with empty history`, () => {
      expect(() => applyTemplate(t, 'sys', [], 'user')).not.toThrow()
    })

    it(`[${t}] works with multi-turn history`, () => {
      const history = [
        { role: 'user' as const, content: 'turn1' },
        { role: 'assistant' as const, content: 'reply1' },
        { role: 'user' as const, content: 'turn2' },
        { role: 'assistant' as const, content: 'reply2' },
      ]
      const out = applyTemplate(t, 'sys', history, 'final')
      expect(out).toContain('turn1')
      expect(out).toContain('reply1')
      expect(out).toContain('final')
    })

    it(`[${t}] system content appears before user content`, () => {
      const out = applyTemplate(t, 'SYSTEM_FIRST', [], 'USER_SECOND')
      expect(out.indexOf('SYSTEM_FIRST')).toBeLessThan(out.indexOf('USER_SECOND'))
    })
  }
})

// ─── per-model round-trip simulation ─────────────────────────────────────────
// Simulates the full send/receive cycle: format prompt → verify structure →
// simulate model output → verify response handling

describe('per-model send/receive simulation', () => {
  const SYSTEM = 'You are a helpful coding assistant.'
  const USER = 'What does the function do?'

  const cases: { model: string; template: ChatTemplate; responseMarker: string; simulatedResponse: string }[] = [
    {
      model:    'llama-3.2-1b-q4',
      template: 'llama3',
      responseMarker: '<|start_header_id|>assistant<|end_header_id|>',
      simulatedResponse: 'The function processes user input.',
    },
    {
      model:    'smollm2-1.7b-q8',
      template: 'llama3',
      responseMarker: '<|start_header_id|>assistant<|end_header_id|>',
      simulatedResponse: 'It handles data validation.',
    },
    {
      model:    'qwen-2.5-1.5b-q8',
      template: 'chatml',
      responseMarker: '<|im_start|>assistant',
      simulatedResponse: 'The function validates inputs.',
    },
    {
      model:    'qwen-2.5-3b-q4',
      template: 'chatml',
      responseMarker: '<|im_start|>assistant',
      simulatedResponse: 'Validates and transforms data.',
    },
    {
      model:    'deepseek-r1-1.5b-q8',
      template: 'deepseek-r1',
      responseMarker: '<｜Assistant｜>',
      simulatedResponse: '<think>\nLet me think about this.\n</think>\nThe function parses tokens.',
    },
    {
      model:    'gemma-3-1b-q8',
      template: 'gemma3',
      responseMarker: '<start_of_turn>model',
      simulatedResponse: 'It manages state transitions.',
    },
    {
      model:    'phi-4-mini-q4',
      template: 'phi3',
      responseMarker: '<|assistant|>',
      simulatedResponse: 'The function handles authentication.',
    },
  ]

  for (const { model, template, responseMarker, simulatedResponse } of cases) {
    describe(`model: ${model}`, () => {
      it('detectTemplate returns the correct template', () => {
        expect(detectTemplate(model)).toBe(template)
      })

      it('formatted prompt contains the assistant generation marker', () => {
        const prompt = applyTemplate(template, SYSTEM, [], USER)
        expect(prompt).toContain(responseMarker)
      })

      it('formatted prompt contains system and user content', () => {
        const prompt = applyTemplate(template, SYSTEM, [], USER)
        expect(prompt).toContain(SYSTEM)
        expect(prompt).toContain(USER)
      })

      it('formatted prompt does not duplicate content', () => {
        const prompt = applyTemplate(template, SYSTEM, [], USER)
        const sysCount = (prompt.match(/You are a helpful coding assistant\./g) || []).length
        const userCount = (prompt.match(/What does the function do\?/g) || []).length
        expect(sysCount).toBe(1)
        expect(userCount).toBe(1)
      })

      it('simulated response is usable after stripping thinking tokens', () => {
        const cleaned = stripThinkingTokens(simulatedResponse)
        // For deepseek-r1 the thinking block should be removed
        expect(cleaned).not.toContain('<think>')
        expect(cleaned).not.toContain('</think>')
        // The actual answer must survive
        expect(cleaned.length).toBeGreaterThan(0)
      })
    })
  }
})

// ─── stripThinkingTokens ──────────────────────────────────────────────────────

describe('stripThinkingTokens', () => {
  it('removes a single <think>...</think> block', () => {
    const input = '<think>\nsome reasoning here\n</think>\nActual answer.'
    expect(stripThinkingTokens(input)).toBe('Actual answer.')
  })

  it('returns text unchanged when there are no think tags', () => {
    const input = 'Direct answer without any thinking.'
    expect(stripThinkingTokens(input)).toBe(input)
  })

  it('removes multiple <think>...</think> blocks', () => {
    const input = '<think>block1</think>\nmiddle<think>block2</think>\nend'
    const result = stripThinkingTokens(input)
    expect(result).not.toContain('<think>')
    expect(result).not.toContain('block1')
    expect(result).not.toContain('block2')
    expect(result).toContain('middle')
    expect(result).toContain('end')
  })

  it('handles think block spanning multiple lines', () => {
    const input = '<think>\nline 1\nline 2\nline 3\n</think>\nFinal.'
    expect(stripThinkingTokens(input)).toBe('Final.')
  })

  it('returns empty string when the entire text is a think block', () => {
    const input = '<think>everything is thinking</think>'
    expect(stripThinkingTokens(input)).toBe('')
  })

  it('trims leading/trailing whitespace from result', () => {
    const input = '<think>reason</think>  \n  Answer here.  \n'
    expect(stripThinkingTokens(input)).toBe('Answer here.')
  })

  it('does not strip unclosed think tags', () => {
    const input = '<think>unclosed reasoning\nAnswer.'
    expect(stripThinkingTokens(input)).toBe(input)
  })
})
