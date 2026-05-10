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
    
    // Extract using new tag system
    const suggestionsRaw = extractPart(content, AI_MARKERS.TAG_SUGGESTIONS, /•/i) || content;
    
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
 * Helper to extract content between tags or fallback to legacy markers.
 */
function extractPart(text: string, tagRegex: RegExp, fallbackRegex: RegExp): string | null {
  const tagMatch = text.match(tagRegex);
  if (tagMatch && tagMatch[1]) return tagMatch[1].trim();

  const parts = text.split(fallbackRegex);
  if (parts.length > 1) {
    // For legacy, we take the part after the marker but before any other known marker/tag
    return parts[1].split(/VISUAL:|EXPLANATION:|REPORT:|<visuals>|<explanation>|<report>/i)[0].trim();
  }
  return null;
}

/**
 * Cleans SQL from markdown fences and leading "sql" strings.
 */
function cleanSQL(sql: string): string {
  let cleaned = sql.replace(/```sql\n?|```/gi, '').trim();
  if (cleaned.toLowerCase().startsWith('sql')) {
    cleaned = cleaned.substring(3).trim();
  }
  // Find the first real SQL keyword to discard any leading noise
  const startIndex = cleaned.search(/\b(SELECT|WITH|PRAGMA)\b/i);
  if (startIndex !== -1) return cleaned.slice(startIndex).trim();
  return cleaned;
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
    const { content } = await unifiedInfer(prompt, maxTokens, config, logger);
    const text = content.trim();

    // 1. Handle failure markers
    if (text.includes(AI_MARKERS.CANNOT_GENERATE)) {
      const reason = text.split(AI_MARKERS.CANNOT_GENERATE)[1]?.split('<')[0].trim() || 'Could not generate query';
      return createEmptyResponse(reason);
    }
    if (text.includes(AI_MARKERS.SECURITY_BLOCKED)) {
      return createEmptyResponse('Request blocked by security policy');
    }

    // 2. Robust Extraction
    let sqlRaw = extractPart(text, AI_MARKERS.TAG_SQL, AI_MARKERS.SQL_FENCE);
    // Absolute fallback: if no tags/fences, just take everything before the first visual/explanation marker
    if (!sqlRaw) {
      sqlRaw = text.split(/VISUAL:|EXPLANATION:|REPORT:|<visuals>|<explanation>|<report>/i)[0].trim();
    }
    const sql = cleanSQL(sqlRaw || '');

    const visualsRaw = extractPart(text, AI_MARKERS.TAG_VISUALS, AI_MARKERS.VISUAL_SPLIT);
    const explanation = extractPart(text, AI_MARKERS.TAG_EXPLANATION, AI_MARKERS.EXPLANATION_SPLIT) || 'Query generated from schema';
    const executiveReport = extractPart(text, AI_MARKERS.TAG_REPORT, AI_MARKERS.REPORT_SPLIT) || '';

    // 3. Parse Visual Suggestions
    let visualSuggestions: any = undefined;
    if (visualsRaw) {
      const titleMatch = visualsRaw.match(/title=<(.*?)>/i) || visualsRaw.match(/title=(.*?)(?=\s*\||$)/i);
      const layoutMatch = visualsRaw.match(/layout=(\[[\s\S]*?\])/i) || visualsRaw.match(/layout=<(.*?)>/i);
      const colorsMatch = visualsRaw.match(/colors=<(.*?)>/i) || visualsRaw.match(/colors=(.*?)(?=\s*\||$)/i);

      const colors = colorsMatch?.[1] ? colorsMatch[1].split(',').map(c => c.trim()) : undefined;
      const layoutStr = layoutMatch?.[1] || '';
      const layout: any[] = [];

      if (layoutStr && layoutStr.trim().startsWith('[')) {
        try {
          const parsed = JSON.parse(layoutStr);
          if (Array.isArray(parsed)) layout.push(...parsed);
        } catch (e) {}
      }

      visualSuggestions = {
        title: titleMatch?.[1] || 'Strategic Analysis',
        layout: layout.length > 0 ? layout : undefined,
        colors
      };
    }

    return { sql, explanation, executiveReport, cannotGenerate: false, visualSuggestions };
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
    const { content } = await unifiedInfer(prompt, maxTokens, config, logger)
    
    const text = content.trim()
    
    // Robust extraction for theme config using visuals tag
    const visualText = extractPart(text, AI_MARKERS.TAG_VISUALS, AI_MARKERS.VISUAL_SPLIT) || text;
    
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
