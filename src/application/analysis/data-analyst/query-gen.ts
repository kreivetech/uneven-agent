import { llmInfer, isNativeAvailable, ExternalProviders } from '../../../infrastructure/index.js'
import { TableSchema, DbType, GeneratedQuery } from '../../../interfaces/data-analyst.js'
import { GENERATE_TABLE_LIMIT } from './constants.js'
import { 
  buildAnalysisPrompt, 
  buildSQLGenPrompt, 
  buildStyleExtractionPrompt
} from '../../../utils/ai-prompts.js'
import { ResponseParser } from './response-parser.js'
import type { Logger } from '../../../infrastructure/io/logger/index.js'

/**
 * Ask the LLM to propose 5 analysis ideas grounded in the current schema.
 */
export async function suggestAnalyses(schema: TableSchema[], config?: any, logger?: Logger): Promise<string[]> {
  if (schema.length === 0) return []

  const schemaText = schema
    .slice(0, 20) 
    .map(t => `  ${t.name}(${t.columns.map(c => c.name).join(', ')})`)
    .join('\n')

  try {
    const prompt = buildAnalysisPrompt(schemaText)
    const { content } = await unifiedInfer(prompt, 200, config, logger)
    
    // Extract using new tag system
    const suggestionsRaw = content; // Extraction now handled by simple split or parser if needed
    
    return suggestionsRaw
      .split('\n')
      .map(l => l.replace(/^[•\-\d.]+\s*/, '').trim())
      .filter(l => l.length > 10)
      .slice(0, 5)
  } catch {
    return []
  }
}

/**
 * Ask the LLM to generate a SELECT query.
 */
export async function generateSQL(
  userRequest: string,
  schema: TableSchema[],
  dbType: DbType | null,
  promptRules: string,
  config?: any,
  logger?: Logger
): Promise<GeneratedQuery> {
  if (schema.length === 0) return createEmptyResponse('Schema not loaded');
  const schemaText = formatSchemaForAI(schema);
  
  try {
    const prompt = buildSQLGenPrompt(dbType, schemaText, userRequest, promptRules);
    const maxTokens = config?.brain?.maxTokens || 1024;
    const { content } = await unifiedInfer(prompt, maxTokens, config, logger, true);
    
    return ResponseParser.parse(content);
  } catch (err: any) {
    return createEmptyResponse(err.message || String(err));
  }
}

/**
 * Ask the LLM to extract visual theme configuration from user prompt.
 */
export async function extractThemeConfig(
  userStylePrompt: string,
  columns: string[],
  config?: any,
  logger?: Logger
): Promise<any> {
  try {
    const prompt = buildStyleExtractionPrompt(userStylePrompt, columns)
    const maxTokens = config?.brain?.maxTokens || 1024
    const { content } = await unifiedInfer(prompt, maxTokens, config, logger, true)
    
    return ResponseParser.extractTheme(content)
  } catch (err: any) {
    if (logger) {
      import('../../../infrastructure/utils/llm-error.js').then(({ sanitizeEngineError }) => {
        logger.warn(`[UE-05000001] [ThemeExtraction] Error: ${sanitizeEngineError(err)}`)
      }).catch(() => {})
    }
    return null
  }
}

export let totalTokensUsed = 0

export function resetTotalTokensUsed() {
  totalTokensUsed = 0
}

async function unifiedInfer(prompt: string, maxTokens: number, config?: any, logger?: Logger, jsonMode?: boolean) {
  const provider = config?.brain?.provider || 'local'
  const model = config?.brain?.model || ''

  if (provider === 'local') {
    if (!isNativeAvailable()) throw new Error('Local model not found. Run `uneven init` to download it.')
    const result = await llmInfer(prompt, maxTokens, undefined, 0.0, 1.1, 'analyze')
    totalTokensUsed += (result.tokens_used || 0)
    return result
  }

  if (!logger) throw new Error('[UE-01000002] Internal error: logger missing for external provider')
  const external = new ExternalProviders(logger)
  const result = await external.infer({
    prompt,
    provider: provider as any,
    model,
    maxTokens,
    jsonMode
  })
  totalTokensUsed += (result.tokensUsed || 0)
  return result
}

/**
 * Helper to format schema tables and columns for the AI prompt
 */
function formatSchemaForAI(schema: TableSchema[]): string {
  if (schema.length === 0) return 'No tables available'
  
  const tables = schema.slice(0, GENERATE_TABLE_LIMIT)
  const details = tables.map(t => {
    const cols = t.columns.map(c => `${c.name}`).join(',')
    const fksStr = t.foreignKeys?.length 
      ? ` | RELATIONSHIPS: ${t.foreignKeys.map(fk => `${fk.column}->${fk.referencedTable}.${fk.referencedColumn}`).join(', ')}`
      : ''
    const samplesStr = t.samples?.length 
      ? ` | SAMPLE: ${formatSamplesForAI(t.samples)}` 
      : ''
    return `${t.name}{${cols}}${fksStr}${samplesStr}`
  }).join('\n')

  return `CONTEXT (Tables & Relationships & Samples):\n${details}`
}

/**
 * Formats a single sample row as a compact string (col=val|col=val)
 */
function formatSamplesForAI(samples: any[]): string {
  if (!samples || samples.length === 0) return ''
  const first = samples[0]
  if (typeof first !== 'object' || first === null) return String(first)
  
  return Object.entries(first)
    .map(([k, v]) => {
      const val = typeof v === 'string' && v.length > 30 ? v.substring(0, 30) + '...' : v
      return `${k}=${val}`
    })
    .join('|')
}

/**
 * Helper to create a standardized "cannot generate" response
 */
function createEmptyResponse(explanation: string): GeneratedQuery {
  return { sql: '', explanation, cannotGenerate: true }
}
