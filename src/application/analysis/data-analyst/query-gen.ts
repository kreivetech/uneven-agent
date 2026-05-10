import { llmInfer, isNativeAvailable, ExternalProviders } from '../../../infrastructure/index.js'
import { TableSchema, DbType, GeneratedQuery } from '../../../interfaces/data-analyst.js'
import { GENERATE_TABLE_LIMIT } from './constants.js'
import { 
  buildAnalysisPrompt, 
  buildSQLGenPrompt, 
  buildStyleExtractionPrompt,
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
    

    const maxTokens = config?.brain?.maxTokens || 1024
    const { content } = await unifiedInfer(prompt, maxTokens, config, logger)
    const text = content.trim()

    // 1. Handle special status markers
    if (text.includes(AI_MARKERS.CANNOT_GENERATE)) {
      const reason = text.replace(AI_MARKERS.CANNOT_GENERATE, '').trim() || 'LLM could not generate a query for this request and schema'
      return createEmptyResponse(reason)
    }

    if (text.includes(AI_MARKERS.SECURITY_BLOCKED)) {
      return createEmptyResponse('Request blocked by security policy — it would require access to sensitive data')
    }

    // 2. Parse SQL, Visuals, Explanation, and Report
    const [mainPart, ...reportParts] = text.split(AI_MARKERS.REPORT_SPLIT)
    const executiveReport = reportParts.join(' ').trim()

    const [sqlAndVisuals, ...expParts] = mainPart.split(AI_MARKERS.EXPLANATION_SPLIT)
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
      const titleMatch = visualText.match(/title=<(.*?)>/i) || visualText.match(/title=(.*?)(?=\s*\||$)/i)
      const layoutMatch = visualText.match(/layout=(\[[\s\S]*?\])/i) || visualText.match(/layout=<(.*?)>/i)
      const colorsMatch = visualText.match(/colors=<(.*?)>/i) || visualText.match(/colors=(.*?)(?=\s*\||$)/i)

      const colors = colorsMatch?.[1] ? colorsMatch[1].split(',').map(c => c.trim()) : undefined
      const layoutStr = layoutMatch?.[1] || ''
      const layout: any[] = []

      if (layoutStr) {
        if (layoutStr.trim().startsWith('[')) {
          try {
            const parsed = JSON.parse(layoutStr)
            if (Array.isArray(parsed)) layout.push(...parsed)
          } catch (e) { /* ignore parse error, fallback to legacy if possible */ }
        }

        if (layout.length === 0) {
          const parts = layoutStr.split(',').map(p => p.trim())
          for (const p of parts) {
            if (p.startsWith('kpi:')) {
              layout.push({ type: 'card', config: { metricCol: p.split(':')[1], colors, colSpan: 3 } })
            } else if (p.startsWith('chart:')) {
              const [_, type, label, value, size] = p.split(':')
              layout.push({ type: 'chart', config: { chartType: type, labelCol: label, valueCols: [value], colors, title: humanize(value), colSpan: size ? parseInt(size) : 6 } })
            } else if (p.startsWith('table')) {
              const size = p.split(':')[1]
              layout.push({ type: 'table', config: { title: 'Detailed Explorer', colSpan: size ? parseInt(size) : 12 } })
            }
          }
        }
      }

      visualSuggestions = {
        title: titleMatch?.[1] || 'Strategic Analysis',
        layout: layout.length > 0 ? layout : undefined,
        colors
      }
    }

    return { sql, explanation, executiveReport, cannotGenerate: false, visualSuggestions }
  } catch (err: any) {
    return createEmptyResponse(err.message || String(err))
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
    const { content } = await unifiedInfer(prompt, maxTokens, config, logger)
    
    const text = content.trim()
    const visualParts = text.split(AI_MARKERS.VISUAL_SPLIT).slice(1)
    if (visualParts.length === 0 && text.includes('colors=')) {
      visualParts.push(text)
    }
    const visualText = visualParts.join(' ').trim()
    
    if (visualText) {
      const titleMatch = visualText.match(/title=<(.*?)>/i) || visualText.match(/title=(.*?)(?=\s*\||$)/i)
      const themeMatch = visualText.match(/theme=<(.*?)>/i) || visualText.match(/theme=(.*?)(?=\s*\||$)/i)
      const layoutMatch = visualText.match(/layout=(\[[\s\S]*?\])/i) || visualText.match(/layout=<(.*?)>/i)
      const colorsMatch = visualText.match(/colors=<(.*?)>/i) || visualText.match(/colors=(.*?)(?=\s*\||$)/i)

      const colors = colorsMatch?.[1] ? colorsMatch[1].split(',').map(c => c.trim()) : undefined
      const themeMode = themeMatch?.[1] ? themeMatch[1].trim().toLowerCase() : undefined
      const layoutStr = layoutMatch?.[1] || ''
      const layout: any[] = []

      if (layoutStr) {
        if (layoutStr.trim().startsWith('[')) {
          try {
            const parsed = JSON.parse(layoutStr)
            if (Array.isArray(parsed)) layout.push(...parsed)
          } catch (e) { /* ignore parse error */ }
        }
      }

      return {
        title: titleMatch?.[1],
        themeMode: themeMode === 'light' || themeMode === 'dark' ? themeMode : undefined,
        layout: layout.length > 0 ? layout : undefined,
        colors
      }
    }
    } catch (err: any) {
      import('../../../infrastructure/utils/llm-error.js').then(({ sanitizeEngineError }) => {
        if (logger) logger.warn(`[ThemeExtraction] Error: ${sanitizeEngineError(err)}`)
      }).catch(() => {})
    }
  return null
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
