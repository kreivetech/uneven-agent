import * as readline from 'readline/promises'
import chalk from 'chalk'
import { t, blank } from '../../theme.js'
import { LOCAL_MODEL_CATALOG } from './constants.js'
import type { LocalModelEntry } from './types.js'

export async function promptLocalModel(recommendedId?: string): Promise<LocalModelEntry> {
  LOCAL_MODEL_CATALOG.forEach((m, i) => {
    let tag = ''
    if (m.id === recommendedId) tag = t.bright('  (Recommended)')
    else if (i === 0 && !recommendedId) tag = chalk.green('  (default)')
    
    const info = t.dim(`RAM: ${m.ram.padEnd(10)}  Storage: ${m.storage}`)
    console.log(`  ${t.dim(`${i + 1}`)}  ${t.accent(m.label.padEnd(28))}  ${info}${tag}`)
  })
  blank()

  const rl = readline.createInterface({ input: process.stdin, output: process.stdout })
  let raw: string
  try {
    raw = (await rl.question(t.accent(`  Model [1-${LOCAL_MODEL_CATALOG.length}]: `))).trim()
  } finally {
    rl.close()
  }

  const index = parseInt(raw) - 1
  return LOCAL_MODEL_CATALOG[index] ?? LOCAL_MODEL_CATALOG[0]
}
