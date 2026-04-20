/**
 * Main Uneven orchestrator engine
 *
 * Coordinates all components: LLM, knowledge base, watchers, pentester
 */

import { EventEmitter } from 'events'
import type { UnevenConfig, UnevenEvent, UnevenEventHandler, EventType } from '../../../types/index.js'
import {
  initNativeEngine,
  getNativeVersion,
  isNativeAvailable,
  initLlmEngine,
  unloadLocalModel,
  llmEmbed,
  llmBatchEmbed,
  llmInfer,
  llmInferStream,
  retrievalSearch,
  storeDocument,
  storeDocumentsBatch,
  flushVectorStore,
  externalInfer,
} from '../../infrastructure/adapters/bridge.js'
import * as path from 'path'
import * as fs from 'fs/promises'
import * as os from 'os'
import { Logger } from '../../infrastructure/io/logger/index.js'
import { chunkDocument } from '../../domain/services/chunker.js'
import { DatabaseLoader } from '../../infrastructure/io/db-loader.js'
import { WebScraper } from '../../infrastructure/io/web-scraper.js'
import { ProcessWatcher } from '../../infrastructure/io/process-watcher.js'
import { FileWatcher } from '../../infrastructure/io/file-watcher.js'
import { FixEngine, FixSuggestion } from '../development/fix-engine.js'
import type { PendingDiff } from '../../domain/entities/session.js'
import { SecurityAnalyzer } from '../analysis/security-analyzer.js'
import { ActiveScanner } from '../analysis/active-scanner.js'
import { PentestSecurityContext } from '../analysis/pentest-security-context.js'
import { LLMSecurityReviewer } from '../analysis/llm-security-reviewer.js'
import { SupplyChainAuditor } from '../analysis/supply-chain-auditor.js'
import { SBOMGenerator } from '../analysis/sbom-generator.js'
import { ExternalProviders } from '../../infrastructure/adapters/external-providers.js'
import { SessionManager } from '../../domain/entities/session.js'
import { IncrementalIndex } from './incremental-index.js'
import { KnowledgeRetriever } from './knowledge-retriever.js'
import { IndexPlanner, DEFAULT_MAX_FILE_BYTES, HARD_SKIP_BYTES, formatBytes } from '../../domain/services/index-planner.js'
import { SafetyGuard } from '../../domain/services/safety-guard.js'
import { HardwareDetector } from '../../domain/services/hardware-detector.js'
import { migrateLegacyStructure } from '../../infrastructure/utils/migration.js'

// ─── Module-level constants ───────────────────────────────────────────────────
// Defined once outside the class so getFilesRecursive and isSupportedFile
// never allocate a new array/set on every recursive call.

const IGNORED_DIRS = new Set([
  'node_modules', 'dist', 'build', 'target', 'bin', 'obj',
  'venv', 'env', '__pycache__', '.git', '.svn', '.hg', '.uneven',
  'tests', 'test', 'spec', 'mocks', '__tests__',
])

const SUPPORTED_EXTENSIONS = new Set([
  '.ts', '.tsx', '.js', '.jsx',
  '.json', '.md', '.txt', '.yaml', '.yml',
  '.rs', '.py', '.go', '.java', '.cpp', '.c', '.toml',
  '.xls', '.xlsx', '.csv', '.docx', '.pdf',
  '.cbl', '.cob', '.asm', '.s',
])

const IGNORED_EXTENSIONS = new Set(['.env', '.pem', '.key', '.crt', '.pfx', '.db-shm', '.db-wal'])

export class Uneven extends EventEmitter {
  private config: UnevenConfig
  private logger: Logger
  private session: SessionManager
  private incrementalIndex: IncrementalIndex
  private initialized: boolean = false
  private running: boolean = false
  /** Rate-limit: tracks file:line pairs with an in-progress fix attempt */
  private activeFixes: Set<string> = new Set()
  /** Timer to unload local model from RAM after inactivity */
  private unloadTimer: NodeJS.Timeout | null = null
  /** Tracking fix attempts per error key in current session to prevent loops */
  private sessionFixAttempts: Map<string, number> = new Map()
  /** Per-file fix queue: ensures fixes for the same file are serialized.
   *  Concurrent fixes on different lines of the same file would both read
   *  the original version and then overwrite each other's changes. */
  private fileFixQueue: Map<string, Promise<void>> = new Map()
  /** Debounce timers: 500ms delay before starting a fix attempt, giving the
   *  user a chance to fix the error first. */
  private debounceTimers: Map<string, NodeJS.Timeout> = new Map()
  private safetyGuard: SafetyGuard
  private hardwareDetector: HardwareDetector
  /** Resolves the watch() keep-alive promise when stop() is called */
  private stopSignal: (() => void) | null = null

  constructor(config: UnevenConfig) {
    super()
    this.config = config
    this.logger = new Logger(config.log?.path || './.uneven/logs/main.md')
    this.session = new SessionManager()
    this.incrementalIndex = new IncrementalIndex()
    this.safetyGuard = new SafetyGuard(this.logger)
    this.hardwareDetector = new HardwareDetector(this.logger)
  }

  /**
   * Initialize Uneven engine and load knowledge base
   */
  async init(): Promise<void> {
    if (this.initialized) {
      throw new Error('Uneven already initialized')
    }

    try {
      // 🚀 Clean up legacy structure before doing anything else
      await migrateLegacyStructure()

      this.logger.info('Initializing native engine...')
      const threads = this.config.brain?.local?.threads ?? 4
      await initNativeEngine(this.config, threads)

      this.logger.info('Engine initialized. Checking brain configuration...')
      this.logger.info(`Native binding available: ${isNativeAvailable()}`)
      this.logger.info(`Engine version: ${getNativeVersion()}`)

      const provider = this.config.brain?.provider ?? 'local'
      const model = this.config.brain?.model ?? 'llama3.2'

      if (isNativeAvailable()) {
        // 🚀 Hardware Acceleration: Detect GPU if using local brain
        if (provider === 'local') {
          const gpuInfo = await this.hardwareDetector.detectGPU()
          
          if (gpuInfo.detected) {
            // Apply recommendation if not manually set
            if (this.config.brain.local?.gpuLayers === undefined) {
              if (!this.config.brain.local) this.config.brain.local = {}
              this.config.brain.local.gpuLayers = gpuInfo.recommendation.gpuLayers
            }
            
            const layers = this.config.brain.local?.gpuLayers ?? 0
            this.logger.info(`Hardware: GPU Acceleration active (${gpuInfo.name}, ${layers} layers)`)
          } else {
            this.logger.info('Hardware: GPU not detected, using CPU only')
          }
        }

        // Pass provider so local model is only loaded when explicitly configured.
        // API providers (claude, openai, gemini, ollama) skip local model loading
        // and stay under 512 MB RAM — only the embeddings model is loaded.
        await initLlmEngine(provider, threads)
      }

      this.logger.info('Uneven engine initialized successfully')
      this.initialized = true

      // Create session snapshot
      this.session.create({
        mode: (this.config.watch?.autoFix === false || (this.config.watch as any)?.alertOnly)
          ? 'production' : 'development',
        autoFix: this.config.watch?.autoFix ?? true,
        confirmBeforeFix: (this.config.watch as any)?.confirmBeforeFix ?? false,
        alertOnly: (this.config.watch as any)?.alertOnly ?? false,
        brain: { provider, model },
        knowledge: {
          dirs: this.config.knowledge?.dirs ?? [],
          files: this.config.knowledge?.files ?? [],
          urls: this.config.knowledge?.urls ?? [],
        },
      })
      this.session.brainReady(provider, model)

      // Emit brain-ready event so CLI can display which brain is active
      this.emitEvent('brain-ready', {
        provider,
        model,
        mode: provider === 'local' ? 'offline' : 'api',
      })
      this.emitEvent('info', { version: getNativeVersion() })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      this.logger.error(`Initialization failed: ${message}`)
      throw error
    }
  }

  /**
   * Resets the inactivity timer for the local model.
   * If the timeout is reached, the model is unloaded from RAM to save resources.
   */
  private resetUnloadTimer(): void {
    if (this.unloadTimer) {
      clearTimeout(this.unloadTimer)
      this.unloadTimer = null
    }

    const provider = this.config.brain?.provider ?? 'local'
    if (provider !== 'local') return

    // Default 10 mins, 0 = never unload
    const timeoutMin = this.config.brain?.local?.unloadTimeout ?? 10
    if (timeoutMin <= 0) return

    this.unloadTimer = setTimeout(async () => {
      if (isNativeAvailable()) {
        try {
          this.logger.debug(`Auto-Unload: local model inactive for ${timeoutMin}m, releasing RAM...`)
          await unloadLocalModel()
        } catch (err) {
          this.logger.debug(`Auto-Unload: failed to release model: ${err}`)
        } finally {
          // Clear reference after the async callback completes so that a concurrent
          // resetUnloadTimer() call doesn't clearTimeout() a stale/expired handle
          this.unloadTimer = null
        }
      }
    }, timeoutMin * 60 * 1000)
  }

  /**
   * Stops the unload timer immediately
   */
  private stopUnloadTimer(): void {
    if (this.unloadTimer) {
      clearTimeout(this.unloadTimer)
      this.unloadTimer = null
    }
  }

  /**
   * Pre-scan all configured knowledge sources and return an IndexPlan.
   * Does NOT read or embed anything — pure stat() calls.
   * Use this to show a cost/time preview before running index().
   */
  async planIndex(maxFileBytes = DEFAULT_MAX_FILE_BYTES) {
    if (!this.initialized) throw new Error('Uneven not initialized')

    const dirs  = this.config.knowledge?.dirs  || []
    const files = this.config.knowledge?.files || []
    const allFiles: string[] = [...files]

    for (const dir of dirs) {
      try {
        allFiles.push(...(await this.getFilesRecursive(dir)))
      } catch { /* ignore unreadable dirs */ }
    }

    const planner = new IndexPlanner(maxFileBytes)
    return planner.plan(allFiles, this.config.brain)
  }

  /**
   * Index all knowledge sources
   */
  async index(skipPaths: Set<string> = new Set()): Promise<void> {
    if (!this.initialized) {
      throw new Error('Uneven not initialized')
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
      let filesProcessedSinceLastSave = 0
      const FILES_PER_SAVE = 50
      // Scale concurrency to available CPU cores — cap at 16 to avoid
      // overwhelming slower machines. Minimum of 4 for any modern hardware.
      const INDEX_CONCURRENCY = Math.max(4, Math.min(os.cpus().length, 16))

      // Only one flush at a time — concurrent workers that hit FILES_PER_SAVE
      // while a flush is in progress skip instead of stacking simultaneous writes
      // to vectors.bin, which would corrupt the file.
      let saveInProgress = false
      const saveProgress = async () => {
        if (saveInProgress) return
        saveInProgress = true
        filesProcessedSinceLastSave = 0
        try {
          await flushVectorStore()
          this.incrementalIndex.save()
          this.logger.debug('Indexing: progress saved to disk')
        } finally {
          saveInProgress = false
        }
      }
      if (dirs.length > 0) {
        this.logger.info(`Files: Scanning ${dirs.length} directories`)

        for (const dir of dirs) {
          try {
            const fileList = await this.getFilesRecursive(dir)
            totalFiles += fileList.length

            // Compute which files actually need (re-)indexing
            const toIndex = await this.incrementalIndex.needsIndexing(fileList)
            const skipped = fileList.length - toIndex.length

            this.logger.debug(
              `Files: ${fileList.length} found in ${dir} — ` +
              `${toIndex.length} to index, ${skipped} unchanged (skipped)`
            )

            // ── Parallel indexing with concurrency limit ─────
            const processFile = async (filePath: string) => {
              if (skipPaths.has(filePath)) {
                this.logger.debug(`Files: skipping user-excluded file ${filePath}`)
                return
              }

              try {
                const stats = await fs.stat(filePath).catch(() => null)
                if (!stats) return

                if (stats.size >= HARD_SKIP_BYTES) {
                  await this.logger.warning(
                    `Files: skipping ${filePath} — ${formatBytes(stats.size)} exceeds hard limit`
                  )
                  this.emitEvent('warning', {
                    message: `Skipped oversized file: ${filePath}`,
                  })
                  return
                }

                const ext = filePath.split('.').pop()?.toLowerCase() || 'txt'
                const isSpreadsheet = ['xlsx', 'xls', 'csv'].includes(ext)
                const isWord = ext === 'docx'
                const isPdf = ext === 'pdf'

                // Read raw bytes once — reused for binary check, SHA-256 hash,
                // and content extraction. Eliminates the extra open/read/close
                // that isBinaryFile() and markIndexed() previously each required.
                const rawBuffer = await fs.readFile(filePath).catch(() => null)
                if (!rawBuffer) return

                // Binary check directly from the in-memory buffer (no extra syscall)
                if (!isSpreadsheet && !isWord && !isPdf && this.bufferIsBinary(rawBuffer)) {
                  this.logger.debug(`Files: ${filePath} is binary, skipping`)
                  return
                }

                const content = isSpreadsheet
                  ? await this.readExcelFile(filePath, rawBuffer)
                  : isWord
                    ? await this.readDocxFile(filePath, rawBuffer)
                    : isPdf
                      ? await this.readPdfFile(filePath, rawBuffer)
                      : rawBuffer.toString('utf-8')

                if (!content.trim()) return

                const docId = `file_${this.hashPath(filePath)}`
                const chunkExt = isSpreadsheet || isWord ? 'md' : ext
                const chunks = chunkDocument(content, docId, chunkExt, {
                  path: filePath,
                  source: isSpreadsheet ? 'spreadsheet' : isWord ? 'document' : 'file',
                })

                totalChunks += chunks.length

                // Batch-embed all chunks in one rayon-parallel Rust call,
                // then store them all in a single write-lock acquisition.
                const docType = isSpreadsheet ? 'spreadsheet' : 'file'
                const contents = chunks.map(c => c.content)
                const embeddings = await llmBatchEmbed(contents)
                await storeDocumentsBatch(
                  chunks.map(c => c.id),
                  chunks.map(() => filePath),
                  contents,
                  chunks.map(() => docType),
                  embeddings,
                )

                const chunkIds = chunks.map(c => c.id)
                totalEmbeddings += chunks.length

                // Pre-computed hash from the buffer already in memory — no second read
                this.incrementalIndex.markIndexedWithHash(
                  filePath,
                  IncrementalIndex.hashBuffer(rawBuffer),
                  rawBuffer.length,
                  chunkIds,
                )
                filesProcessedSinceLastSave++

                if (filesProcessedSinceLastSave >= FILES_PER_SAVE) {
                  await saveProgress()
                }
              } catch (error) {
                this.logger.warning(`Files: Error processing ${filePath}: ${error instanceof Error ? error.message : String(error)}`)
              }
            }

            // Task runner for concurrency
            let nextIndex = 0
            const workers = Array.from({ length: INDEX_CONCURRENCY }, async () => {
              while (nextIndex < toIndex.length) {
                const filePath = toIndex[nextIndex++]
                await processFile(filePath)
              }
            })
            await Promise.all(workers)
            await saveProgress() // save after each directory
          } catch (error) {
            this.logger.warning(`Files: Error scanning ${dir}: ${error}`)
          }
        }
      }

      // Phase 2B: Index specific files (incremental) — same worker pool as 2A
      if (files.length > 0) {
        const toIndex = await this.incrementalIndex.needsIndexing(files)
        const skipped = files.length - toIndex.length
        this.logger.info(
          `Files: ${files.length} specific files — ${toIndex.length} to index, ${skipped} unchanged`
        )

        let nextIndex2b = 0
        const workers2b = Array.from({ length: INDEX_CONCURRENCY }, async () => {
          while (nextIndex2b < toIndex.length) {
            const filePath = toIndex[nextIndex2b++]

            // Honour user-excluded paths (e.g. [S]kip selection in CLI)
            if (skipPaths.has(filePath)) {
              this.logger.debug(`Files: skipping user-excluded file ${filePath}`)
              continue
            }

            try {
              const stats = await fs.stat(filePath).catch(() => null)
              if (!stats) continue

              if (stats.size >= HARD_SKIP_BYTES) {
                await this.logger.warning(
                  `Files: skipping ${filePath} — ${formatBytes(stats.size)} exceeds hard limit`
                )
                this.emitEvent('warning', { message: `Skipped oversized file: ${filePath}` })
                continue
              }

              const ext = filePath.split('.').pop()?.toLowerCase() || 'txt'
              const isSpreadsheet = ['xlsx', 'xls', 'csv'].includes(ext)
              const isWord = ext === 'docx'
              const isPdf = ext === 'pdf'

              const rawBuffer = await fs.readFile(filePath).catch(() => null)
              if (!rawBuffer) continue

              if (!isSpreadsheet && !isWord && !isPdf && this.bufferIsBinary(rawBuffer)) {
                this.logger.debug(`Files: ${filePath} is binary, skipping`)
                continue
              }

              const content = isSpreadsheet
                ? await this.readExcelFile(filePath, rawBuffer)
                : isWord
                  ? await this.readDocxFile(filePath, rawBuffer)
                  : isPdf
                    ? await this.readPdfFile(filePath, rawBuffer)
                    : rawBuffer.toString('utf-8')

              if (!content.trim()) continue

              const docId = `file_${this.hashPath(filePath)}`
              const chunks = chunkDocument(content, docId, isSpreadsheet || isWord || isPdf ? 'md' : ext, {
                path: filePath,
                source: isSpreadsheet ? 'spreadsheet' : isWord || isPdf ? 'document' : 'file',
              })

              totalChunks += chunks.length

              const contents2b = chunks.map(c => c.content)
              const embeddings2b = await llmBatchEmbed(contents2b)
              const docType2b = isSpreadsheet ? 'spreadsheet' : isWord || isPdf ? 'document' : 'file'
              await storeDocumentsBatch(
                chunks.map(c => c.id),
                chunks.map(() => filePath),
                contents2b,
                chunks.map(() => docType2b),
                embeddings2b,
              )

              const chunkIds = chunks.map(c => c.id)
              totalEmbeddings += chunks.length
              this.incrementalIndex.markIndexedWithHash(
                filePath,
                IncrementalIndex.hashBuffer(rawBuffer),
                rawBuffer.length,
                chunkIds,
              )
              filesProcessedSinceLastSave++

              if (filesProcessedSinceLastSave >= FILES_PER_SAVE) {
                await saveProgress()
              }
            } catch (error) {
              this.logger.warning(`Files: Error loading ${filePath}: ${error}`)
            }
          }
        })
        await Promise.all(workers2b)
        await saveProgress()
      }

      // Phase 2C: Index database
      if (dbConfig?.url) {
        this.logger.info(`Database: Connecting to ${dbConfig.url.split('://')[0].toUpperCase()}`)

        const loader = new DatabaseLoader(dbConfig, this.logger)

        try {
          await loader.initialize()
          // LIMIT: 100 lines per table for privacy and performance
          const tables = dbConfig.tables || []
          const dbDocs = await loader.loadDocuments(tables.map(t => ({ ...(t as any), limit: 100 })))

          for (const doc of dbDocs) {
            try {
              // Chunk each DB document before embedding — large rows benefit from
              // semantic chunking rather than one giant embedding per row
              const chunks = chunkDocument(doc.content, doc.id, 'json', {
                path: doc.path,
                source: 'database',
                ...doc.metadata,
              })
              totalChunks += chunks.length

              const contents2c = chunks.map(c => c.content)
              const embeddings2c = await llmBatchEmbed(contents2c)
              await storeDocumentsBatch(
                chunks.map(c => c.id),
                chunks.map(() => doc.path),
                contents2c,
                chunks.map(() => 'database'),
                embeddings2c,
              )
              totalEmbeddings += chunks.length
            } catch (error) {
              this.logger.warning(`Database: Chunking error for ${doc.id}: ${error}`)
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

          // Embed and store scraped documents with the same worker-pool pattern
          // used for file phases — avoids a sequential bottleneck on large URL sets.
          let nextIndex2d = 0
          const workers2d = Array.from({ length: INDEX_CONCURRENCY }, async () => {
            while (nextIndex2d < webDocs.length) {
              const doc = webDocs[nextIndex2d++]
              try {
                const chunks = chunkDocument(doc.content, doc.id, 'md', doc.metadata)
                const contents2d = chunks.map(c => c.content)
                const embeddings2d = await llmBatchEmbed(contents2d)
                await storeDocumentsBatch(
                  chunks.map(c => c.id),
                  chunks.map(() => doc.url),
                  contents2d,
                  chunks.map(() => 'url'),
                  embeddings2d,
                )
                totalChunks += chunks.length
                totalEmbeddings += chunks.length
              } catch (error) {
                this.logger.warning(`Web: Error processing ${doc.url}: ${error}`)
              }
            }
          })
          await Promise.all(workers2d)
        } catch (error) {
          this.logger.warning(`Web: Error: ${error}`)
        }
      }

      // Flush vector store and incremental index state to disk
      await flushVectorStore()
      this.incrementalIndex.save()

      // Update session staleness
      this.session.markIndexed({
        dirs: this.config.knowledge?.dirs ?? [],
        files: this.config.knowledge?.files ?? [],
        urls: this.config.knowledge?.urls ?? [],
        dbConnected: !!this.config.knowledge?.db,
      })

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
    const entries = await fs.readdir(dir, { withFileTypes: true })

    const files: string[] = []
    const subdirs: string[] = []

    for (const entry of entries) {
      const name = entry.name.toLowerCase()
      // Privacy/Performance: skip build dirs, dependencies and hidden dirs
      if (IGNORED_DIRS.has(name) || entry.name.startsWith('.')) continue

      const fullPath = path.join(dir, entry.name)

      if (entry.isDirectory()) {
        subdirs.push(fullPath)
      } else {
        const ext = path.extname(entry.name).toLowerCase()
        if (this.isSupportedFile(ext)) files.push(fullPath)
      }
    }

    // Recurse into all subdirectories in parallel
    if (subdirs.length > 0) {
      const nested = await Promise.all(subdirs.map(d => this.getFilesRecursive(d)))
      for (const arr of nested) files.push(...arr)
    }

    return files
  }

  /**
   * Check if file extension is supported
   */
  private isSupportedFile(ext: string): boolean {
    if (IGNORED_EXTENSIONS.has(ext)) return false
    return SUPPORTED_EXTENSIONS.has(ext)
  }

  /**
   * Binary check directly on an already-read buffer — no extra syscalls.
   * Returns true if a null byte is found in the first 1 KB.
   */
  private bufferIsBinary(buffer: Buffer): boolean {
    const len = Math.min(buffer.length, 1024)
    for (let i = 0; i < len; i++) {
      if (buffer[i] === 0) return true
    }
    return false
  }

  /**
   * Read an Excel (.xlsx/.xls) or CSV file and convert it to plain text
   * suitable for chunking and embedding.
   *
   * Each sheet becomes a markdown table block with its name as heading.
   * CSV files are read as a single sheet named "Sheet1".
   */
  /**
   * Accepts a pre-read buffer to avoid a second disk read when the caller
   * already holds the raw bytes.
   */
  private async readExcelFile(filePath: string, rawBuffer?: Buffer): Promise<string> {
    const ext = filePath.split('.').pop()?.toLowerCase()

    if (ext === 'csv') {
      const raw = rawBuffer
        ? rawBuffer.toString('utf-8')
        : await fs.readFile(filePath, 'utf-8')
      const lines = raw.split(/\r?\n/).filter(l => l.trim())
      if (lines.length === 0) return ''

      // Robust CSV Parser: handles quoted values with internal commas
      const parseCsvLine = (line: string) => {
        const result = []
        let cell = '', inQuotes = false
        for (let i = 0; i < line.length; i++) {
          const char = line[i]
          if (char === '"' && line[i + 1] === '"') { cell += '"'; i++ }
          else if (char === '"') inQuotes = !inQuotes
          else if (char === ',' && !inQuotes) { result.push(cell.trim()); cell = '' }
          else cell += char
        }
        result.push(cell.trim())
        return result.map(v => v.replace(/^"|"$/g, ''))
      }

      const header = parseCsvLine(lines[0])
      const rows = lines.slice(1, 201).map(parseCsvLine)

      const md = [
        `## CSV Data: ${path.basename(filePath)}`,
        '',
        `| ${header.join(' | ')} |`,
        `| ${header.map(() => '---').join(' | ')} |`,
        ...rows.map(r => `| ${r.join(' | ')} |`),
      ].join('\n')
      return md
    }

    // .xlsx only — ExcelJS does not support legacy .xls (BIFF binary format)
    if (ext === 'xls') {
      this.logger.warning(`Excel: .xls (legacy binary format) is not supported — skipping ${filePath}`)
      return ''
    }

    try {
      // @ts-ignore
      const ExcelJS: any = await import('exceljs').then(m => m.default ?? m).catch(() => null)
      if (!ExcelJS) {
        this.logger.warning(`Excel: exceljs not available — skipping ${filePath}`)
        return ''
      }

      const workbook = new ExcelJS.Workbook()
      if (rawBuffer) {
        await workbook.xlsx.load(rawBuffer)
      } else {
        await workbook.xlsx.readFile(filePath)
      }

      const sections: string[] = []
      const ROW_LIMIT = 500

      workbook.eachSheet((sheet: any) => {
        const rows: string[][] = []
        let header: string[] = []

        sheet.eachRow((row: any, rowNum: number) => {
          if (rows.length >= ROW_LIMIT) return

          // Resolve formula cells to their cached result value
          const cells: string[] = row.values.slice(1).map((v: any) => {
            if (v === null || v === undefined) return ''
            if (typeof v === 'object' && 'result' in v) return String(v.result ?? '')
            return String(v)
          })

          if (rowNum === 1) {
            header = cells
          } else {
            rows.push(cells)
          }
        })

        if (header.length === 0 && rows.length === 0) return

        const md = [
          `## ${sheet.name}`,
          '',
          `| ${header.join(' | ')} |`,
          `| ${header.map(() => '---').join(' | ')} |`,
          ...rows.map(r => `| ${r.join(' | ')} |`),
        ].join('\n')

        sections.push(md)
      })

      return sections.join('\n\n')
    } catch (err) {
      this.logger.warning(`Excel: Failed to read ${filePath}: ${err}`)
      return ''
    }
  }

  /**
   * Read a Word (.docx) file and convert it to plain text/markdown.
   * Accepts a pre-read buffer to avoid a second disk read when the caller
   * already holds the raw bytes.
   */
  private async readDocxFile(filePath: string, rawBuffer?: Buffer): Promise<string> {
    try {
      // @ts-ignore
      const mammoth: any = await import('mammoth').catch(() => null)
      if (!mammoth) {
        this.logger.warning(`Word: mammoth dependency not found — skipping ${filePath}`)
        return ''
      }

      const buffer = rawBuffer ?? await fs.readFile(filePath)
      const result = await mammoth.extractRawText({ buffer })

      const md = [
        `## Word Document: ${path.basename(filePath)}`,
        '',
        result.value
      ].join('\n')

      return md
    } catch (err) {
      this.logger.warning(`Word: Failed to read ${filePath}: ${err}`)
      return ''
    }
  }

  /**
   * Read a PDF file and convert it to plain text.
   * Accepts a pre-read buffer to avoid a second disk read when the caller
   * already holds the raw bytes.
   */
  private async readPdfFile(filePath: string, rawBuffer?: Buffer): Promise<string> {
    try {
      // @ts-ignore
      const pdf: any = await import('pdf-parse/lib/pdf-parse.js').catch(() => null)
      if (!pdf) {
        this.logger.warning(`PDF: pdf-parse dependency not found — skipping ${filePath}`)
        return ''
      }

      const buffer = rawBuffer ?? await fs.readFile(filePath)
      const data = await pdf(buffer)

      const md = [
        `## PDF Document: ${path.basename(filePath)}`,
        '',
        data.text
      ].join('\n')

      return md
    } catch (err) {
      this.logger.warning(`PDF: Failed to read ${filePath}: ${err}`)
      return ''
    }
  }

  /**
   * Ask a question to the knowledge base
   */
  async ask(
    question: string,
    onToken?: (token: string) => void,
    history: Array<{ role: 'user' | 'assistant'; content: string }> = []
  ): Promise<string> {
    if (!this.initialized) {
      throw new Error('Uneven not initialized')
    }

    try {
      this.logger.info(`Question: ${question}`)
      this.resetUnloadTimer()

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

      // 🛡️ Safety Guard Phase 1: Validate User Intent
      const safetyCheck = this.safetyGuard.validateIntent(question)
      if (!safetyCheck.safe) {
        this.emitEvent('warning', { message: `SafetyGuard: ${safetyCheck.reason}` })
        return `⚠️ [POLÍTICA DE SEGURANÇA]: ${safetyCheck.reason}`
      }

      // Step 4: Format prompt with context, optional conversation history, and question
      // 🛡️ Safety Guard Phase 2: Inject Global Security Constitution
      const historySection = history.length > 0
        ? '\n## CONVERSATION HISTORY\n\n' +
          history.map(t => t.role === 'user' ? `User: ${t.content}` : `Assistant: ${t.content}`).join('\n') +
          '\n'
        : ''
      const fullPrompt = `${SafetyGuard.SYSTEM_INSTRUCTIONS}\n\n${context}${historySection}\nQuestion: ${question}\n\nAnswer:`

      // Step 5: Run LLM inference (local or external provider)
      this.logger.debug('Running LLM inference...')
      const provider = this.config.brain?.provider || 'local'
      const model = this.config.brain?.model || 'llama3.2'
      const maxTokens = this.config.brain?.maxTokens || 512
      let response: string

      // Wrap every inference call with a deadline so a hung model doesn't
      // freeze the ask() caller indefinitely
      const inferTimeoutMs = (this.config.brain?.local as any)?.inferTimeoutMs ?? 60_000
      const withInferTimeout = <T>(p: Promise<T>): Promise<T> =>
        Promise.race([
          p,
          new Promise<never>((_, reject) =>
            setTimeout(
              () => reject(new Error(`LLM inference timed out after ${inferTimeoutMs}ms`)),
              inferTimeoutMs
            )
          ),
        ])

      if (provider === 'local') {
        const threads     = this.config.brain?.local?.threads ?? 4
        const temperature = this.config.brain?.temperature    ?? 0.0
        if (onToken) {
          const result = await withInferTimeout(llmInferStream(fullPrompt, onToken, maxTokens, threads, temperature))
          response = result.content
        } else {
          const result = await withInferTimeout(llmInfer(fullPrompt, maxTokens, threads, temperature))
          response = result.content
        }
      } else {
        const extProviders = new ExternalProviders(this.logger)
        const apiKey = this.config.brain?.apiKey
        const result = await withInferTimeout(extProviders.infer(fullPrompt, provider as any, model, maxTokens, onToken, apiKey))
        response = result.content
      }

      // 🛡️ Safety Guard Phase 3: Sanitize AI Output
      response = this.safetyGuard.sanitizeResponse(response)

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
      throw new Error('Uneven not initialized')
    }

    if (this.running) {
      throw new Error('Uneven already running')
    }

    try {
      this.running = true
      const autoFix = this.config.watch?.autoFix ?? true
      const confirmBeforeFix = this.config.watch?.confirmBeforeFix ?? false

      // Resolve commands — support single terminal or multi-process terminals array
      const rawTerminals = this.config.watch?.terminals
      const rawTerminal  = this.config.watch?.terminal || 'npm run dev'
      const commands: string[] = rawTerminals?.length ? rawTerminals : [rawTerminal]

      // Derive a short label from a command string for log prefixing
      const labelOf = (cmd: string): string => {
        const parts = cmd.trim().split(/\s+/)
        if (parts.length >= 3 && parts[0] === 'npm'  && parts[1] === 'run') return parts[2]
        if (parts.length >= 3 && parts[0] === 'pnpm' && parts[1] === 'run') return parts[2]
        if (parts.length >= 2 && parts[0] === 'yarn' &&
            !['add', 'install', 'remove', 'upgrade', 'dlx'].includes(parts[1])) return parts[1]
        return path.basename(parts[parts.length - 1])
      }

      // Ignore patterns — case-insensitive substring match against message and file
      const rawIgnore = this.config.watch?.ignorePatterns ?? []
      const ignorePatterns = rawIgnore.map(p => p.toLowerCase())
      const isIgnored = (error: any): boolean => {
        if (ignorePatterns.length === 0) return false
        const msg  = (error.message ?? '').toLowerCase()
        const file = (error.file ?? '').toLowerCase()
        return ignorePatterns.some(p => msg.includes(p) || file.includes(p))
      }

      this.logger.info(`=== TERMINAL WATCHER STARTED ===`)
      this.logger.info(`Commands: ${commands.join(' | ')}`)
      this.logger.info(`Auto-fix: ${autoFix}`)
      this.logger.info(`Confirm before fix: ${confirmBeforeFix}`)
      if (ignorePatterns.length > 0) {
        this.logger.info(`Ignore patterns: ${ignorePatterns.join(', ')}`)
      }

      this.session.watcherStarted(commands.join(' | '), process.pid)

      // One ProcessWatcher per command, each with its own label
      const watchers = commands.map(cmd => ({
        label: labelOf(cmd),
        watcher: new ProcessWatcher({ command: cmd, autoRestart: true, maxRestarts: 3 }, this.logger),
      }))

      // File watcher: re-index source files as they change
      const watchDirs = this.config.knowledge?.dirs?.length
        ? this.config.knowledge.dirs
        : [process.cwd()]

      const fileWatcher = new FileWatcher(
        {
          paths: watchDirs,
          extensions: ['.ts', '.js', '.tsx', '.jsx', '.py', '.go', '.rs', '.md'],
        },
        this.logger
      )

      fileWatcher.on('change', (filePath) => {
        this.logger.info(`FileWatcher: change detected — ${filePath}`)
        this.emitEvent('file-changed', { path: filePath })
      })

      fileWatcher.on('add', (filePath) => {
        this.logger.debug(`FileWatcher: new file — ${filePath}`)
        this.emitEvent('file-added', { path: filePath })
      })

      fileWatcher.on('unlink', (filePath) => {
        this.logger.debug(`FileWatcher: removed — ${filePath}`)
        this.emitEvent('file-removed', { path: filePath })
      })

      await fileWatcher.start()

      const retriever = new KnowledgeRetriever(this.logger)
      const fixEngine = new FixEngine(this.logger, retriever, {
        acquire: (name) => this.session.acquireLock(name),
        release: (lockId) => this.session.releaseLock(lockId),
      })
      let errorCount = 0
      let stoppedCount = 0

      for (const { label, watcher } of watchers) {
        // Handle process errors — tag each error event with the source process label
        watcher.on('error', (event: any) => {
          if (event.data.errors && Array.isArray(event.data.errors)) {
            for (const error of event.data.errors) {
              if (isIgnored(error)) {
                this.logger.debug(`[${label}] Suppressed (matches ignore pattern): ${error.message}`)
                continue
              }
              errorCount++
              this.logger.warning(
                `[${label}] Error #${errorCount}: ${error.file}:${error.line} - ${error.message}`
              )
              this.emitEvent('error-detected', { ...error, process: label })

              if (error.file && error.line) {
                const fixKey = `${error.file}:${error.line}`

                // Both paths use the same 500 ms debounce. Without debounce on
                // the autoFix=false path, a compiler burst (e.g. 15 TS errors
                // from one save) would call handleErrorFix 15 times immediately,
                // queuing 15 sequential LLM calls and prompting the user 15 times
                // for the same file. The debounce coalesces them per fixKey.
                const existingTimer = this.debounceTimers.get(fixKey)
                if (existingTimer) clearTimeout(existingTimer)

                const timer = setTimeout(() => {
                  this.debounceTimers.delete(fixKey)
                  this.handleErrorFix(error, fixEngine, confirmBeforeFix)
                }, 500)
                this.debounceTimers.set(fixKey, timer)
              }
            }
          } else if (event.data.message) {
            // Process-level spawn error (e.g. ENOENT — command not found).
            this.logger.error(`[${label}] Watch process error: ${event.data.message}`)
            this.emitEvent('warning', { message: `[${label}] Watch process error: ${event.data.message}` })
          }
        })

        // Only end the watch session once ALL processes have stopped —
        // a single process hitting max restarts should not kill the others.
        watcher.on('stopped', (_event: any) => {
          stoppedCount++
          this.logger.warning(`[${label}] Watch: process stopped after max restarts`)
          this.emitEvent('warning', { message: `[${label}] Watch process stopped after max restarts` })
          if (stoppedCount >= watchers.length) {
            this.logger.warning('All watch processes stopped — ending watch session')
            this.stopSignal?.()
            this.stopSignal = null
            this.running = false
          }
        })

        watcher.on('exit', (event: any) => {
          this.logger.info(`[${label}] Process exited with code: ${event.data.code}`)
          if (event.data.code !== 0 && autoFix) {
            this.logger.warning(`[${label}] Process failed. Error count: ${errorCount}`)
          }
        })
      }

      // Start all watchers concurrently
      await Promise.all(watchers.map(({ watcher }) => watcher.start()))

      // Keep running until stop() is called — event-driven, no busy-wait
      await new Promise<void>(resolve => { this.stopSignal = resolve })

      await Promise.all(watchers.map(({ watcher }) => watcher.stop()))
      await fileWatcher.stop()
      this.logger.info(`=== TERMINAL WATCHER STOPPED ===`)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      this.logger.error(`Watch failed: ${message}`)
      throw error
    }
  }

  /**
   * Handle error fix suggestion and application.
   *
   * Guarantees:
   *  - One concurrent fix per file:line — subsequent identical errors are dropped
   *  - When confirmBeforeFix=true, always prompts the user [A]pply / [S]kip / [V]iew
   *  - 'fix-applied' event fires ONLY after a successful disk write
   */
  private handleErrorFix(
    error: any,
    fixEngine: FixEngine,
    confirmBeforeFix: boolean
  ): void {
    const fixKey  = `${error.file ?? 'unknown'}:${error.line ?? 0}`
    const fileKey = error.file ?? 'unknown'

    // ── Anti-loop: stop after 5 attempts per error in this session ────────────
    const attempts = this.sessionFixAttempts.get(fixKey) || 0
    if (attempts >= 5) {
      this.logger.warning(
        `Fix Loop Protection: max attempts (5) reached for ${fixKey}. Suspending.`
      )
      this.emitEvent('warning', { message: `Auto-fix suspended for ${fixKey} after 5 failed attempts.` })
      return
    }
    this.sessionFixAttempts.set(fixKey, attempts + 1)

    if (this.activeFixes.has(fixKey)) {
      this.logger.debug(`Fix: skipping duplicate in-progress fix for ${fixKey}`)
      return
    }
    this.activeFixes.add(fixKey)

    // ── Per-file serialization ─────────────────────────────────────────────────
    // Chain this fix attempt onto the tail of the per-file queue.
    // This prevents two concurrent fixes for different lines of the same file
    // from both reading the original version and then overwriting each other.
    const prev = this.fileFixQueue.get(fileKey) ?? Promise.resolve()
    const next = prev.then(() =>
      this._runFixForError(error, fixKey, fixEngine, confirmBeforeFix)
        .catch(err => this.logger.warning(`Error during fix attempt: ${err}`))
        .finally(() => this.activeFixes.delete(fixKey))
    )
    this.fileFixQueue.set(fileKey, next)
    // Use .finally() so cleanup runs even if next rejects; the equality check
    // ensures we only remove our own entry and not a newer one chained after us
    next.finally(() => {
      if (this.fileFixQueue.get(fileKey) === next) this.fileFixQueue.delete(fileKey)
    })
  }

  /**
   * Core fix logic — always runs serialized per-file via handleErrorFix's queue.
   */
  private async _runFixForError(
    error: any,
    fixKey: string,
    fixEngine: FixEngine,
    confirmBeforeFix: boolean
  ): Promise<void> {
    // Guard: stop() may have been called while this fix was queued.
    // LLM inference can take 10–30 s — without this check, applyFix would
    // write to disk after the user has already exited the watch session.
    if (!this.running) {
      this.logger.debug(`Fix: engine stopped — discarding queued fix for ${fixKey}`)
      return
    }

    // ── Snapshot file checksum at detection time ───────────────────────────────
    // Passed to applyFix so it can abort if the file is modified while the
    // LLM is generating the suggestion (e.g. user or external agent edits it).
    let expectedChecksum: string | undefined
    if (error.file) {
      try {
        const { createHash } = await import('crypto')
        const { readFile } = await import('fs/promises')
        const content = await readFile(error.file, 'utf-8')
        expectedChecksum = createHash('sha256').update(content).digest('hex')
      } catch {
        // File unreadable or deleted — proceed without guard
      }
    }

    const suggestion = await fixEngine.suggestFix(error)

    // Second guard: LLM inference can span 10–30 s. Re-check running state
    // after it resolves so we do not apply a fix to a stopped session.
    if (!this.running) {
      this.logger.debug(`Fix: engine stopped during inference — discarding suggestion for ${fixKey}`)
      this.activeFixes.delete(fixKey)  // prevent the key from staying locked after stop()
      return
    }

    if (!suggestion) {
      this.logger.debug(`No fix suggestion for: ${error.code}`)
      return
    }

    const pct = (suggestion.confidence * 100).toFixed(0)
    this.logger.info(`Fix suggestion (${pct}% confidence): ${suggestion.explanation}`)
    this.emitEvent('fix-suggested', suggestion)

    // ── Confidence gate ────────────────────────────────────────────────────────
    const MIN_AUTO_CONFIDENCE  = 0.8
    const MIN_RELIABLE_CONFIDENCE = 0.5

    if (suggestion.confidence < MIN_RELIABLE_CONFIDENCE) {
      this.logger.warning(
        `Fix: confidence too low (${pct}%) — not applying. Suggestion: ${suggestion.suggestedFix}`
      )
      return
    }

    // ── autoFix Logic ─────────────────────────────────────────────────────────
    const sessionData = this.session.read()
    const currentAutoFix = sessionData?.autoFix ?? this.config.watch?.autoFix ?? true

    if (!currentAutoFix) {
      const { randomUUID } = await import('crypto')
      const diff: PendingDiff = {
        id: randomUUID(),
        createdAt: new Date().toISOString(),
        file: error.file ?? '',
        errorCode: error.code ?? '',
        errorMessage: error.message ?? '',
        errorLine: error.line ?? 0,
        explanation: suggestion.explanation,
        suggestedFix: suggestion.suggestedFix,
        beforeCode: suggestion.beforeCode,
        afterCode: suggestion.afterCode,
        confidence: suggestion.confidence,
        expectedChecksum: expectedChecksum ?? '',
        status: 'pending',
      }
      this.session.addPendingDiff(diff)
      this.emitEvent('fix-pending', { id: diff.id, file: diff.file, suggestion })
      
      this.logger.info(
        `Fix: pending diff ${diff.id.slice(0, 8)} posted — ` +
        `run 'uneven-ai diff --apply ${diff.id.slice(0, 8)}' or approve in terminal`
      )

      // Prompt for immediate approval if TTY
      if (process.stdin.isTTY) {
        const approved = await this.promptUserConfirmFix(suggestion)
        if (approved) {
          await this._applyPendingDiff(diff, fixEngine)
          return
        } else {
          this.logger.info(`Fix: user declined immediate fix for ${diff.id.slice(0, 8)} — remaining as pending`)
          return
        }
      }
      return
    }

    // autoFix=true: Apply directly (ignoring confirmBeforeFix as per user request
    // "autoFix=true -> corrige e loga, sem pedir aprovação")
    const result = await fixEngine.applyFix(suggestion, error.file, { expectedChecksum })

    if (result.applied) {
      this.logger.info(`Fix applied successfully to ${error.file}`)
      this.emitEvent('fix-applied', { suggestion, result })
    } else if (result.revertedDueToFailure) {
      this.logger.warning(`Fix: applied but tests failed — reverted ${error.file}`)
      this.emitEvent('fix-reverted', { suggestion, result })
    }
  }

  /**
   * Apply a pending diff autonomously (called by Uneven after the coordination window).
   * Reconstructs a FixSuggestion from the stored diff data and delegates
   * to FixEngine.applyFix — same snapshot → lock → write → test cycle.
   */
  private async _applyPendingDiff(diff: PendingDiff, fixEngine: FixEngine): Promise<void> {
    this.logger.info(`Pending diff ${diff.id.slice(0, 8)} approved — applying to ${diff.file}`)

    const suggestion: FixSuggestion = {
      error: {
        type: 'compiler',
        severity: 'error',
        code: diff.errorCode,
        message: diff.errorMessage,
        file: diff.file,
        line: diff.errorLine,
        column: 0,
        context: [],
        fullOutput: '',
      },
      explanation: diff.explanation,
      suggestedFix: diff.suggestedFix,
      beforeCode: diff.beforeCode,
      afterCode: diff.afterCode,
      confidence: diff.confidence,
    }

    const result = await fixEngine.applyFix(suggestion, diff.file, {
      expectedChecksum: diff.expectedChecksum || undefined,
    })

    if (result.applied) {
      this.session.resolveDiff(diff.id, 'applied')
      this.logger.info(`Pending diff ${diff.id.slice(0, 8)} applied successfully`)
      this.emitEvent('fix-applied', { suggestion, result, fromPendingDiff: true })
    } else if (result.revertedDueToFailure) {
      this.session.resolveDiff(diff.id, 'rejected')
      this.logger.warning(`Pending diff ${diff.id.slice(0, 8)}: applied but tests failed — reverted`)
      this.emitEvent('fix-reverted', { suggestion, result, fromPendingDiff: true })
    } else {
      this.logger.warning(
        `Pending diff ${diff.id.slice(0, 8)}: could not apply — file may have changed. ` +
        `Run 'uneven-ai diff --reject ${diff.id.slice(0, 8)}' to clear it.`
      )
    }
  }

  /**
   * Interactive TTY prompt shown to user before applying a fix.
   * Falls back to auto-approve when stdin is not a TTY (e.g. CI).
   *
   * Returns true → apply, false → skip.
   */
  private async promptUserConfirmFix(suggestion: any): Promise<boolean> {
    // Non-interactive environment: skip the fix. autoFix=false means the user
    // explicitly requires approval before any write — auto-approving in a
    // non-TTY context (Docker, piped input, CI) contradicts that contract.
    if (!process.stdin.isTTY) {
      this.logger.debug('Fix: stdin not TTY — skipping fix, approval required but unavailable')
      return false
    }

    const { createInterface } = await import('readline/promises')
    const rl = createInterface({ input: process.stdin, output: process.stdout })

    try {
      const chalk = (await import('chalk')).default

      process.stdout.write('\n')
      process.stdout.write(
        chalk.bold.yellow('  ⚡ UNEVEN AUTO-FIX — Authorization Required\n')
      )
      process.stdout.write(chalk.dim('  ' + '─'.repeat(50) + '\n'))
      process.stdout.write(
        chalk.white(`  File       : ${suggestion.error.file}:${suggestion.error.line}\n`)
      )
      process.stdout.write(
        chalk.white(`  Error      : ${suggestion.error.message.slice(0, 100)}\n`)
      )
      process.stdout.write(
        chalk.white(`  Fix        : ${suggestion.suggestedFix.slice(0, 100)}\n`)
      )
      process.stdout.write(
        chalk.hex('#a8c8ff')(`  Confidence : ${(suggestion.confidence * 100).toFixed(0)}%\n`)
      )

      if (suggestion.afterCode && !suggestion.afterCode.trimStart().startsWith('//')) {
        process.stdout.write(chalk.dim('\n  Proposed code:\n'))
        for (const line of suggestion.afterCode.split('\n').slice(0, 10)) {
          process.stdout.write(chalk.hex('#e8edf5')(`    ${line}\n`))
        }
      }

      process.stdout.write('\n')

      // 30-second timeout: if stdin is disconnected mid-session (e.g. pipe closed),
      // rl.question() may never resolve — default to skip to avoid hanging forever
      const PROMPT_TIMEOUT_MS = 30_000
      const answer = await Promise.race([
        rl.question(chalk.cyan('  [A]pply fix / [S]kip > ')),
        new Promise<string>(resolve => setTimeout(() => resolve('S'), PROMPT_TIMEOUT_MS)),
      ])

      return answer.trim().toUpperCase() === 'A'
        || answer.trim().toUpperCase() === 'APPLY'
        || answer.trim().toUpperCase() === 'Y'
        || answer.trim().toUpperCase() === 'YES'
    } finally {
      rl.close()
    }
  }

  /**
   * Stop all watchers and processes
   */
  async stop(): Promise<void> {
    this.running = false

    // Cancel all pending fix debounce timers. Without this, a timer that
    // was set 100 ms before stop() fires 500 ms later, calls handleErrorFix,
    // and ultimately applies a file write after the engine has stopped.
    for (const timer of this.debounceTimers.values()) {
      clearTimeout(timer)
    }
    this.debounceTimers.clear()

    // Clear per-session attempt counters so a fresh watch() session starts
    // clean — prevents a previously suspended fixKey from blocking future fixes
    // after the user restarts the watcher
    this.sessionFixAttempts.clear()

    this.stopSignal?.()
    this.stopSignal = null
    this.logger.info('Uneven stopped')
    this.emitEvent('info', { message: 'Uneven stopped' })
  }

  /**
   * Run security pentester analysis
   */
  async pentest(): Promise<void> {
    if (!this.initialized) {
      throw new Error('Uneven not initialized')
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

      // Update session
      this.session.pentesterStarted(mode as 'static' | 'active', this.config.pentester.target)

      const analyzer = new SecurityAnalyzer(this.logger)
      const findings: any[] = []

      // Throttled scan runner — runs at most SCAN_CONCURRENCY scans at a time
      // to avoid 8 simultaneous file-system walkers thrashing disk I/O.
      const SCAN_CONCURRENCY = 3
      const runScans = async (tasks: Array<() => Promise<any[]>>): Promise<any[][]> => {
        const results: any[][] = new Array(tasks.length)
        let next = 0
        const worker = async () => {
          while (next < tasks.length) {
            const idx = next++
            results[idx] = await tasks[idx]()
          }
        }
        await Promise.all(Array.from({ length: SCAN_CONCURRENCY }, () => worker()))
        return results
      }

      const buildScanTasks = () => [
        () => this.config.pentester?.static?.secrets !== false ? analyzer.scanSecrets(dirs)           : Promise.resolve([]),
        () => this.config.pentester?.static?.secrets !== false ? analyzer.scanEntropySecrets(dirs)    : Promise.resolve([]),
        () => this.config.pentester?.static?.owasp !== false   ? analyzer.scanOWASP(dirs)             : Promise.resolve([]),
        () => this.config.pentester?.static?.injections !== false ? analyzer.scanInjections(dirs)     : Promise.resolve([]),
        () => analyzer.scanConfigurations(dirs),
        () => this.config.pentester?.static?.dependencies !== false ? analyzer.scanDependencies()     : Promise.resolve([]),
        () => this.config.pentester?.static?.dependencies !== false ? analyzer.scanDependenciesExpanded() : Promise.resolve([]),
        () => this.config.pentester?.static?.headers !== false  ? analyzer.scanHeaders()              : Promise.resolve([]),
      ]

      if (mode === 'static') {
        this.logger.info('Running static analysis (secrets, OWASP, injections, dependencies, headers)')
        const results = await runScans(buildScanTasks())
        findings.push(...results.flat())
      } else if (mode === 'active') {
        this.logger.info('Running active security testing (Phase 3)')
        const results = await runScans(buildScanTasks())
        findings.push(...results.flat())

        // Active network probes against declared scope
        const ctx = new PentestSecurityContext()
        const scope = await ctx.loadScope()

        if (scope) {
          const activeScanner = new ActiveScanner(this.logger, ctx)
          for (const target of scope.targets) {
            this.logger.info(`Active probes: ${target.value}`)
            const activeFindings = await activeScanner.runAgainstTarget(target.value)
            findings.push(...activeFindings)
          }
        } else {
          this.logger.warning('Active mode: no valid scope found — active probes skipped. Run: uneven pentest -m active --declare-scope')
        }
      } else {
        this.logger.warning(`Unknown pentester mode: ${mode}`)
      }

      // ── Phase 4: Supply chain audit ────────────────────────────────────────
      try {
        const scAuditor = new SupplyChainAuditor(this.logger, process.cwd())
        const scFindings = await scAuditor.audit()
        findings.push(...scFindings)
      } catch (e) {
        this.logger.warning(`Supply chain audit failed: ${e instanceof Error ? e.message : String(e)}`)
      }

      // ── Phase 4: LLM review of ambiguous findings ──────────────────────────
      const provider = this.config.brain?.provider ?? 'local'
      const model = this.config.brain?.model ?? ''
      const maxTokens = 512

      let reviewedFindings = findings
      try {
        const inferFn = async (prompt: string): Promise<string> => {
          if (provider === 'local') {
            return prompt  // local model not suitable for structured review — skip
          }
          const ext = new ExternalProviders(this.logger)
          const result = await ext.infer(prompt, provider as any, model, maxTokens)
          return result.content
        }

        // Only run LLM review for API providers (local model too slow/unreliable for this)
        if (provider !== 'local' && provider !== 'ollama') {
          const reviewer = new LLMSecurityReviewer(this.logger, inferFn)
          reviewedFindings = await reviewer.reviewFindings(findings)
        }
      } catch (e) {
        this.logger.warning(`LLM review failed: ${e instanceof Error ? e.message : String(e)}`)
      }

      // ── Phase 4: SBOM generation ───────────────────────────────────────────
      try {
        const sbomGen = new SBOMGenerator(this.logger, process.cwd(), '.uneven')
        const sbomPath = await sbomGen.generate(reviewedFindings)
        this.logger.info(`SBOM written: ${sbomPath}`)
      } catch (e) {
        this.logger.warning(`SBOM generation failed: ${e instanceof Error ? e.message : String(e)}`)
      }

      // ── Log and emit findings ──────────────────────────────────────────────
      if (reviewedFindings.length > 0) {
        this.logger.info(`Found ${reviewedFindings.length} security issues`)

        const critical = reviewedFindings.filter(f => f.severity === 'critical').length
        const high     = reviewedFindings.filter(f => f.severity === 'high').length
        const medium   = reviewedFindings.filter(f => f.severity === 'medium').length

        if (critical > 0) {
          this.logger.error(`⚠️  CRITICAL: ${critical} critical vulnerabilities found`)
        }

        for (const finding of reviewedFindings) {
          this.logger.info(
            `[${finding.severity.toUpperCase()}] ${finding.type}: ${finding.message}`
          )
          this.emitEvent('pentest-finding', finding)
        }
      } else {
        this.logger.info('✓ No security issues found')
      }

      this.logger.info(`=== SECURITY ANALYSIS COMPLETE ===`)
      this.session.pentesterDone()
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      this.logger.error(`Pentester failed: ${message}`)
      this.session.pentesterDone()
      throw error
    }
  }

  /**
   * Emit typed event to listeners
   */
  private emitEvent(type: EventType, data: unknown): void {
    const event: UnevenEvent = {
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
    handler: UnevenEventHandler | ((...args: any[]) => void)
  ): this {
    return super.on(event, handler)
  }

  /**
   * Get current configuration
   */
  getConfig(): UnevenConfig {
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
    return fs.readFile(filePath, 'utf-8')
  }

  /**
   * Hash file path for document ID
   */
  private hashPath(filePath: string): string {
    let hash = 0
    for (let i = 0; i < filePath.length; i++) {
      const char = filePath.charCodeAt(i)
      hash = (hash << 5) - hash + char
      hash = hash & hash // Convert to 32bit integer
    }
    return Math.abs(hash).toString(16).substring(0, 8)
  }
}
