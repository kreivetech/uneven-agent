/**
 * Runtime config loader
 *
 * Reads .uneven/config.json, written by `uneven init`.
 * Falls back to safe defaults when the file is missing.
 *
 * Note: uneven.config.ts is the human-readable source of truth. On every
 * loadConfig() call the loader parses uneven.config.ts (if present) and
 * syncs any changes into config.json — so edits to the TS file are always
 * picked up without having to re-run `uneven init`.
 */

import * as fs from 'fs/promises'
import type { UnevenConfig } from '../../../types/index.js'

const CONFIG_FILE    = '.uneven/config.json'
const TS_CONFIG_FILE = 'uneven.config.ts'

const DEFAULTS: UnevenConfig = {
  brain: { 
    provider: 'local', 
    model: 'llama-3.2-1b-q8', 
    temperature: 0.3, 
    maxTokens: 2048,
    local: {
      threads: 4,
      gpuLayers: 32,
      unloadTimeout: 10
    }
  },
  knowledge: { dirs: ['./src'], files: [], urls: [] },
  watch: { terminal: 'npm run dev', autoFix: true, confirmBeforeFix: false, dirs: ['./src'] },
  log: { path: './.uneven/log.md' },
}

// ─── uneven.config.ts parser ─────────────────────────────────────────────────

/**
 * Extract the body of a named object section from TypeScript source.
 * Handles nested braces and quoted strings correctly.
 * Returns null if the key is not found.
 */
function extractSection(src: string, key: string): string | null {
  const re = new RegExp(`\\b${key}\\s*:\\s*\\{`)
  const m = re.exec(src)
  if (!m) return null

  let depth = 0
  let start = -1
  let inStr = false
  let strChar = ''

  for (let i = m.index + m[0].length - 1; i < src.length; i++) {
    const ch = src[i]
    if (inStr) {
      if (ch === strChar) {
        // Count consecutive backslashes before this position.
        // An even count means none actually escape this quote (e.g. `"\\"`);
        // an odd count means the quote IS escaped (e.g. `"\"`).
        let backslashes = 0
        let k = i - 1
        while (k >= 0 && src[k] === '\\') { backslashes++; k-- }
        if (backslashes % 2 === 0) inStr = false
      }
      continue
    }
    if (ch === '"' || ch === "'" || ch === '`') { inStr = true; strChar = ch; continue }
    if (ch === '{') { if (depth === 0) start = i + 1; depth++ }
    else if (ch === '}') { depth--; if (depth === 0) return src.slice(start, i) }
  }
  return null
}

function strVal(section: string, key: string): string | undefined {
  const m = section.match(new RegExp(`\\b${key}\\s*:\\s*['"\`]([^'"\`]+)['"\`]`))
  return m?.[1]
}

function numVal(section: string, key: string): number | undefined {
  const m = section.match(new RegExp(`\\b${key}\\s*:\\s*([\\d.]+)`))
  return m ? parseFloat(m[1]) : undefined
}

function boolVal(section: string, key: string): boolean | undefined {
  const m = section.match(new RegExp(`\\b${key}\\s*:\\s*(true|false)`))
  return m ? m[1] === 'true' : undefined
}

function arrVal(section: string, key: string): string[] | undefined {
  const m = section.match(new RegExp(`\\b${key}\\s*:\\s*\\[([^\\]]*)\\]`))
  if (!m) return undefined
  return m[1].split(',')
    .map(s => s.trim().replace(/^['"`]|['"`]$/g, ''))
    .filter(Boolean)
}

/**
 * Parse uneven.config.ts as text and return a partial config overlay.
 * Only fields that are explicitly set in the TS file are included.
 * Returns null if the file is absent or yields nothing parseable.
 */
async function parseConfigTs(): Promise<Partial<UnevenConfig> | null> {
  let src: string
  try {
    src = await fs.readFile(TS_CONFIG_FILE, 'utf-8')
  } catch {
    return null
  }

  const result: Partial<UnevenConfig> = {}

  // brain
  const brainSrc = extractSection(src, 'brain')
  if (brainSrc) {
    const provider = strVal(brainSrc, 'provider') as UnevenConfig['brain']['provider'] | undefined
    const model    = strVal(brainSrc, 'model')
    const temp     = numVal(brainSrc, 'temperature')
    const maxTok   = numVal(brainSrc, 'maxTokens')
    if (provider ?? model ?? temp ?? maxTok) {
      // Build the overlay with only the fields that are explicitly present.
      // Using { provider: provider!, model: model! } would write `undefined`
      // for absent fields, which spreads over and erases DEFAULTS values.
      const brainOverlay: Partial<UnevenConfig['brain']> = {}
      if (provider !== undefined) brainOverlay.provider    = provider as UnevenConfig['brain']['provider']
      if (model    !== undefined) brainOverlay.model       = model
      if (temp     !== undefined) brainOverlay.temperature = temp
      if (maxTok   !== undefined) brainOverlay.maxTokens   = maxTok
      result.brain = brainOverlay as UnevenConfig['brain']

      const localSrc = extractSection(brainSrc, 'local')
      if (localSrc) {
        result.brain.local = {}
        const threads       = numVal(localSrc, 'threads')
        const gpuLayers     = numVal(localSrc, 'gpuLayers')
        const unloadTimeout = numVal(localSrc, 'unloadTimeout')
        if (threads       !== undefined) result.brain.local.threads       = threads
        if (gpuLayers     !== undefined) result.brain.local.gpuLayers     = gpuLayers
        if (unloadTimeout !== undefined) result.brain.local.unloadTimeout = unloadTimeout
      }
    }
  }

  // knowledge
  const knowledgeSrc = extractSection(src, 'knowledge')
  if (knowledgeSrc) {
    const dirs  = arrVal(knowledgeSrc, 'dirs')
    const files = arrVal(knowledgeSrc, 'files')
    const urls  = arrVal(knowledgeSrc, 'urls')
    if (dirs ?? files ?? urls) {
      result.knowledge = {}
      if (dirs)  result.knowledge.dirs  = dirs
      if (files) result.knowledge.files = files
      if (urls)  result.knowledge.urls  = urls
    }
  }

  // watch
  const watchSrc = extractSection(src, 'watch')
  if (watchSrc) {
    const terminal         = strVal(watchSrc, 'terminal')
    const terminals        = arrVal(watchSrc, 'terminals')
    const ignorePatterns   = arrVal(watchSrc, 'ignorePatterns')
    const autoFix          = boolVal(watchSrc, 'autoFix')
    const confirmBeforeFix = boolVal(watchSrc, 'confirmBeforeFix')
    const alertOnly        = boolVal(watchSrc, 'alertOnly')
    const dirs             = arrVal(watchSrc, 'dirs')
    if (terminal ?? terminals ?? ignorePatterns ?? autoFix ?? confirmBeforeFix ?? alertOnly ?? dirs) {
      result.watch = {}
      if (terminal                  !== undefined) result.watch.terminal         = terminal
      if (terminals)                               result.watch.terminals        = terminals
      if (ignorePatterns)                          result.watch.ignorePatterns   = ignorePatterns
      if (autoFix                   !== undefined) result.watch.autoFix          = autoFix
      if (confirmBeforeFix          !== undefined) result.watch.confirmBeforeFix = confirmBeforeFix
      if (alertOnly                 !== undefined) result.watch.alertOnly        = alertOnly
      if (dirs)                                    result.watch.dirs             = dirs
    }
  }

  // log
  const logSrc = extractSection(src, 'log')
  if (logSrc) {
    const logPath          = strVal(logSrc, 'path')
    const append           = boolVal(logSrc, 'append')
    const includeTimestamp = boolVal(logSrc, 'includeTimestamp')
    const includeDiff      = boolVal(logSrc, 'includeDiff')
    if (logPath ?? append ?? includeTimestamp ?? includeDiff) {
      result.log = {}
      if (logPath           !== undefined) result.log.path             = logPath
      if (append            !== undefined) result.log.append           = append
      if (includeTimestamp  !== undefined) result.log.includeTimestamp = includeTimestamp
      if (includeDiff       !== undefined) result.log.includeDiff      = includeDiff
    }
  }

  // notifications
  const notificationsSrc = extractSection(src, 'notifications')
  if (notificationsSrc) {
    const webhookUrl  = strVal(notificationsSrc, 'webhookUrl')
    const minSeverity = strVal(notificationsSrc, 'minSeverity') as 'error' | 'warning' | undefined
    if (webhookUrl ?? minSeverity) {
      result.notifications = {}
      if (webhookUrl)  result.notifications.webhookUrl  = webhookUrl
      if (minSeverity) result.notifications.minSeverity = minSeverity
    }
  }

  // pentester (top-level scalar fields only; nested objects are rare to change)
  const pentesterSrc = extractSection(src, 'pentester')
  if (pentesterSrc) {
    const enabled  = boolVal(pentesterSrc, 'enabled')
    const mode     = strVal(pentesterSrc, 'mode') as UnevenConfig['pentester'] extends infer P
      ? P extends { mode?: infer M } ? M : never : never
    const severity = strVal(pentesterSrc, 'severity') as UnevenConfig['pentester'] extends infer P
      ? P extends { severity?: infer S } ? S : never : never
    if (enabled ?? mode ?? severity) {
      result.pentester = {}
      if (enabled  !== undefined) result.pentester.enabled  = enabled
      if (mode)                   result.pentester.mode     = mode
      if (severity)               result.pentester.severity = severity
    }
  }

  return Object.keys(result).length > 0 ? result : null
}

/**
 * Parse uneven.config.ts and sync any changes into .uneven/config.json.
 * Called automatically at the top of loadConfig() — the user never has to
 * re-run `uneven init` just because they edited the TS config file.
 */
async function syncConfigFromTs(): Promise<void> {
  const overlay = await parseConfigTs()
  if (!overlay) return

  let current: Partial<UnevenConfig> = {}
  let currentJson = ''
  try {
    currentJson = await fs.readFile(CONFIG_FILE, 'utf-8')
    current = JSON.parse(currentJson) as Partial<UnevenConfig>
  } catch { /* config.json absent — will be created */ }

  const merged: UnevenConfig = {
    brain: {
      ...DEFAULTS.brain,
      ...current.brain,
      ...overlay.brain,
      local: {
        ...DEFAULTS.brain.local,
        ...current.brain?.local,
        ...overlay.brain?.local,
      },
    },
    knowledge: { ...DEFAULTS.knowledge, ...current.knowledge, ...overlay.knowledge },
    watch:     { ...DEFAULTS.watch,     ...current.watch,     ...overlay.watch },
    log:       { ...DEFAULTS.log,       ...current.log,       ...overlay.log },
    ...((overlay.pentester ?? current.pentester)
      ? { pentester: { ...current.pentester, ...overlay.pentester } }
      : {}),
    ...((overlay.notifications ?? current.notifications)
      ? { notifications: { ...current.notifications, ...overlay.notifications } }
      : {}),
  }

  const mergedJson = JSON.stringify(merged, null, 2)
  if (mergedJson !== currentJson) {
    await fs.mkdir('.uneven', { recursive: true })
    // Atomic write: write to tmp then rename so a SIGKILL mid-write never
    // produces a partially-written config.json that wipes the user's settings.
    const tmp = CONFIG_FILE + '.tmp'
    await fs.writeFile(tmp, mergedJson)
    await fs.rename(tmp, CONFIG_FILE)
  }
}

/**
 * Validate and sanitize configuration object.
 * Fixes out-of-range values and ensures correct types.
 */
export function validateConfig(config: any): UnevenConfig {
  const c = { ...DEFAULTS, ...config }

  // brain
  if (!['local', 'openai', 'claude', 'gemini', 'ollama'].includes(c.brain.provider)) {
    c.brain.provider = DEFAULTS.brain.provider
  }
  c.brain.model = typeof c.brain.model === 'string' ? c.brain.model : DEFAULTS.brain.model
  
  // temperature: 0.0 to 2.0
  if (typeof c.brain.temperature !== 'number' || isNaN(c.brain.temperature)) {
    c.brain.temperature = DEFAULTS.brain.temperature
  } else {
    c.brain.temperature = Math.max(0, Math.min(2, c.brain.temperature))
  }

  // maxTokens: positive integer
  if (typeof c.brain.maxTokens !== 'number' || c.brain.maxTokens <= 0) {
    c.brain.maxTokens = DEFAULTS.brain.maxTokens
  }

  // local
  if (c.brain.local) {
    if (typeof c.brain.local.threads !== 'number' || c.brain.local.threads <= 0) {
      c.brain.local.threads = DEFAULTS.brain.local!.threads
    }
    if (typeof c.brain.local.gpuLayers !== 'number' || c.brain.local.gpuLayers < 0) {
      c.brain.local.gpuLayers = DEFAULTS.brain.local!.gpuLayers
    }
    if (typeof c.brain.local.unloadTimeout !== 'number' || c.brain.local.unloadTimeout < 0) {
      c.brain.local.unloadTimeout = DEFAULTS.brain.local!.unloadTimeout
    }
  }

  // knowledge
  if (!Array.isArray(c.knowledge.dirs))  c.knowledge.dirs  = DEFAULTS.knowledge!.dirs
  if (!Array.isArray(c.knowledge.files)) c.knowledge.files = DEFAULTS.knowledge!.files
  if (!Array.isArray(c.knowledge.urls))  c.knowledge.urls  = DEFAULTS.knowledge!.urls

  // watch
  if (typeof c.watch.autoFix !== 'boolean')          c.watch.autoFix          = DEFAULTS.watch!.autoFix
  if (typeof c.watch.confirmBeforeFix !== 'boolean') c.watch.confirmBeforeFix = DEFAULTS.watch!.confirmBeforeFix
  if (!Array.isArray(c.watch.dirs))                  c.watch.dirs             = DEFAULTS.watch!.dirs

  // notifications
  if (c.notifications) {
    if (c.notifications.webhookUrl && typeof c.notifications.webhookUrl !== 'string') {
      delete c.notifications.webhookUrl
    }
    if (c.notifications.minSeverity && !['error', 'warning'].includes(c.notifications.minSeverity)) {
      c.notifications.minSeverity = 'error'
    }
  }

  return c as UnevenConfig
}

// ─── Public API ───────────────────────────────────────────────────────────────

/**
 * Load Uneven config from .uneven/config.json.
 * Automatically syncs uneven.config.ts → config.json first, so any edits
 * to the TS file are reflected without re-running `uneven init`.
 * Falls back to defaults if neither file exists (e.g. before `uneven init`).
 */
export async function loadConfig(overrides?: Partial<UnevenConfig>): Promise<UnevenConfig> {
  await syncConfigFromTs()

  let config: UnevenConfig
  try {
    const raw = await fs.readFile(CONFIG_FILE, 'utf-8')
    const parsed = JSON.parse(raw) as Partial<UnevenConfig>
    config = validateConfig(parsed)
  } catch {
    config = DEFAULTS
  }

  // Apply runtime overrides (e.g. from CLI flags)
  if (overrides) {
    if (overrides.brain) {
      config.brain = { ...config.brain, ...overrides.brain }
    }
    if (overrides.knowledge) {
      config.knowledge = { ...config.knowledge, ...overrides.knowledge }
    }
    // Re-validate after overrides
    config = validateConfig(config)
  }

  return config
}

/**
 * Persist config to .uneven/config.json.
 * Called by `uneven init` after the user selects a provider.
 */
export async function saveConfig(config: UnevenConfig): Promise<void> {
  await fs.mkdir('.uneven', { recursive: true })
  const tmp = CONFIG_FILE + '.tmp'
  await fs.writeFile(tmp, JSON.stringify(config, null, 2))
  await fs.rename(tmp, CONFIG_FILE)
}

/**
 * Return a short label for the active brain, used in CLI status lines.
 * Examples: "claude (claude-sonnet-4-6) — API", "local (llama-3.2-1b-q8) — offline"
 */
export function brainLabel(provider: string, model: string): string {
  const mode = provider === 'local' ? 'offline' : 'API'
  return `${provider} (${model}) — ${mode}`
}
