/**
 * Main Timoro orchestrator engine
 *
 * Coordinates all components: LLM, knowledge base, watchers, pentester
 */

import { EventEmitter } from 'events'
import { TimoroConfig, TimoroEvent, TimoroEventHandler, EventType } from '../../types'
import {
  initNativeEngine,
  getNativeVersion,
  isNativeAvailable,
  initLlmEngine,
  llmEmbed,
  llmInfer,
  retrievalSearch,
  storeDocument,
  flushVectorStore,
  externalInfer,
} from './bridge'
import { Logger } from './logger'
import { chunkDocument } from './chunker'
import { DatabaseLoader } from './db-loader'
import { WebScraper } from './web-scraper'
import { ProcessWatcher } from './process-watcher'
import { FixEngine } from './fix-engine'
import { SecurityAnalyzer } from './security-analyzer'
import { ExternalProviders } from './external-providers'

export class Timoro extends EventEmitter {
  private config: TimoroConfig
  private logger: Logger
  private initialized: boolean = false
  private running: boolean = false

  constructor(config: TimoroConfig) {
    super()
    this.config = config
    this.logger = new Logger(config.log?.path || './.timoro/log.md')
  }

  /**
   * Initialize Timoro engine and load knowledge base
   */
  async init(): Promise<void> {
    if (this.initialized) {
      throw new Error('Timoro already initialized')
    }

    try {
      this.logger.info('Initializing Timoro engine...')
      this.logger.info(`Native binding available: ${isNativeAvailable()}`)
      this.logger.info(`Engine version: ${getNativeVersion()}`)

      if (isNativeAvailable()) {
        await initNativeEngine(this.config)
        // Always initialize vector store; local model init may warn if model not found
        await initLlmEngine()
      }

      this.logger.info('Timoro engine initialized successfully')
      this.initialized = true
      this.emitEvent('info', { version: getNativeVersion() })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      this.logger.error(`Initialization failed: ${message}`)
      throw error
    }
  }

  /**
   * Index all knowledge sources
   */
  async index(): Promise<void> {
    if (!this.initialized) {
      throw new Error('Timoro not initialized')
    }

    try {
      this.logger.info('=== KNOWLEDGE BASE INDEXING ===')

      if (!isNativeAvailable()) {
        throw new Error('Native binding not available')
      }

      const dirs = this.config.knowledge?.dirs || []
      const files = this.config.knowledge?.files || []
      const urls = this.config.knowledge?.urls || []
      const dbConfig = this.config.knowledge?.db

      let totalFiles = 0
      let totalChunks = 0
      let totalEmbeddings = 0

      // Phase 2A: Index files from directories
      if (dirs.length > 0) {
        this.logger.info(`Files: Scanning ${dirs.length} directories`)

        for (const dir of dirs) {
          try {
            const fileList = await this.getFilesRecursive(dir)
            this.logger.debug(`Files: Found ${fileList.length} files in ${dir}`)
            totalFiles += fileList.length

            // Read, chunk, and embed each file
            for (const filePath of fileList) {
              try {
                const content = await this.readFile(filePath)
                const ext = filePath.split('.').pop() || 'txt'
                const docId = `file_${this.hashPath(filePath)}`

                // Chunk the file
                const chunks = chunkDocument(content, docId, ext, {
                  path: filePath,
                  source: 'file',
                })

                this.logger.debug(`Files: ${filePath} -> ${chunks.length} chunks`)
                totalChunks += chunks.length

                // Generate embeddings and store each chunk
                for (const chunk of chunks) {
                  try {
                    const embedding = await llmEmbed(chunk.content)
                    await storeDocument(chunk.id, filePath, chunk.content, 'file', embedding)
                    totalEmbeddings++
                  } catch (error) {
                    this.logger.warning(`Files: Embedding error for ${filePath}: ${error}`)
                  }
                }
              } catch (error) {
                this.logger.warning(`Files: Error processing ${filePath}: ${error}`)
              }
            }
          } catch (error) {
            this.logger.warning(`Files: Error scanning ${dir}: ${error}`)
          }
        }
      }

      // Phase 2B: Index specific files
      if (files.length > 0) {
        this.logger.info(`Files: Indexing ${files.length} specific files`)

        for (const filePath of files) {
          try {
            const content = await this.readFile(filePath)
            const ext = filePath.split('.').pop() || 'txt'
            const docId = `file_${this.hashPath(filePath)}`

            const chunks = chunkDocument(content, docId, ext, {
              path: filePath,
              source: 'file',
            })

            totalChunks += chunks.length

            for (const chunk of chunks) {
              try {
                const embedding = await llmEmbed(chunk.content)
                await storeDocument(chunk.id, filePath, chunk.content, 'file', embedding)
                totalEmbeddings++
              } catch (error) {
                this.logger.warning(`Files: Embedding error: ${error}`)
              }
            }
          } catch (error) {
            this.logger.warning(`Files: Error loading ${filePath}: ${error}`)
          }
        }
      }

      // Phase 2C: Index database
      if (dbConfig?.url) {
        this.logger.info(`Database: Connecting to ${dbConfig.url.split('://')[0].toUpperCase()}`)

        const loader = new DatabaseLoader(dbConfig, this.logger)

        try {
          await loader.initialize()
          const dbDocs = await loader.loadDocuments(dbConfig.tables)

          totalChunks += dbDocs.length

          for (const doc of dbDocs) {
            try {
              const embedding = await llmEmbed(doc.content)
              await storeDocument(doc.id, doc.path, doc.content, 'database', embedding)
              totalEmbeddings++
            } catch (error) {
              this.logger.warning(`Database: Embedding error: ${error}`)
            }
          }

          await loader.close()
        } catch (error) {
          this.logger.warning(`Database: Error: ${error}`)
        }
      }

      // Phase 2D: Index web URLs
      if (urls.length > 0) {
        this.logger.info(`Web: Scraping ${urls.length} URLs`)

        const scraper = new WebScraper(this.logger)

        try {
          const webDocs = await scraper.fetchMultiple(urls)

          totalChunks += webDocs.length

          for (const doc of webDocs) {
            try {
              // Chunk web content into smaller pieces
              const chunks = chunkDocument(doc.content, doc.id, 'md', doc.metadata)

              for (const chunk of chunks) {
                try {
                  const embedding = await llmEmbed(chunk.content)
                  await storeDocument(chunk.id, doc.url, chunk.content, 'url', embedding)
                  totalEmbeddings++
                } catch (error) {
                  this.logger.warning(`Web: Embedding error: ${error}`)
                }
              }
            } catch (error) {
              this.logger.warning(`Web: Error processing ${doc.url}: ${error}`)
            }
          }
        } catch (error) {
          this.logger.warning(`Web: Error: ${error}`)
        }
      }

      // Flush all indexed documents to disk
      await flushVectorStore()

      // Summary
      this.emitEvent('indexed', {
        totalDocuments: totalFiles,
        totalChunks,
        totalEmbeddings,
        diskSize: 0,
      })

      this.logger.info(
        `=== INDEXING COMPLETE: ${totalFiles} files, ${totalChunks} chunks, ${totalEmbeddings} embeddings ===`
      )
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      this.logger.error(`Indexing failed: ${message}`)
      throw error
    }
  }

  /**
   * Recursively get all files from a directory
   */
  private async getFilesRecursive(dir: string): Promise<string[]> {
    const fs = await import('fs/promises')
    const path = await import('path')

    const files: string[] = []
    const entries = await fs.readdir(dir, { withFileTypes: true })

    for (const entry of entries) {
      // Skip node_modules and hidden directories
      if (entry.name.startsWith('.') || entry.name === 'node_modules') {
        continue
      }

      const fullPath = path.join(dir, entry.name)

      if (entry.isDirectory()) {
        files.push(...(await this.getFilesRecursive(fullPath)))
      } else {
        // Check if file is supported
        const ext = path.extname(entry.name).toLowerCase()
        if (this.isSupportedFile(ext)) {
          files.push(fullPath)
        }
      }
    }

    return files
  }

  /**
   * Check if file extension is supported
   */
  private isSupportedFile(ext: string): boolean {
    const supported = [
      '.ts',
      '.tsx',
      '.js',
      '.jsx',
      '.json',
      '.md',
      '.txt',
      '.yaml',
      '.yml',
      '.rs',
      '.py',
      '.go',
      '.java',
      '.cpp',
      '.c',
      '.toml',
    ]
    return supported.includes(ext)
  }

  /**
   * Ask a question to the knowledge base
   */
  async ask(question: string): Promise<string> {
    if (!this.initialized) {
      throw new Error('Timoro not initialized')
    }

    try {
      this.logger.info(`Question: ${question}`)

      if (!isNativeAvailable()) {
        throw new Error('Native binding not available')
      }

      // Step 1: Generate embedding for the question
      this.logger.debug('Generating question embedding...')
      const questionEmbedding = await llmEmbed(question)
      this.logger.debug(`Embedding generated: ${questionEmbedding.length} dimensions`)

      // Step 2: Search vector store for relevant documents
      this.logger.debug('Searching vector store...')
      const searchResults = await retrievalSearch(questionEmbedding, 5)
      this.logger.debug(`Found ${searchResults.documents.length} relevant documents`)

      // Step 3: Format context from search results
      let context = '## RELEVANT CONTEXT\n\n'
      if (searchResults.documents.length > 0) {
        searchResults.documents.forEach((doc, i) => {
          const relevance = (searchResults.scores[i] * 100).toFixed(1)
          context += `**Document ${i + 1} (Relevance: ${relevance}%)**\n\n`
          context += doc + '\n\n---\n\n'
        })
      } else {
        context += '(No relevant documents found in knowledge base)\n\n'
      }

      // Step 4: Format prompt with context and question
      const fullPrompt = `${context}\n\nQuestion: ${question}\n\nAnswer:`

      // Step 5: Run LLM inference (local or external provider)
      this.logger.debug('Running LLM inference...')
      const provider = this.config.brain?.provider || 'local'
      const model = this.config.brain?.model || 'llama3.2'
      const maxTokens = this.config.brain?.maxTokens || 512
      let response: string

      if (provider === 'local') {
        const result = await llmInfer(fullPrompt, maxTokens)
        response = result.content
      } else {
        const extProviders = new ExternalProviders(this.logger)
        const result = await extProviders.infer(fullPrompt, provider as any, model, maxTokens)
        response = result.content
      }

      this.logger.info(`Answer: ${response}`)
      this.emitEvent('info', {
        type: 'ask',
        question,
        docsFound: searchResults.documents.length,
        responseLength: response.length,
      })

      return response
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      this.logger.error(`Ask failed: ${message}`)
      throw error
    }
  }

  /**
   * Start terminal watcher and autonomous agent
   */
  async watch(): Promise<void> {
    if (!this.initialized) {
      throw new Error('Timoro not initialized')
    }

    if (this.running) {
      throw new Error('Timoro already running')
    }

    try {
      this.running = true
      const command = this.config.watch?.terminal || 'npm run dev'
      const autoFix = this.config.watch?.autoFix ?? true
      const confirmBeforeFix = this.config.watch?.confirmBeforeFix ?? true

      this.logger.info(`=== TERMINAL WATCHER STARTED ===`)
      this.logger.info(`Command: ${command}`)
      this.logger.info(`Auto-fix: ${autoFix}`)
      this.logger.info(`Confirm before fix: ${confirmBeforeFix}`)

      const watcher = new ProcessWatcher(
        { command, autoRestart: true, maxRestarts: 3 },
        this.logger
      )

      const fixEngine = new FixEngine(this.logger)
      let errorCount = 0

      // Handle process errors
      watcher.on('error', (event: any) => {
        if (event.data.errors && Array.isArray(event.data.errors)) {
          const errors = event.data.errors

          for (const error of errors) {
            errorCount++
            this.logger.warning(
              `Error #${errorCount}: ${error.file}:${error.line} - ${error.message}`
            )
            this.emitEvent('error-detected', error)

            // Try to suggest and apply fix
            if (autoFix) {
              this.handleErrorFix(error, fixEngine, confirmBeforeFix)
            }
          }
        }
      })

      // Handle process exit
      watcher.on('exit', (event: any) => {
        this.logger.info(`Process exited with code: ${event.data.code}`)

        if (event.data.code !== 0 && autoFix) {
          this.logger.warning(`Process failed. Error count: ${errorCount}`)
        }
      })

      // Start watching
      await watcher.start()

      // Keep running until stopped
      while (this.running) {
        await new Promise((resolve) => setTimeout(resolve, 1000))
      }

      await watcher.stop()
      this.logger.info(`=== TERMINAL WATCHER STOPPED ===`)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      this.logger.error(`Watch failed: ${message}`)
      throw error
    }
  }

  /**
   * Handle error fix suggestion and application
   */
  private async handleErrorFix(
    error: any,
    fixEngine: FixEngine,
    confirmBeforeFix: boolean
  ): Promise<void> {
    try {
      const suggestion = await fixEngine.suggestFix(error)

      if (!suggestion) {
        this.logger.debug(`No fix suggestion for: ${error.code}`)
        return
      }

      this.logger.info(
        `Fix suggestion (${(suggestion.confidence * 100).toFixed(0)}% confidence): ${suggestion.explanation}`
      )
      this.emitEvent('fix-applied', suggestion)

      // In production mode, skip auto-fix for safety
      if (this.config.watch?.autoFix === false) {
        this.logger.warning('Auto-fix disabled in configuration')
        return
      }

      // If confirmBeforeFix is true, we would need user interaction (not implemented in CLI yet)
      if (confirmBeforeFix && suggestion.confidence < 0.7) {
        this.logger.warning(`Fix confidence too low (${(suggestion.confidence * 100).toFixed(0)}%). Skipping.`)
        return
      }

      // Apply the fix
      const applied = await fixEngine.applyFix(suggestion, error.file)

      if (applied) {
        this.logger.info(`Fix applied successfully to ${error.file}`)
      }
    } catch (error) {
      this.logger.warning(`Error during fix attempt: ${error}`)
    }
  }

  /**
   * Stop all watchers and processes
   */
  async stop(): Promise<void> {
    this.running = false
    this.logger.info('Timoro stopped')
    this.emitEvent('info', { message: 'Timoro stopped' })
  }

  /**
   * Run security pentester analysis
   */
  async pentest(): Promise<void> {
    if (!this.initialized) {
      throw new Error('Timoro not initialized')
    }

    if (!this.config.pentester?.enabled) {
      this.logger.warning('Pentester not enabled')
      return
    }

    try {
      this.logger.info(`=== SECURITY PENTESTER ANALYSIS ===`)

      const mode = this.config.pentester.mode || 'static'
      const dirs = this.config.knowledge?.dirs || ['./src']

      this.logger.info(`Mode: ${mode}`)

      const analyzer = new SecurityAnalyzer(this.logger)
      const findings: any[] = []

      if (mode === 'static') {
        this.logger.info('Running static analysis (secrets, OWASP, dependencies, headers)')

        const [secrets, owasp, deps, headers] = await Promise.all([
          this.config.pentester?.static?.secrets !== false ? analyzer.scanSecrets(dirs) : [],
          this.config.pentester?.static?.owasp !== false ? analyzer.scanOWASP(dirs) : [],
          this.config.pentester?.static?.dependencies !== false ? analyzer.scanDependencies() : [],
          this.config.pentester?.static?.headers !== false ? analyzer.scanHeaders() : [],
        ])

        findings.push(...secrets, ...owasp, ...deps, ...headers)
      } else if (mode === 'active') {
        this.logger.info('Running active security testing')
        this.logger.warning('Active testing not yet implemented - use static mode')
      } else {
        this.logger.warning(`Unknown pentester mode: ${mode}`)
      }

      // Log findings
      if (findings.length > 0) {
        this.logger.info(`Found ${findings.length} security issues`)

        const critical = findings.filter(f => f.severity === 'critical').length
        const high = findings.filter(f => f.severity === 'high').length
        const medium = findings.filter(f => f.severity === 'medium').length

        if (critical > 0) {
          this.logger.error(`⚠️  CRITICAL: ${critical} critical vulnerabilities found`)
        }

        for (const finding of findings.slice(0, 10)) {
          this.logger.info(
            `[${finding.severity.toUpperCase()}] ${finding.type}: ${finding.message}`
          )
          this.emitEvent('pentest-finding', finding)
        }

        if (findings.length > 10) {
          this.logger.info(`... and ${findings.length - 10} more findings`)
        }
      } else {
        this.logger.info('✓ No security issues found')
      }

      this.logger.info(`=== SECURITY ANALYSIS COMPLETE ===`)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      this.logger.error(`Pentester failed: ${message}`)
      throw error
    }
  }

  /**
   * Emit typed event to listeners
   */
  private emitEvent(type: EventType, data: unknown): void {
    const event: TimoroEvent = {
      type,
      timestamp: new Date(),
      data,
    }
    this.emit(type, event)
  }

  /**
   * Register event handler
   */
  on(
    event: EventType | string,
    handler: TimoroEventHandler | ((...args: any[]) => void)
  ): this {
    return super.on(event, handler)
  }

  /**
   * Get current configuration
   */
  getConfig(): TimoroConfig {
    return this.config
  }

  /**
   * Get logger instance
   */
  getLogger(): Logger {
    return this.logger
  }

  /**
   * Check if initialized
   */
  isInitialized(): boolean {
    return this.initialized
  }

  /**
   * Check if running
   */
  isRunning(): boolean {
    return this.running
  }

  /**
   * Read file content
   */
  private async readFile(filePath: string): Promise<string> {
    const fs = await import('fs/promises')
    return fs.readFile(filePath, 'utf-8')
  }

  /**
   * Hash file path for document ID
   */
  private hashPath(path: string): string {
    let hash = 0
    for (let i = 0; i < path.length; i++) {
      const char = path.charCodeAt(i)
      hash = (hash << 5) - hash + char
      hash = hash & hash // Convert to 32bit integer
    }
    return Math.abs(hash).toString(16).substring(0, 8)
  }
}
