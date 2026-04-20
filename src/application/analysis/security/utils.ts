import * as fs from 'fs/promises'
import * as path from 'path'
import { SecurityFinding, SKIP_DIRS, CODE_EXTENSIONS, MAX_FILE_SIZE } from './types.js'

/**
 * Shannon entropy — flags high-randomness strings (tokens, keys).
 */
export function shannonEntropy(s: string): number {
  const freq: Record<string, number> = {}
  for (const c of s) freq[c] = (freq[c] ?? 0) + 1
  let entropy = 0
  for (const count of Object.values(freq)) {
    const p = count / s.length
    entropy -= p * Math.log2(p)
  }
  return entropy
}

/**
 * True if the string looks like a real high-entropy secret (not a placeholder).
 */
export function isHighEntropy(value: string): boolean {
  if (value.length < 16) return false
  const entropy = shannonEntropy(value)
  // Typical real tokens: entropy > 3.5 (base64/hex)
  // Placeholders like "your-api-key-here": entropy < 3.2
  return entropy > 3.5
}

/**
 * Recursive file walker that finds relevant code files.
 */
export async function walkDir(dir: string, found: string[] = []): Promise<string[]> {
  let entries: import('fs').Dirent[]
  try {
    entries = await fs.readdir(dir, { withFileTypes: true })
  } catch {
    return found
  }

  for (const entry of entries) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) await walkDir(full, found)
    } else if (entry.isFile() && CODE_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) {
      found.push(full)
    }
  }
  return found
}

/**
 * Safely reads a file if it doesn't exceed the size limit.
 */
export async function readFileSafe(filePath: string): Promise<string | null> {
  try {
    const stat = await fs.stat(filePath)
    if (stat.size > MAX_FILE_SIZE) return null
    return await fs.readFile(filePath, 'utf-8')
  } catch {
    return null
  }
}

/**
 * Deduplicates findings based on type, file, line, and value.
 */
export function dedup(findings: SecurityFinding[]): SecurityFinding[] {
  const seen = new Set<string>()
  return findings.filter(f => {
    const key = `${f.type}|${f.file ?? ''}|${f.line ?? 0}|${f.match ?? ''}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

/**
 * Simple semver ≤ comparison.
 */
export function semverLte(a: string, b: string): boolean {
  // Strip pre-release / build-metadata suffixes before comparing
  // e.g. "1.0.0-rc.1" → "1.0.0", "4.17.20-beta" → "4.17.20"
  const clean = (v: string) => v.replace(/[-+].*$/, '')
  const pa = clean(a).split('.').map(Number)
  const pb = clean(b).split('.').map(Number)
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const na = pa[i] ?? 0
    const nb = pb[i] ?? 0
    if (na < nb) return true
    if (na > nb) return false
  }
  return true  // equal
}
