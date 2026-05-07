import * as fs from 'fs/promises'
import * as fsSync from 'fs'
import * as path from 'path'
import { llmEmbed, retrievalSearch, isNativeAvailable, scanProject } from '../../../../infrastructure/adapters/bridge.js'
import { KnowledgeRetriever } from '../../knowledge-retriever.js'
import { FixEngine } from '../../../development/fix/index.js'
import type { EngineCtx } from '../context.js'
import { ROUTER_SYSTEM, ROUTER_USER } from './prompts.js'
import type { EngineBrain } from './brain.js'

/**
 * ContextAssembler — Responsible for gathering relevant project context.
 * Uses Knowledge Map routing, Vector Search, and Proactive Auditing.
 */
export class ContextAssembler {
  private fixEngine: FixEngine
  private retriever: KnowledgeRetriever

  constructor(private ctx: EngineCtx, fixEngineOverride?: FixEngine) {
    this.retriever = new KnowledgeRetriever(ctx.logger)
    this.fixEngine = fixEngineOverride ?? new FixEngine(ctx.logger, ctx.config, ctx.projectRoot, this.retriever)
  }
  /**
   * Assembles the full context block for a given question.
   */
  async assemble(question: string, brain: EngineBrain): Promise<string> {
    let filesMap = ''
    let filesList: string[] = []

    if (isNativeAvailable()) {
      const dirs = this.ctx.config.knowledge?.dirs ?? []
      const result = await scanProject(dirs)
      filesMap = result.map
      filesList = result.files
    } else {
      filesMap = this.ctx.incrementalIndex.getFilesMap(this.ctx.projectRoot)
      filesList = filesMap.split('\n')
    }

    const relevantPaths = await this.detectRelevantPaths(filesMap, question, brain)
    
    let context = '## RELEVANT CONTEXT (KNOWLEDGE MAP)\n\n'
    const isAuditRequest = /audit|scan|scanear|analis|bug|error|erro|corrig|fix/i.test(question)

    if (relevantPaths.length > 0) {
      this.ctx.logger.debug?.(`ContextAssembler: Processing ${relevantPaths.length} identified paths`)
      for (const relPath of relevantPaths) {
        context += await this.processPath(relPath, filesList.join('\n'), isAuditRequest)
      }
    } else {
      context += await this.fallbackToVectorSearch(question)
    }

    return context
  }

  private async processPath(relPath: string, filesMap: string, audit: boolean): Promise<string> {
    try {
      const absPath = this.resolvePath(relPath, filesMap)
      if (!absPath) return ''

      const raw = await fs.readFile(absPath, 'utf8')
      // Cap at 8 000 chars to avoid filling the entire LLM context window with one file.
      const content = raw.length > 8_000 ? raw.slice(0, 8_000) + '\n// ... (truncated)' : raw
      let block = `**File: ${relPath}**\n\`\`\`\n${content}\n\`\`\`\n\n`

      if (audit) {
        block += await this.runProactiveAudit(absPath)
      }
      return block
    } catch (e) {
      this.ctx.logger.warn?.(`ContextAssembler: Failed to process ${relPath}: ${e}`)
      return ''
    }
  }

  private async detectRelevantPaths(filesMap: string, question: string, brain: EngineBrain): Promise<string[]> {
    const routerUser = ROUTER_USER(filesMap, question)
    try {
      const result = await brain.infer(routerUser, undefined, 128, ROUTER_SYSTEM)

      // Use [\s\S] so the match works on both compact and pretty-printed arrays.
      const jsonMatch = result.match(/\[[\s\S]*?\]/)
      if (jsonMatch) {
        try {
          const parsed = JSON.parse(jsonMatch[0])
          if (Array.isArray(parsed)) {
            return (parsed as unknown[])
              .filter((p): p is string => typeof p === 'string')
              .slice(0, 5)
          }
        } catch { /* fall through to line-by-line */ }
      }

      return result.split('\n')
        .map(l => l.trim().replace(/^["']|["']$/g, '').replace(/[,;]+$/, ''))
        .filter(l => (l.includes('/') || l.includes('.')) && !l.includes(' '))
        .slice(0, 5)
    } catch (e) {
      this.ctx.logger.warn?.(`ContextAssembler: Routing failed: ${e}`)
      return []
    }
  }

  private async fallbackToVectorSearch(question: string): Promise<string> {
    this.ctx.logger.debug?.('ContextAssembler: Falling back to vector search...')
    try {
      const embedding = await llmEmbed(question)
      const searchResults = await retrievalSearch(embedding, 3)
      
      if (searchResults.documents.length === 0) return '(No relevant context found)\n\n'
      
      return searchResults.documents
        .map((doc, i) => `**Context Chunk ${i + 1}**\n\n${doc}\n\n---\n\n`)
        .join('')
    } catch (e) {
      this.ctx.logger.warn?.(`ContextAssembler: Vector search fallback failed: ${e}`)
      return '[UE-04000002] Knowledge base retrieval partially degraded.\n\n'
    }
  }

  private async runProactiveAudit(absPath: string): Promise<string> {
    const suggestion = await this.fixEngine.suggestFix({
      type: 'proactive-scan',
      severity: 'info',
      code: 'SCAN',
      message: 'Agentic audit request.',
      file: absPath,
      line: 0,
      column: 0,
      context: [],
      fullOutput: 'AGENTIC_AUDIT_TRIGGERED'
    } as any)

    if (suggestion && suggestion.confidence > 0.6) {
      return `**[SNATCHY AUDIT FINDING for ${path.basename(absPath)}]**\n` +
             `ISSUE: ${suggestion.explanation}\n` +
             `PROPOSED_FIX: ${suggestion.suggestedFix}\n` +
             `CODE_CHANGE:\n${suggestion.afterCode}\n\n`
    }
    return ''
  }

  private resolvePath(relPath: string, filesMap: string): string | null {
    let absPath = path.resolve(this.ctx.projectRoot, relPath)
    if (fsSync.existsSync(absPath)) return absPath

    // Use `=== relPath` for exact match and `'/' + relPath` as boundary guard so
    // that searching "user.ts" does not accidentally match "power-user.ts".
    const found = filesMap.split('\n').find(p => p === relPath || p.endsWith('/' + relPath))
    return found ? path.resolve(this.ctx.projectRoot, found) : null
  }
}
