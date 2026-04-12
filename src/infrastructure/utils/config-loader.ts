/**
 * Runtime config loader
 *
 * Reads .uneven/config.json, written by `uneven init`.
 * Falls back to safe defaults when the file is missing.
 *
 * Note: uneven.config.ts is the human-readable source of truth, but it
 * cannot be imported at runtime without a TypeScript compiler. The JSON
 * copy is generated at init time and kept in sync.
 */

import * as fs from 'fs/promises'
import type { UnevenConfig } from '../../../types/index.js'

const CONFIG_FILE = '.uneven/config.json'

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

/**
 * Load Uneven config from .uneven/config.json.
 * Falls back to defaults if the file does not exist (e.g. before `uneven init`).
 */
export async function loadConfig(overrides?: Partial<UnevenConfig>): Promise<UnevenConfig> {
  let config: UnevenConfig
  try {
    const raw = await fs.readFile(CONFIG_FILE, 'utf-8')
    const parsed = JSON.parse(raw) as Partial<UnevenConfig>
    
    config = {
      brain:     { ...DEFAULTS.brain,     ...parsed.brain },
      knowledge: { ...DEFAULTS.knowledge, ...parsed.knowledge },
      watch:     { ...DEFAULTS.watch,     ...parsed.watch },
      log:       { ...DEFAULTS.log,       ...parsed.log },
      ...(parsed.pentester ? { pentester: parsed.pentester } : {}),
    }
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
  }

  return config
}

/**
 * Persist config to .uneven/config.json.
 * Called by `uneven init` after the user selects a provider.
 */
export async function saveConfig(config: UnevenConfig): Promise<void> {
  await fs.mkdir('.uneven', { recursive: true })
  await fs.writeFile(CONFIG_FILE, JSON.stringify(config, null, 2))
}

/**
 * Return a short label for the active brain, used in CLI status lines.
 * Examples: "claude (claude-sonnet-4-6) — API", "local (llama-3.2-1b-q8) — offline"
 */
export function brainLabel(provider: string, model: string): string {
  const mode = provider === 'local' ? 'offline' : 'API'
  return `${provider} (${model}) — ${mode}`
}
