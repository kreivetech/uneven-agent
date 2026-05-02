export type ChatTemplate = 'llama3' | 'chatml' | 'deepseek-r1' | 'gemma3' | 'phi3'

export function detectTemplate(modelId: string): ChatTemplate {
  const id = modelId.toLowerCase()
  if (id.startsWith('deepseek')) return 'deepseek-r1'
  if (id.startsWith('llama') || id.startsWith('smollm')) return 'llama3'
  if (id.startsWith('qwen')) return 'chatml'
  if (id.startsWith('gemma')) return 'gemma3'
  if (id.startsWith('phi')) return 'phi3'
  return 'llama3'
}

export interface ChatTurn {
  role: 'user' | 'assistant'
  content: string
}

export function applyTemplate(
  template: ChatTemplate,
  system: string,
  history: ChatTurn[],
  user: string,
): string {
  switch (template) {
    case 'llama3': {
      let prompt = `<|begin_of_text|><|start_header_id|>system<|end_header_id|>\n\n${system}<|eot_id|>`
      for (const turn of history) {
        prompt += `<|start_header_id|>${turn.role}<|end_header_id|>\n\n${turn.content}<|eot_id|>`
      }
      prompt += `<|start_header_id|>user<|end_header_id|>\n\n${user}<|eot_id|><|start_header_id|>assistant<|end_header_id|>\n\n`
      return prompt
    }

    case 'chatml': {
      let prompt = `<|im_start|>system\n${system}<|im_end|>\n`
      for (const turn of history) {
        prompt += `<|im_start|>${turn.role}\n${turn.content}<|im_end|>\n`
      }
      prompt += `<|im_start|>user\n${user}<|im_end|>\n<|im_start|>assistant\n`
      return prompt
    }

    case 'deepseek-r1': {
      // DeepSeek-R1 uses its own special tokens (Unicode full-width vertical bars)
      // System message goes before the first User marker (no dedicated system role)
      let prompt = `<｜begin▁of▁sentence｜>${system}\n`
      for (const turn of history) {
        if (turn.role === 'user') {
          prompt += `<｜User｜>${turn.content}\n`
        } else {
          prompt += `<｜Assistant｜>${turn.content}<｜end▁of▁sentence｜>\n`
        }
      }
      prompt += `<｜User｜>${user}\n<｜Assistant｜>`
      return prompt
    }

    case 'gemma3': {
      // Gemma 3 has no system role — system message goes inside the first user turn
      let prompt = `<start_of_turn>user\n${system}\n\n`
      // First user turn already opened; if there's history, close it and add alternating turns
      if (history.length > 0) {
        prompt += `<end_of_turn>\n`
        for (const turn of history) {
          const role = turn.role === 'user' ? 'user' : 'model'
          prompt += `<start_of_turn>${role}\n${turn.content}<end_of_turn>\n`
        }
        prompt += `<start_of_turn>user\n${user}<end_of_turn>\n<start_of_turn>model\n`
      } else {
        prompt += `${user}<end_of_turn>\n<start_of_turn>model\n`
      }
      return prompt
    }

    case 'phi3': {
      let prompt = `<|system|>\n${system}<|end|>\n`
      for (const turn of history) {
        if (turn.role === 'user') {
          prompt += `<|user|>\n${turn.content}<|end|>\n`
        } else {
          prompt += `<|assistant|>\n${turn.content}<|end|>\n`
        }
      }
      prompt += `<|user|>\n${user}<|end|>\n<|assistant|>\n`
      return prompt
    }
  }
}

export function stripThinkingTokens(text: string): string {
  return text.replace(/<think>[\s\S]*?<\/think>\s*/g, '').trim()
}
