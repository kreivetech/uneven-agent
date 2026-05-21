import * as path from 'path'
import { ProcessWatcher } from '../../../infrastructure/io/process-watcher.js'
import { FileWatcher } from '../../../infrastructure/io/file-watcher.js'
import { FixEngine } from '../../development/fix/index.js'
import { KnowledgeRetriever } from '../knowledge-retriever.js'
import { handleErrorFix, handleProactiveFix } from './error-handler.js'
import { SUPPORTED_EXTENSIONS } from './context.js'
import type { EngineCtx } from './context.js'
import type { ParsedError } from '../../../interfaces/index.js'

function labelOf(cmd: string): string {
  const parts = cmd.trim().split(/\s+/)
  if (parts.length >= 3 && parts[0] === 'npm'  && parts[1] === 'run') return parts[2]
  if (parts.length >= 3 && parts[0] === 'pnpm' && parts[1] === 'run') return parts[2]
  if (parts.length >= 2 && parts[0] === 'yarn' &&
      !['add', 'install', 'remove', 'upgrade', 'dlx'].includes(parts[1])) return parts[1]
  return path.basename(parts[parts.length - 1])
}

export interface WatchOptions {
  terminal?: boolean
  proactive?: boolean
}


export async function doWatch(ctx: EngineCtx, options: WatchOptions = { terminal: true, proactive: true }): Promise<void> {
  if (!ctx.initialized) throw new Error('Uneven not initialized')
  if (ctx.running) throw new Error('Uneven already running')

  try {
    ctx.running = true
    const autoFix          = ctx.config.watch?.autoFix          ?? true
    const confirmBeforeFix = ctx.config.watch?.confirmBeforeFix ?? false

    const proactiveEnabled = options.proactive !== false && (ctx.config.proactive?.enabled ?? true)
    const proactiveAutoFix = ctx.config.proactive?.autoFix ?? true
    const proactiveConfirm = ctx.config.proactive?.confirmBeforeFix ?? false

    const rawTerminals = ctx.config.watch?.terminals
    const rawTerminal  = ctx.config.watch?.terminal  ?? 'npm run dev'
    const commands: string[] = (options.terminal !== false) ? (rawTerminals?.length ? rawTerminals : [rawTerminal]) : []

    const ignorePatterns = (ctx.config.watch?.ignorePatterns ?? []).map(p => p.toLowerCase())
    const isIgnored = (error: ParsedError): boolean => {
      if (ignorePatterns.length === 0) return false
      const msg  = (error.message ?? '').toLowerCase()
      const file = (error.file    ?? '').toLowerCase()
      return ignorePatterns.some(p => msg.includes(p) || file.includes(p))
    }

    ctx.logger.info('=== UNEVEN WATCHER SESSION STARTED ===')
    if (commands.length > 0) {
      ctx.logger.info(`Terminal Watcher: ${commands.join(' | ')}`)
      ctx.logger.info(`Terminal Auto-fix: ${autoFix}`)
    }
    if (proactiveEnabled) {
      ctx.logger.info(`Proactive Watcher: Enabled (Auto-fix: ${proactiveAutoFix})`)
    }
    if (ignorePatterns.length > 0) ctx.logger.info(`Ignore patterns: ${ignorePatterns.join(', ')}`)

    if (commands.length > 0) {
      await ctx.session.watcherStarted(commands.join(' | '), process.pid)
    }

    const watchers = commands.map(cmd => ({
      label:   labelOf(cmd),
      watcher: new ProcessWatcher({ command: cmd, autoRestart: true, maxRestarts: 3 }, ctx.logger),
    }))

    const watchDirs = ctx.config.proactive?.dirs?.length 
      ? ctx.config.proactive.dirs 
      : (ctx.config.knowledge?.dirs?.length ? ctx.config.knowledge.dirs : [process.cwd()])

    const fileWatcher = new FileWatcher(
      { 
        paths: [...watchDirs, path.join(ctx.projectRoot, 'uneven.config.ts')], 
        extensions: [...Array.from(SUPPORTED_EXTENSIONS), '.ts'],
        ignored: ctx.config.proactive?.ignore || []
      },
      ctx.logger,
    )

    const retriever = new KnowledgeRetriever(ctx.logger)
    const fixEngine = new FixEngine(ctx.logger, ctx.config, ctx.projectRoot, retriever, {
      acquire: (name: string)   => ctx.session.acquireLock(name),
      release: (lockId: string) => ctx.session.releaseLock(lockId),
    })

    fileWatcher.on('change', async (filePath: string) => {
      ctx.logger.info(`FileWatcher: change detected — ${filePath}`)

      if (filePath.endsWith('uneven.config.ts')) {
        ctx.logger.info('Configuração alterada. Recarregando e executando uneven-ai index...')
        const chalk = (await import('chalk')).default
        console.log(chalk.cyan('\n  [Config] uneven.config.ts modificado. Executando index...\n'))

        await Promise.all(watchers.map(({ watcher }) => watcher.stop()))
        
        try {
          const { spawn } = await import('child_process')
          const isBunCompiled = process.argv[1]?.startsWith('/$bunfs/')
          const child = spawn(process.execPath, isBunCompiled ? ['index'] : [process.argv[1], 'index'], { stdio: 'inherit', env: process.env })
          
          await new Promise<void>((resolve) => {
            child.on('close', () => resolve())
            child.on('error', async (err) => {
              const { sanitizeEngineError } = await import('../../../infrastructure/utils/llm-error.js')
              ctx.logger.error(`[Index Sync] spawn error: ${sanitizeEngineError(err)}`)
              resolve()
            })
          })
        } catch (err: unknown) {
          const { sanitizeEngineError } = await import('../../../infrastructure/utils/llm-error.js')
          ctx.logger.error(`[Index Sync] failed: ${sanitizeEngineError(err)}`)
        } finally {
          console.log(chalk.dim('\n  Retomando o watch mode...\n'))
          await Promise.all(watchers.map(({ watcher }) => watcher.start()))
        }
        return
      }

      ctx.emitEvent('file-changed', { path: filePath })
      if (proactiveEnabled && proactiveAutoFix) {
        try {
          handleProactiveFix(ctx, filePath, fixEngine, proactiveConfirm)
        } catch (err) {
          import('../../../infrastructure/utils/llm-error.js').then(({ sanitizeEngineError }) => {
            ctx.logger.error(`[Watcher] Proactive fix dispatch error: ${sanitizeEngineError(err)}`)
          })
        }
      }
    })
    fileWatcher.on('add', (filePath: string) => {
      ctx.logger.debug?.(`FileWatcher: new file — ${filePath}`)
      ctx.emitEvent('file-added', { path: filePath })
    })
    fileWatcher.on('unlink', (filePath: string) => {
      ctx.logger.debug?.(`FileWatcher: removed — ${filePath}`)
      ctx.emitEvent('file-removed', { path: filePath })
    })

    await fileWatcher.start()

    let errorCount   = 0
    let stoppedCount = 0

    for (const { label, watcher } of watchers) {
      watcher.on('error', (event: any) => {
        if (event.data.errors && Array.isArray(event.data.errors)) {
          for (const error of event.data.errors as ParsedError[]) {
            if (isIgnored(error)) {
              ctx.logger.debug?.(`[${label}] Suppressed (matches ignore pattern): ${error.message}`)
              continue
            }
            errorCount++
            ctx.logger.warn?.(`[${label}] Error #${errorCount}: ${error.file}:${error.line} - ${error.message}`)
            ctx.emitEvent('error-detected', { ...error, process: label })

            if (error.file && error.line) {
              const fixKey = `${error.file}:${error.line}`
              const existingTimer = ctx.debounceTimers.get(fixKey)
              if (existingTimer) clearTimeout(existingTimer)

              const timer = setTimeout(async () => {
                ctx.debounceTimers.delete(fixKey)
                try {
                  await handleErrorFix(ctx, error, fixEngine, confirmBeforeFix)
                } catch (fixError) {
                  import('../../../infrastructure/utils/llm-error.js').then(({ sanitizeEngineError }) => {
                    ctx.logger.error(`[Watcher] Error during auto-fix attempt: ${sanitizeEngineError(fixError)}`)
                  })
                }
              }, 500)
              ctx.debounceTimers.set(fixKey, timer)
            }
          }
        } else if (event.data.message) {
          ctx.logger.error(`[${label}] Watch process error: ${event.data.message}`)
          ctx.emitEvent('warning', { message: `[${label}] Watch process error: ${event.data.message}` })
        }
      })

      watcher.on('stopped', (_event: any) => {
        stoppedCount++
        ctx.logger.warn?.(`[${label}] Watch: process stopped after max restarts`)
        ctx.emitEvent('warning', { message: `[${label}] Watch process stopped after max restarts` })
        if (stoppedCount >= watchers.length) {
          if (!proactiveEnabled) {
            ctx.logger.warn?.('All watch processes stopped — ending watch session')
            ctx.stopSignal?.()
            ctx.stopSignal = null
            ctx.running = false
          } else {
            ctx.logger.info('Terminal processes stopped, but Proactive Watcher remains active.')
          }
        }
      })

      watcher.on('exit', (event: any) => {
        ctx.logger.info(`[${label}] Process exited with code: ${event.data.code}`)
        if (event.data.code !== 0 && autoFix) {
          ctx.logger.warn?.(`[${label}] Process failed. Error count: ${errorCount}`)
        }
      })
    }

    await Promise.all(watchers.map(({ watcher }) => watcher.start()))
    await new Promise<void>(resolve => { ctx.stopSignal = resolve })
    await Promise.all(watchers.map(({ watcher }) => watcher.stop()))
    await fileWatcher.stop()
    ctx.logger.info('=== TERMINAL WATCHER STOPPED ===')
  } catch (error) {
    import('../../../infrastructure/utils/llm-error.js').then(({ sanitizeEngineError }) => {
      ctx.logger.error(`Watch failed: ${sanitizeEngineError(error)}`)
    })
    throw error
  }
}
