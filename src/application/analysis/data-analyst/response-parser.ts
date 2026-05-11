import { GeneratedQuery } from '../../../interfaces/data-analyst.js'
import { AI_MARKERS } from '../../../utils/ai-prompts.js'
import { humanize } from '../../../utils/dashboard-helpers.js'

/**
 * Normalizes LLM responses from both Cloud (JSON) and Local (Text) 
 * into a structured GeneratedQuery object.
 */
export class ResponseParser {
  /**
   * Parse a raw LLM response string.
   */
  static parse(content: string): GeneratedQuery {
    const text = content.trim()

    // 1. Try JSON parsing first (Cloud Native Mode)
    if (text.startsWith('{')) {
      try {
        const json = JSON.parse(text)
        return this.fromJSON(json)
      } catch {
        // Fallback to text parsing if JSON is malformed
      }
    }

    // 2. Text Parsing (Fallback / Local / Snatchy)
    return this.fromText(text)
  }

  private static fromJSON(json: any): GeneratedQuery {
    return {
      sql: json.sql || '',
      explanation: json.explanation || '',
      executiveReport: json.executiveReport || json.report,
      cannotGenerate: !!json.cannotGenerate || !!json.error,
      visualSuggestions: json.visualSuggestions || json.visuals || undefined,
    }
  }

  private static fromText(text: string): GeneratedQuery {
    // Check for status markers
    if (text.includes(AI_MARKERS.CANNOT_GENERATE)) {
      const reason = text.replace(AI_MARKERS.CANNOT_GENERATE, '').trim() || 'LLM could not generate a query'
      return { sql: '', explanation: reason, cannotGenerate: true }
    }

    if (text.includes(AI_MARKERS.SECURITY_BLOCKED)) {
      return { sql: '', explanation: 'Request blocked by security policy', cannotGenerate: true }
    }

    // Split parts using markers
    const [mainPart, ...reportParts] = text.split(AI_MARKERS.REPORT_SPLIT)
    const executiveReport = reportParts.join(' ').trim()

    const [sqlAndVisuals, ...expParts] = mainPart.split(AI_MARKERS.EXPLANATION_SPLIT)
    const explanation = expParts.join(' ').trim() || 'Query generated from schema context'

    const [sqlPart, ...visualParts] = sqlAndVisuals.split(AI_MARKERS.VISUAL_SPLIT)

    // Clean SQL
    let sql = sqlPart.replace(AI_MARKERS.SQL_FENCE, '').trim()
    const startIndex = sql.search(/\b(SELECT|WITH|PRAGMA)\b/i)
    if (startIndex !== -1) sql = sql.slice(startIndex).trim()

    // Parse Visuals (Legacy format title=<...> | layout=<...>)
    const visualSuggestions = this.parseVisualText(visualParts.join(' ').trim())

    return {
      sql,
      explanation,
      executiveReport,
      cannotGenerate: false,
      visualSuggestions
    }
  }

  /**
   * Specifically for extracting visual theme/layout from a style prompt.
   */
  static extractTheme(content: string): any {
    const text = content.trim()
    
    // 1. JSON Mode
    if (text.startsWith('{')) {
      try {
        const json = JSON.parse(text)
        return {
          title: json.title,
          themeMode: json.themeMode || json.theme,
          layout: json.layout,
          colors: json.colors
        }
      } catch { /* ignore */ }
    }

    // 2. Text Mode
    const visualParts = text.split(AI_MARKERS.VISUAL_SPLIT).slice(1)
    if (visualParts.length === 0 && text.includes('colors=')) {
      visualParts.push(text)
    }
    const visualText = visualParts.join(' ').trim()
    
    if (!visualText) return null
    return this.parseVisualText(visualText)
  }

  private static parseVisualText(visualText: string): any {
    if (!visualText) return undefined

    const titleMatch = visualText.match(/title=<(.*?)>/i) || visualText.match(/title=(.*?)(?=\s*\||$)/i)
    const themeMatch = visualText.match(/theme=<(.*?)>/i) || visualText.match(/theme=(.*?)(?=\s*\||$)/i)
    const layoutMatch = visualText.match(/layout=(\[[\s\S]*?\])/i) || visualText.match(/layout=<(.*?)>/i)
    const colorsMatch = visualText.match(/colors=<(.*?)>/i) || visualText.match(/colors=(.*?)(?=\s*\||$)/i)

    const colors = colorsMatch?.[1] ? colorsMatch[1].split(',').map(c => c.trim()) : undefined
    const themeModeRaw = themeMatch?.[1] ? themeMatch[1].trim().toLowerCase() : undefined
    const themeMode = themeModeRaw === 'light' || themeModeRaw === 'dark' ? themeModeRaw : undefined
    
    const layoutStr = layoutMatch?.[1] || ''
    const layout: any[] = []

    if (layoutStr) {
      if (layoutStr.trim().startsWith('[')) {
        try {
          const parsed = JSON.parse(layoutStr)
          if (Array.isArray(parsed)) layout.push(...parsed)
        } catch { /* ignore */ }
      }

      if (layout.length === 0) {
        // Legacy "chart:bar:dept:salary" format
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

    return {
      title: titleMatch?.[1] || 'Strategic Analysis',
      themeMode,
      layout: layout.length > 0 ? layout : undefined,
      colors
    }
  }
}
