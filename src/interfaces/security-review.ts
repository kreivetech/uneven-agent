import { SecurityFinding } from './common.js'

/**
 * Security Review Interfaces — for findings audited by LLM.
 */

export interface ReviewedFinding extends SecurityFinding {
  llmVerdict?: 'confirmed' | 'false_positive' | 'uncertain'
  llmNote?: string
}

export interface ReviewVerdict {
  verdict: ReviewedFinding['llmVerdict']
  note: string
}
