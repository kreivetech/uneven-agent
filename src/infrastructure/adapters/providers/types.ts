export interface ProviderResponse {
  content: string
  tokensUsed: number
  model: string
  provider: string
}

export interface OpenAIResponse {
  choices: Array<{ message: { content: string } }>
  usage: { total_tokens: number }
  model: string
}

export interface ClaudeResponse {
  content: Array<{ type: string; text: string }>
  usage: { input_tokens: number; output_tokens: number }
  model: string
}

export interface GeminiCandidate {
  content: { parts: Array<{ text: string }> }
  finishReason?: string
  safetyRatings?: Array<{ category: string; probability: string }>
}

export interface GeminiResponse {
  candidates: GeminiCandidate[]
  usageMetadata?: { totalTokenCount: number }
  promptFeedback?: {
    safetyRatings?: Array<{ category: string; probability: string }>
  }
}

export interface OllamaResponse {
  response: string
  model: string
  eval_count?: number
  prompt_eval_count?: number
}

export interface OllamaChatResponse {
  message: { role: string; content: string }
  model: string
  eval_count?: number
  prompt_eval_count?: number
}

export type HistoryTurn = { role: 'user' | 'assistant'; content: string }
