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
import * as path from 'path'
import type { UnevenConfig } from '../../../types/index.js'

const CONFIG_FILE    = '.uneven/config.json'
const TS_CONFIG_FILE = 'uneven.config.ts'

/**
 * Ascending search for project root. 
 * Looks for .uneven/ directory or uneven.config.ts.
 * Falls back to process.cwd() if not found.
 */
export async function findProjectRoot(startDir: string = process.cwd()): Promise<string> {
  let current = path.resolve(startDir)
  const root = path.parse(current).root

  while (current !== root) {
    const indicators = [
      path.join(current, '.uneven'),
      path.join(current, TS_CONFIG_FILE)
    ]
    
    for (const ind of indicators) {
      try {
        await fs.access(ind)
        return current
      } catch { /* continue */ }
    }
    
    const parent = path.dirname(current)
    if (parent === current) break
    current = parent
  }
  
  return process.cwd()
}

const DEFAULTS: UnevenConfig = {
  brain: { 
    provider: 'local', 
    model: 'llama-3.2-1b-q4',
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
  proactive: { enabled: true, autoFix: true, confirmBeforeFix: false, dirs: ['./src'], ignore: [], vendor: [] },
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

/**
 * Extract multiple object bodies from an array section (e.g. brain: [ {..}, {..} ])
 */
function extractBlocks(src: string, key: string): string[] {
  const re = new RegExp(`\\b${key}\\s*:\\s*\\[`)
  const m = re.exec(src)
  if (!m) return []

  const blocks: string[] = []
  let depth = 0
  let start = -1
  let inStr = false
  let strChar = ''

  for (let i = m.index + m[0].length - 1; i < src.length; i++) {
    const ch = src[i]
    if (inStr) {
      if (ch === strChar) {
        let backslashes = 0
        let k = i - 1
        while (k >= 0 && src[k] === '\\') { backslashes++; k-- }
        if (backslashes % 2 === 0) inStr = false
      }
      continue
    }
    if (ch === '"' || ch === "'" || ch === '`') { inStr = true; strChar = ch; continue }
    
    if (ch === '{') {
      if (depth === 0) start = i + 1
      depth++
    } else if (ch === '}') {
      depth--
      if (depth === 0) blocks.push(src.slice(start, i))
    } else if (ch === ']' && depth === 0) {
      break
    }
  }
  return blocks
}

function strVal(section: string, key: string): string | undefined {
  const m = section.match(new RegExp(`\\b${key}\\s*:\\s*(['"\`])(.*?)\\1`))
  return m?.[2]
}

function numVal(section: string, key: string): number | undefined {
  const m = section.match(new RegExp(`\\b${key}\\s*:\\s*([\\d.]+)`))
  return m ? parseFloat(m[1]) : undefined
}

function boolVal(section: string, key: string): boolean | undefined {
  const m = section.match(new RegExp(`\\b${key}\\s*:\\s*(true|false)`))
  return m ? m[1] === 'true' : undefined
}

function mapVal(section: string): Record<string, string> {
  const map: Record<string, string> = {}
  const rx = /\b(\w+)\s*:\s*(['"`])(.*?)\2/g
  let m
  while ((m = rx.exec(section)) !== null) {
    map[m[1]] = m[3]
  }
  return map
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
async function parseConfigTs(projectRoot: string): Promise<Partial<UnevenConfig> | null> {
  let src: string
  try {
    src = await fs.readFile(path.join(projectRoot, TS_CONFIG_FILE), 'utf-8')
  } catch {
    return null
  }

  const result: Partial<UnevenConfig> = {}

  // brain (single or array)
  const brainBlocks = extractBlocks(src, 'brain')
  if (brainBlocks.length > 0) {
    result.brains = brainBlocks.map(block => {
      const id = strVal(block, 'id')
      const provider = strVal(block, 'provider') as UnevenConfig['brain']['provider']
      const model = strVal(block, 'model')
      const temp = numVal(block, 'temperature')
      const maxTok = numVal(block, 'maxTokens')
      const brain: any = { provider, model }
      if (id) brain.id = id
      if (temp !== undefined) brain.temperature = temp
      if (maxTok !== undefined) brain.maxTokens = maxTok

      const localSrc = extractSection(block, 'local')
      if (localSrc) {
        brain.local = {}
        const threads = numVal(localSrc, 'threads')
        const gpuLayers = numVal(localSrc, 'gpuLayers')
        const unloadTimeout = numVal(localSrc, 'unloadTimeout')
        if (threads !== undefined) brain.local.threads = threads
        if (gpuLayers !== undefined) brain.local.gpuLayers = gpuLayers
        if (unloadTimeout !== undefined) brain.local.unloadTimeout = unloadTimeout
      }
      return brain
    })
    // For compatibility during sync, we'll use the first one as primary
    result.brain = result.brains[0]
  } else {
    const brainSrc = extractSection(src, 'brain')
    if (brainSrc) {
      const provider = strVal(brainSrc, 'provider') as UnevenConfig['brain']['provider'] | undefined
      const model    = strVal(brainSrc, 'model')
      const temp     = numVal(brainSrc, 'temperature')
      const maxTok   = numVal(brainSrc, 'maxTokens')
      if ([provider, model, temp, maxTok].some(v => v !== undefined)) {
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
  }

  // routing
  const routingSrc = extractSection(src, 'routing')
  if (routingSrc) {
    result.routing = mapVal(routingSrc)
  }

  // knowledge
  const knowledgeSrc = extractSection(src, 'knowledge')
  if (knowledgeSrc) {
    const dirs  = arrVal(knowledgeSrc, 'dirs')
    const files = arrVal(knowledgeSrc, 'files')
    const urls  = arrVal(knowledgeSrc, 'urls')
    const dbSrc = extractSection(knowledgeSrc, 'db')
    
    if ([dirs, files, urls, dbSrc].some(v => v !== undefined)) {
      result.knowledge = {}
      if (dirs)  result.knowledge.dirs  = dirs
      if (files) result.knowledge.files = files
      if (urls)  result.knowledge.urls  = urls
      
      if (dbSrc) {
        const url    = strVal(dbSrc, 'url')
        const tables = arrVal(dbSrc, 'tables')
        if (url || tables) {
          result.knowledge.db = {}
          if (url)    result.knowledge.db.url = url
          if (tables) result.knowledge.db.tables = tables
        }
      }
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
    if ([terminal, terminals, ignorePatterns, autoFix, confirmBeforeFix, alertOnly, dirs].some(v => v !== undefined)) {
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

  // proactive
  const proactiveSrc = extractSection(src, 'proactive')
  if (proactiveSrc) {
    const enabled          = boolVal(proactiveSrc, 'enabled')
    const autoFix          = boolVal(proactiveSrc, 'autoFix')
    const confirmBeforeFix = boolVal(proactiveSrc, 'confirmBeforeFix')
    const dirs             = arrVal(proactiveSrc, 'dirs')
    const ignore           = arrVal(proactiveSrc, 'ignore')
    if ([enabled, autoFix, confirmBeforeFix, dirs, ignore].some(v => v !== undefined)) {
      result.proactive = {
        enabled: enabled ?? true,
        autoFix: autoFix ?? true,
        confirmBeforeFix: confirmBeforeFix ?? false,
        dirs: dirs ?? [],
        ignore: ignore ?? [],
        vendor: []
      }
    }

  }


  // log
  const logSrc = extractSection(src, 'log')
  if (logSrc) {
    const logPath          = strVal(logSrc, 'path')
    const append           = boolVal(logSrc, 'append')
    const includeTimestamp = boolVal(logSrc, 'includeTimestamp')
    const includeDiff      = boolVal(logSrc, 'includeDiff')
    if ([logPath, append, includeTimestamp, includeDiff].some(v => v !== undefined)) {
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
    if (webhookUrl || minSeverity) {
      (result as any).notifications = {}
      if (webhookUrl) (result as any).notifications.webhookUrl = webhookUrl
      if (minSeverity) (result as any).notifications.minSeverity = minSeverity
    }
  }

  // security
  const securitySrc = extractSection(src, 'security')
  if (securitySrc) {
    const mask  = arrVal(securitySrc, 'mask')
    const block = arrVal(securitySrc, 'block')
    if (mask || block) {
      result.security = {}
      if (mask)  result.security.mask  = mask
      if (block) result.security.block = block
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
    if ([enabled, mode, severity].some(v => v !== undefined)) {
      result.pentester = {}
      if (enabled  !== undefined) result.pentester.enabled  = enabled
      if (mode)                   result.pentester.mode     = mode
      if (severity)               result.pentester.severity = severity
    }
  }

  // remoteShell
  const remoteShellSrc = extractSection(src, 'remoteShell')
  if (remoteShellSrc) {
    const port   = numVal(remoteShellSrc, 'port')
    const secret = strVal(remoteShellSrc, 'secret')
    if (port !== undefined || secret !== undefined) {
      result.remoteShell = {} as any
      if (port !== undefined)   result.remoteShell!.port = port
      if (secret !== undefined) result.remoteShell!.secret = secret
      
      const httpsSrc = extractSection(remoteShellSrc, 'https')
      if (httpsSrc) {
        const cert = strVal(httpsSrc, 'cert')
        const key  = strVal(httpsSrc, 'key')
        if (cert && key) {
          result.remoteShell!.https = { cert, key }
        }
      }
    }
  }

  return Object.keys(result).length > 0 ? result : null
}

/**
 * Parse uneven.config.ts and sync any changes into .uneven/config.json.
 * Called automatically at the top of loadConfig() — the user never has to
 * re-run `uneven init` just because they edited the TS config file.
 */
async function syncConfigFromTs(projectRoot: string): Promise<void> {
  const overlay = await parseConfigTs(projectRoot)
  if (!overlay) return

  const configFile = path.join(projectRoot, CONFIG_FILE)
  let current: Partial<UnevenConfig> = {}
  let currentJson = ''
  try {
    currentJson = await fs.readFile(configFile, 'utf-8')
    current = JSON.parse(currentJson) as Partial<UnevenConfig>
  } catch { /* config.json absent — will be created */ }

  const merged: UnevenConfig = {
    brain: overlay.brain || current.brain || DEFAULTS.brain,
    brains: overlay.brains || current.brains,
    routing: overlay.routing || current.routing,
    knowledge: { ...DEFAULTS.knowledge, ...current.knowledge, ...overlay.knowledge },
    watch:     { ...DEFAULTS.watch,     ...current.watch,     ...overlay.watch },
    log:       { ...DEFAULTS.log,       ...current.log,       ...overlay.log },
    ...((overlay.pentester ?? current.pentester)
      ? { pentester: { ...current.pentester, ...overlay.pentester } }
      : {}),
    ...((overlay.proactive ?? current.proactive)
      ? { proactive: { ...DEFAULTS.proactive, ...current.proactive, ...overlay.proactive } }
      : {}),
    ...((overlay.notifications ?? current.notifications)

      ? { notifications: { ...current.notifications, ...overlay.notifications } }
      : {}),
    ...((overlay.security ?? current.security)
      ? { security: { ...current.security, ...overlay.security } }
      : {}),
    ...((overlay.remoteShell ?? current.remoteShell)
      ? { remoteShell: { port: 4242, ...current.remoteShell, ...overlay.remoteShell } as any }
      : {}),
  }

  // ─── Phase 8: Pro/Team Gate ───────────────────────────────────────────────
  if (merged.brains && merged.brains.length > 1) {
    const { requirePro } = await import('../license/gate.js')
    await requirePro()
  }
  // ──────────────────────────────────────────────────────────────────────────

  const mergedJson = JSON.stringify(merged, null, 2)
  if (mergedJson !== currentJson) {
    await fs.mkdir(path.join(projectRoot, '.uneven'), { recursive: true })
    const tmp = configFile + '.tmp'
    await fs.writeFile(tmp, mergedJson)
    await fs.rename(tmp, configFile)
  }
}

/**
 * Validate and sanitize configuration object.
 * Fixes out-of-range values and ensures correct types.
 */
export function validateConfig(config: any): UnevenConfig {
  const c = { ...DEFAULTS, ...config }

  // brains
  if (Array.isArray(c.brains)) {
    c.brains = c.brains.map((b: any) => validateBrain(b))
  }
  
  // brain
  c.brain = validateBrain(c.brain)


  // knowledge
  if (!Array.isArray(c.knowledge.dirs))  c.knowledge.dirs  = DEFAULTS.knowledge!.dirs
  if (!Array.isArray(c.knowledge.files)) c.knowledge.files = DEFAULTS.knowledge!.files
  if (!Array.isArray(c.knowledge.urls))  c.knowledge.urls  = DEFAULTS.knowledge!.urls

  // watch
  if (typeof c.watch.autoFix !== 'boolean')          c.watch.autoFix          = DEFAULTS.watch!.autoFix
  if (typeof c.watch.confirmBeforeFix !== 'boolean') c.watch.confirmBeforeFix = DEFAULTS.watch!.confirmBeforeFix
  if (!Array.isArray(c.watch.dirs))                  c.watch.dirs             = DEFAULTS.watch!.dirs

  // proactive
  if (!c.proactive) c.proactive = DEFAULTS.proactive
  if (typeof c.proactive.enabled !== 'boolean')          c.proactive.enabled          = DEFAULTS.proactive!.enabled
  if (typeof c.proactive.autoFix !== 'boolean')          c.proactive.autoFix          = DEFAULTS.proactive!.autoFix
  if (typeof c.proactive.confirmBeforeFix !== 'boolean') c.proactive.confirmBeforeFix = DEFAULTS.proactive!.confirmBeforeFix
  if (!Array.isArray(c.proactive.dirs))                  c.proactive.dirs             = DEFAULTS.proactive!.dirs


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

function validateBrain(brain: any): any {
  const b = { ...brain }
  if (!['local', 'openai', 'claude', 'gemini', 'ollama', 'deepseek', 'mistral', 'groq'].includes(b.provider)) {
    b.provider = DEFAULTS.brain.provider
  }
  b.model = typeof b.model === 'string' ? b.model : DEFAULTS.brain.model
  
  // temperature: 0.0 to 2.0
  if (typeof b.temperature !== 'number' || isNaN(b.temperature)) {
    b.temperature = DEFAULTS.brain.temperature
  } else {
    b.temperature = Math.max(0, Math.min(2, b.temperature))
  }

  // maxTokens: positive integer
  if (typeof b.maxTokens !== 'number' || b.maxTokens <= 0) {
    b.maxTokens = DEFAULTS.brain.maxTokens
  }

  // local
  if (b.local) {
    if (typeof b.local.threads !== 'number' || b.local.threads <= 0) {
      b.local.threads = DEFAULTS.brain.local!.threads
    }
    if (typeof b.local.gpuLayers !== 'number' || b.local.gpuLayers < 0) {
      b.local.gpuLayers = DEFAULTS.brain.local!.gpuLayers
    }
    if (typeof b.local.unloadTimeout !== 'number' || b.local.unloadTimeout < 0) {
      b.local.unloadTimeout = DEFAULTS.brain.local!.unloadTimeout
    }
  }
  return b
}


// ─── Public API ───────────────────────────────────────────────────────────────

/**
 * Load Uneven config from .uneven/config.json.
 * Automatically syncs uneven.config.ts → config.json first, so any edits
 * to the TS file are reflected without re-running `uneven init`.
 * Falls back to defaults if neither file exists (e.g. before `uneven init`).
 */
export async function loadConfig(overrides?: Partial<UnevenConfig>, projectRoot?: string, command?: string): Promise<UnevenConfig> {
  const root = projectRoot || await findProjectRoot()
  await syncConfigFromTs(root)

  let config: UnevenConfig
  const configFile = path.join(root, CONFIG_FILE)
  try {
    const raw = await fs.readFile(configFile, 'utf-8')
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

  // ─── Phase 8: Command Routing ───────────────────────────────────────────────
  if (command && config.brains && config.brains.length > 0 && config.routing) {
    const targetBrainId = config.routing[command]
    if (targetBrainId) {
      const selectedBrain = config.brains.find(b => b.id === targetBrainId)
      if (selectedBrain) {
        // Use the selected brain as primary for this session
        config.brain = selectedBrain
      }
    }
  }
  // ──────────────────────────────────────────────────────────────────────────

  return config
}

/**
 * Persist config to .uneven/config.json.
 * Called by `uneven init` after the user selects a provider.
 */
export async function saveConfig(config: UnevenConfig, projectRoot?: string): Promise<void> {
  const root = projectRoot || await findProjectRoot()
  const configFile = path.join(root, CONFIG_FILE)
  await fs.mkdir(path.join(root, '.uneven'), { recursive: true })
  const tmp = configFile + '.tmp'
  await fs.writeFile(tmp, JSON.stringify(config, null, 2))
  await fs.rename(tmp, configFile)
}

// Display names for local model ids — keep in sync with init/constants LOCAL_MODEL_CATALOG
const LOCAL_MODEL_LABELS: Record<string, string> = {
  'llama-3.2-1b-q4':      'Llama 3.2 1B Q4',
  'qwen-2.5-1.5b-q8':     'Qwen 2.5 1.5B Q8',
  'deepseek-r1-1.5b-q8':  'DeepSeek-R1 1.5B Q8',
  'gemma-3-1b-q8':         'Gemma 3 1B Q8',
  'smollm2-1.7b-q8':       'SmolLM2 1.7B Q8',
  'phi-4-mini-q4':          'Phi-4 Mini 3.8B Q4',
  'qwen-2.5-3b-q4':         'Qwen 2.5 3B Q4',
}

// Examples: "Claude (claude-sonnet-4-6) — API", "Snatchy (Llama 3.2 1B Q8) — offline"
export function brainLabel(provider: string, model: string): string {
  if (provider === 'local') {
    const modelLabel = LOCAL_MODEL_LABELS[model] ?? model
    return `Snatchy (${modelLabel}) — offline`
  }
  const providerLabel = provider.charAt(0).toUpperCase() + provider.slice(1)
  return `${providerLabel} (${model}) — API`
}
