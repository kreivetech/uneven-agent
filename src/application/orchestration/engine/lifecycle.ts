import {
  initNativeEngine,
  getNativeVersion,
  isNativeAvailable,
  initLlmEngine,
  unloadLocalModel,
} from '../../../infrastructure/adapters/bridge.js'
import { migrateLegacyStructure } from '../../../infrastructure/utils/migration.js'
import type { EngineCtx } from './context.js'

export async function doInit(ctx: EngineCtx): Promise<void> {
  if (ctx.initialized) throw new Error('Uneven already initialized')

  try {
    await migrateLegacyStructure(ctx.projectRoot)
    ctx.logger.info('Initializing native engine...')
    const threads = ctx.config.brain?.local?.threads ?? 4
    await initNativeEngine(ctx.config, threads)

    ctx.logger.info('Engine initialized. Checking brain configuration...')
    ctx.logger.info(`Native binding available: ${isNativeAvailable()}`)
    ctx.logger.info(`Engine version: ${getNativeVersion()}`)

    const provider = ctx.config.brain?.provider ?? 'local'
    const model = ctx.config.brain?.model ?? 'llama3.2'

    if (isNativeAvailable()) {
      if (provider === 'local') {
        const gpuInfo = await ctx.hardwareDetector.detectGPU()

        if (gpuInfo.detected) {
          if (ctx.config.brain.local?.gpuLayers === undefined) {
            if (!ctx.config.brain.local) ctx.config.brain.local = {}
            ctx.config.brain.local.gpuLayers = gpuInfo.recommendation.gpuLayers
          }
          const layers = ctx.config.brain.local?.gpuLayers ?? 0
          ctx.logger.info(`Hardware: GPU Acceleration active (${gpuInfo.name}, ${layers} layers)`)
        } else {
          ctx.logger.info('Hardware: GPU not detected, using CPU only')
        }
      }

      await initLlmEngine(provider, threads)
    }

    ctx.logger.info('Uneven engine initialized successfully')
    ctx.initialized = true

    await ctx.session.create({
      mode: (ctx.config.watch?.autoFix === false || (ctx.config.watch as any)?.alertOnly)
        ? 'production' : 'development',
      autoFix: ctx.config.watch?.autoFix ?? true,
      confirmBeforeFix: (ctx.config.watch as any)?.confirmBeforeFix ?? false,
      alertOnly: (ctx.config.watch as any)?.alertOnly ?? false,
      brain: { provider, model },
      knowledge: {
        dirs: ctx.config.knowledge?.dirs ?? [],
        files: ctx.config.knowledge?.files ?? [],
        urls: ctx.config.knowledge?.urls ?? [],
      },
    })
    await ctx.session.brainReady(provider, model)

    ctx.emitEvent('brain-ready', { provider, model, mode: provider === 'local' ? 'offline' : 'api' })
    ctx.emitEvent('info', { version: getNativeVersion() })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    ctx.logger.error(`Initialization failed: ${message}`)
    throw error
  }
}

export async function doStop(ctx: EngineCtx): Promise<void> {
  ctx.running = false
  ctx.initialized = false

  for (const timer of ctx.debounceTimers.values()) clearTimeout(timer)
  ctx.debounceTimers.clear()
  ctx.sessionFixAttempts.clear()

  stopUnloadTimer(ctx)
  if (isNativeAvailable()) {
    try {
      await unloadLocalModel()
      ctx.logger.debug('Memory: Local model unloaded')
    } catch (e) {
      ctx.logger.debug(`Memory: Failed to unload model: ${e}`)
    }
  }

  await ctx.session.watcherStopped()
  await ctx.incrementalIndex.save()
  
  ctx.stopSignal?.()
  ctx.stopSignal = null
  ctx.logger.info('Uneven stopped')
  ctx.emitEvent('info', { message: 'Uneven stopped' })
}

export function resetUnloadTimer(ctx: EngineCtx): void {
  if (ctx.unloadTimer) {
    clearTimeout(ctx.unloadTimer)
    ctx.unloadTimer = null
  }

  const provider = ctx.config.brain?.provider ?? 'local'
  if (provider !== 'local') return

  const timeoutMin = ctx.config.brain?.local?.unloadTimeout ?? 10
  if (timeoutMin <= 0) return

  ctx.unloadTimer = setTimeout(async () => {
    if (isNativeAvailable()) {
      try {
        ctx.logger.debug(`Auto-Unload: local model inactive for ${timeoutMin}m, releasing RAM...`)
        await unloadLocalModel()
      } catch (err) {
        ctx.logger.debug(`Auto-Unload: failed to release model: ${err}`)
      } finally {
        ctx.unloadTimer = null
      }
    }
  }, timeoutMin * 60 * 1000)
}

export function stopUnloadTimer(ctx: EngineCtx): void {
  if (ctx.unloadTimer) {
    clearTimeout(ctx.unloadTimer)
    ctx.unloadTimer = null
  }
}
