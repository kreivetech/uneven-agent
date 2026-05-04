import { llmInfer, isNativeAvailable, ExternalProviders } from '../../../infrastructure/index.js'
import { TableSchema, DbType, GeneratedQuery } from '../../../interfaces/data-analyst.js'
import { GENERATE_TABLE_LIMIT } from './constants.js'
import { 
  buildAnalysisPrompt, 
  buildSQLGenPrompt, 
  AI_MARKERS 
} from '../../../utils/ai-prompts.js'
import { humanize } from '../../../utils/dashboard-helpers.js'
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
    return content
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
  if (schema.length === 0) {
    return createEmptyResponse('Schema not loaded')
  }

  const schemaText = formatSchemaForAI(schema)
  
  try {
    const prompt = buildSQLGenPrompt(dbType, schemaText, userRequest, promptRules)
    const { content } = await unifiedInfer(prompt, 500, config, logger)
    const text = content.trim()

    // 1. Handle special status markers
    if (text.includes(AI_MARKERS.CANNOT_GENERATE)) {
      return createEmptyResponse('LLM could not generate a query for this request and schema')
    }

    if (text.includes(AI_MARKERS.SECURITY_BLOCKED)) {
      return createEmptyResponse('Request blocked by security policy — it would require access to sensitive data')
    }

    // 2. Parse SQL, Visuals, and Explanation
    const [sqlAndVisuals, ...expParts] = text.split(AI_MARKERS.EXPLANATION_SPLIT)
    const explanation = expParts.join(' ').trim() || 'Query generated from schema context'

    const [sqlPart, ...visualParts] = sqlAndVisuals.split(AI_MARKERS.VISUAL_SPLIT)
    
    // Aggressively clean SQL part: remove fences and find the first real keyword
    let sql = sqlPart.replace(AI_MARKERS.SQL_FENCE, '').trim()
    const startIndex = sql.search(/\b(SELECT|WITH|PRAGMA)\b/i)
    if (startIndex !== -1) sql = sql.slice(startIndex).trim()

    // Parse Visual Suggestions
    let visualSuggestions: any = undefined
    const visualText = visualParts.join(' ').trim()
    if (visualText) {
      const titleMatch = visualText.match(/title=<(.*?)>/i)
      const layoutMatch = visualText.match(/layout=<(.*?)>/i)
      const colorsMatch = visualText.match(/colors=<(.*?)>/i)

      const colors = colorsMatch?.[1] ? colorsMatch[1].split(',').map(c => c.trim()) : undefined
      const layoutStr = layoutMatch?.[1] || ''
      const layout: any[] = []

      if (layoutStr) {
        const parts = layoutStr.split(',').map(p => p.trim())
        for (const p of parts) {
          if (p.startsWith('kpi:')) {
            layout.push({ type: 'card', config: { metricCol: p.split(':')[1], colors } })
          } else if (p.startsWith('chart:')) {
            const [_, type, label, value] = p.split(':')
            layout.push({ type: 'chart', config: { chartType: type, labelCol: label, valueCols: [value], colors, title: humanize(value) } })
          } else if (p === 'table') {
            layout.push({ type: 'table', config: { title: 'Detailed Explorer' } })
          }
        }
      }

      visualSuggestions = {
        title: titleMatch?.[1] || 'Strategic Analysis',
        layout: layout.length > 0 ? layout : undefined,
        colors
      }
    }

    return { sql, explanation, cannotGenerate: false, visualSuggestions }
  } catch (err: any) {
    return createEmptyResponse(err.message || String(err))
  }
}

async function unifiedInfer(prompt: string, maxTokens: number, config?: any, logger?: Logger) {
  const provider = config?.brain?.provider || 'local'
  const model = config?.brain?.model || ''

  if (provider === 'local') {
    if (!isNativeAvailable()) throw new Error('Local model not found. Run `uneven init` to download it.')
    return await llmInfer(prompt, maxTokens)
  }

  if (!logger) throw new Error('Internal error: logger missing for external provider')
  const external = new ExternalProviders(logger)
  return await external.infer(prompt, provider as any, model, maxTokens)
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
