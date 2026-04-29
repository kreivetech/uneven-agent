import { llmInfer, isNativeAvailable } from '../../../infrastructure/index.js'
import { TableSchema, DbType, GeneratedQuery } from '../../../interfaces/data-analyst.js'
import { GENERATE_TABLE_LIMIT } from './constants.js'
import { 
  buildAnalysisPrompt, 
  buildSQLGenPrompt, 
  AI_MARKERS 
} from '../../../utils/ai-prompts.js'

export { isNativeAvailable }

/**
 * Ask the LLM to propose 5 analysis ideas grounded in the current schema.
 */
export async function suggestAnalyses(schema: TableSchema[]): Promise<string[]> {
  if (!isNativeAvailable() || schema.length === 0) return []

  const schemaText = schema
    .slice(0, 20) 
    .map(t => `  ${t.name}(${t.columns.map(c => c.name).join(', ')})`)
    .join('\n')

  try {
    const response = await llmInfer(buildAnalysisPrompt(schemaText), 200)
    return response.content
      .split('\n')
      .map(l => l.replace(/^[•\-\d.]+\s*/, '').trim())
      .filter(l => l.length > 10)
      .slice(0, 5)
  } catch {
    return []
  }
}

/**
 * Ask the local LLM to generate a SELECT query.
 */
export async function generateSQL(
  userRequest: string,
  schema: TableSchema[],
  dbType: DbType | null,
  promptRules: string
): Promise<GeneratedQuery> {
  if (!isNativeAvailable() || schema.length === 0) {
    return createEmptyResponse('LLM not available or schema not loaded')
  }

  const schemaText = formatSchemaForAI(schema)
  
  try {
    const prompt = buildSQLGenPrompt(dbType, schemaText, userRequest, promptRules)
    const { content } = await llmInfer(prompt, 300)
    const text = content.trim()

    // 1. Handle special status markers
    if (text.includes(AI_MARKERS.CANNOT_GENERATE)) {
      return createEmptyResponse('LLM could not generate a query for this request and schema')
    }

    if (text.includes(AI_MARKERS.SECURITY_BLOCKED)) {
      return createEmptyResponse('Request blocked by security policy — it would require access to sensitive data')
    }

    // 2. Parse SQL and Explanation
    const [sqlPart, ...rest] = text.split(AI_MARKERS.EXPLANATION_SPLIT)
    const sql = sqlPart.replace(AI_MARKERS.SQL_FENCE, '').trim()
    const explanation = rest.join('').trim() || 'Query generated from schema context'

    return { sql, explanation, cannotGenerate: false }
  } catch (err) {
    return createEmptyResponse(err instanceof Error ? err.message : String(err))
  }
}

/**
 * Helper to format schema tables and columns for the AI prompt
 */
function formatSchemaForAI(schema: TableSchema[]): string {
  return schema
    .slice(0, GENERATE_TABLE_LIMIT)
    .map(t => {
      const cols = t.columns.map(c => `    ${c.name} ${c.type}${c.nullable ? '' : ' NOT NULL'}`).join(',\n')
      return `  Table: ${t.name}${t.rowCount != null ? ` (~${t.rowCount} rows)` : ''}\n${cols}`
    })
    .join('\n\n')
}

/**
 * Helper to create a standardized "cannot generate" response
 */
function createEmptyResponse(explanation: string): GeneratedQuery {
  return { sql: '', explanation, cannotGenerate: true }
}
