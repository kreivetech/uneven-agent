/**
 * FileWatcher — chokidar-based file system watcher.
 *
 * Replaces the inotify npm package (Linux-only, unmaintained, broken on Node 25+).
 * chokidar 5 is cross-platform, pure TypeScript, and uses no native addons.
 *
 * Usage:
 *   const watcher = new FileWatcher(['./src'], logger)
 *   watcher.on('change', (path) => { ... })
 *   await watcher.start()
 *   await watcher.stop()
 */

import { watch as chokidarWatch, FSWatcher } from 'chokidar'
import { Logger } from './logger/index.js'

// ─── Types ────────────────────────────────────────────────────────────────────

export type FileEvent = 'add' | 'change' | 'unlink' | 'addDir' | 'unlinkDir' | 'ready' | 'error'

export interface FileWatcherOptions {
  /** Glob patterns or directories to watch */
  paths: string[]
  /** Glob patterns to ignore (e.g. node_modules, .git) */
  ignored?: string | string[] | RegExp
  /** Wait ms after last change before firing event (default: 100) */
  stabilityThreshold?: number
  /** Only watch files matching these extensions (e.g. ['.ts', '.js']) */
  extensions?: string[]
}

// ─── FileWatcher ─────────────────────────────────────────────────────────────

export class FileWatcher {
  private watcher: FSWatcher | null = null
  private logger: Logger
  private options: FileWatcherOptions
  private listeners: Map<FileEvent, Set<(path: string, err?: Error) => void>> = new Map()
  private running = false

  constructor(options: FileWatcherOptions, logger: Logger) {
    this.options = options
    this.logger = logger
  }

  /** Start watching. Resolves when the initial scan is complete. */
  async start(): Promise<void> {
    if (this.running) {
      throw new Error('FileWatcher already running')
    }

    const ignored: (string | RegExp)[] = [
      '**/node_modules/**',
      '**/.git/**',
      '**/.uneven/**',
      '**/dist/**',
      '**/build/**',
      '**/coverage/**',
      ...(Array.isArray(this.options.ignored)
        ? this.options.ignored
        : this.options.ignored
        ? [this.options.ignored]
        : []),
    ]

    this.watcher = chokidarWatch(this.options.paths, {
      ignored,
      persistent: true,
      ignoreInitial: false,
      awaitWriteFinish: {
        stabilityThreshold: this.options.stabilityThreshold ?? 100,
        pollInterval: 50,
      },
    })

    // Mark running immediately after the watcher is created so that any stop()
    // call arriving during the initial scan (before 'ready') finds running=true
    // and correctly invokes watcher.close() instead of bailing out with a leak.
    this.running = true

    this.watcher.on('add', (path) => this.handleEvent('add', path))
    this.watcher.on('change', (path) => this.handleEvent('change', path))
    this.watcher.on('unlink', (path) => this.handleEvent('unlink', path))
    this.watcher.on('addDir', (path) => this.handleEvent('addDir', path))
    this.watcher.on('unlinkDir', (path) => this.handleEvent('unlinkDir', path))

    // Wait for the initial scan to complete. Rejects on the first error so
    // that start() throws instead of hanging forever when a path is missing
    // or unreadable. A 30 s timeout guards against chokidar never emitting
    // 'ready' in degenerate situations (e.g. very large trees on slow NFS).
    let startupDone = false
    let resolveReady!: () => void
    let rejectReady!: (err: Error) => void
    const readyPromise = new Promise<void>((res, rej) => {
      resolveReady = res
      rejectReady  = rej
    })

    const startupTimeout = setTimeout(() => {
      if (!startupDone) {
        rejectReady(new Error('FileWatcher: timed out waiting for initial scan (30s)'))
      }
    }, 30_000)

    this.watcher.on('error', (err: unknown) => {
      const error = err instanceof Error ? err : new Error(String(err))
      this.logger.error(`FileWatcher error: ${error.message}`)
      this.handleEvent('error', '', error)
      // Reject the startup promise if the error arrives before 'ready'.
      if (!startupDone) rejectReady(error)
    })

    this.watcher.on('ready', () => {
      startupDone = true
      clearTimeout(startupTimeout)
      this.logger.debug(`FileWatcher: ready — watching ${this.options.paths.join(', ')}`)
      this.handleEvent('ready', '')
      resolveReady()
    })

    await readyPromise

    this.logger.info(`FileWatcher: started (${this.options.paths.length} path(s))`)
  }

  /** Stop watching and release all resources. */
  async stop(): Promise<void> {
    if (!this.running || !this.watcher) return
    await this.watcher.close()
    this.watcher = null
    this.running = false
    this.logger.info('FileWatcher: stopped')
  }

  /** Register a listener for a file event. */
  on(event: FileEvent, listener: (path: string, err?: Error) => void): void {
    if (!this.listeners.has(event)) {
      this.listeners.set(event, new Set())
    }
    this.listeners.get(event)!.add(listener)
  }

  /** Remove a previously registered listener. */
  off(event: FileEvent, listener: (path: string, err?: Error) => void): void {
    this.listeners.get(event)?.delete(listener)
  }

  /** Add more paths to an already-running watcher. */
  add(paths: string | string[]): void {
    this.watcher?.add(paths)
  }

  /** Remove paths from an already-running watcher. */
  unwatch(paths: string | string[]): void {
    this.watcher?.unwatch(paths)
  }

  isRunning(): boolean {
    return this.running
  }

  // ── Private ──────────────────────────────────────────────────────────────────

  private handleEvent(event: FileEvent, path: string, err?: Error): void {
    if (event === 'change' || event === 'add' || event === 'unlink') {
      if (this.options.extensions && this.options.extensions.length > 0) {
        const hasMatch = this.options.extensions.some((ext) =>
          path.endsWith(ext)
        )
        if (!hasMatch) return
      }
    }

    const listeners = this.listeners.get(event)
    if (!listeners) return

    for (const listener of listeners) {
      try {
        listener(path, err)
      } catch (listenerErr) {
        this.logger.warning(`FileWatcher: error in '${event}' listener: ${listenerErr}`)
      }
    }
  }
}
