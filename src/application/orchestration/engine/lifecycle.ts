import {
  initNativeEngine,
  getNativeVersion,
  isNativeAvailable,
  initLlmEngine,
  unloadLocalModel,
} from '../../../infrastructure/adapters/bridge.js'
import { migrateLegacyStructure } from '../../../infrastructure/utils/migration.js'
import { sanitizeEngineError } from '../../../infrastructure/utils/llm-error.js'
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
    const model    = ctx.config.brain?.model    ?? 'llama3.2'

    if (isNativeAvailable()) {
      await applyGpuConfig(ctx)
      await initLlmEngine(provider, threads)
    }

    ctx.logger.info('Uneven engine initialized successfully')
    ctx.initialized = true

    await bootstrapSession(ctx, provider, model)
  } catch (error) {
    ctx.logger.error(`Initialization failed: ${sanitizeEngineError(error)}`)
    throw error
  }
}

async function applyGpuConfig(ctx: EngineCtx): Promise<void> {
  if (ctx.config.brain?.provider !== 'local') return

  const gpuInfo = await ctx.hardwareDetector.detectGPU()
  if (!gpuInfo.detected) {
    ctx.logger.info('Hardware: GPU not detected, using CPU only')
    return
  }

  if (ctx.config.brain.local?.gpuLayers === undefined) {
    if (!ctx.config.brain.local) ctx.config.brain.local = {}
    ctx.config.brain.local.gpuLayers = gpuInfo.recommendation.gpuLayers
  }
  const layers = ctx.config.brain.local?.gpuLayers ?? 0
  ctx.logger.info(`Hardware: GPU Acceleration active (${gpuInfo.name}, ${layers} layers)`)
}

async function bootstrapSession(ctx: EngineCtx, provider: string, model: string): Promise<void> {
  const watch = ctx.config.watch
  await ctx.session.create({
    mode: (watch?.autoFix === false || watch?.alertOnly) ? 'production' : 'development',
    autoFix:          watch?.autoFix          ?? true,
    confirmBeforeFix: watch?.confirmBeforeFix ?? false,
    alertOnly:        watch?.alertOnly        ?? false,
    brain: { provider, model },
    knowledge: {
      dirs:  ctx.config.knowledge?.dirs  ?? [],
      files: ctx.config.knowledge?.files ?? [],
      urls:  ctx.config.knowledge?.urls  ?? [],
    },
  })
  await ctx.session.brainReady(provider, model)

  ctx.emitEvent('brain-ready', { provider, model, mode: provider === 'local' ? 'offline' : 'api' })
  ctx.emitEvent('info', { version: getNativeVersion() })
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
  stopUnloadTimer(ctx)

  const provider = ctx.config.brain?.provider ?? 'local'
  if (provider !== 'local') return

  const timeoutMin = ctx.config.brain?.local?.unloadTimeout ?? 10
  if (timeoutMin <= 0) return

  ctx.unloadTimer = setTimeout(async () => {
    if (!isNativeAvailable()) return
    try {
      ctx.logger.debug(`Auto-Unload: local model inactive for ${timeoutMin}m, releasing RAM...`)
      await unloadLocalModel()
    } catch (err) {
      ctx.logger.debug(`Auto-Unload: failed to release model: ${err}`)
    } finally {
      ctx.unloadTimer = null
    }
  }, timeoutMin * 60_000)
}

export function stopUnloadTimer(ctx: EngineCtx): void {
  if (ctx.unloadTimer) {
    clearTimeout(ctx.unloadTimer)
    ctx.unloadTimer = null
  }
}
