import * as crypto from 'crypto'
import { CycloneDXLicense, CycloneDXHash } from '../interfaces/sbom.js'

/**
 * Generates a URN UUID for SBOM serial numbers.
 */
export function urnUuid(): string {
  const hex = crypto.randomBytes(16).toString('hex')
  return `urn:uuid:${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`
}

/**
 * Normalizes an SPDX license string into CycloneDX license format.
 */
export function normalizeLicense(spdx: string | undefined): CycloneDXLicense[] {
  if (!spdx) return []
  return spdx.split(/\s+OR\s+/i).map(id => ({ license: { id: id.trim() } }))
}

/**
 * Maps lockfile integrity hashes to CycloneDX hash algorithms.
 */
export function mapIntegrityToCycloneHash(integrity: string): CycloneDXHash | null {
  if (!integrity) return null
  const [alg, b64] = integrity.split('-')
  if (!alg || !b64) return null

  const algMap: Record<string, CycloneDXHash['alg']> = {
    sha1: 'SHA-1',
    sha256: 'SHA-256',
    sha512: 'SHA-512',
  }

  const cycloneAlg = algMap[alg.toLowerCase()]
  return cycloneAlg ? { alg: cycloneAlg, content: b64 } : null
}

/**
 * Parses Python requirements.txt format.
 */
export function parsePythonRequirements(content: string): Array<{ name: string; version: string }> {
  const results: Array<{ name: string; version: string }> = []
  for (const line of content.split('\n')) {
    const m = /^([a-z][a-z0-9_-]*)\s*(?:==|<=|>=|~=|!=)\s*([\d.]+)/i.exec(line.trim())
    if (m) {
      results.push({ name: m[1], version: m[2] })
    }
  }
  return results
}

/**
 * Parses Rust Cargo.toml simple dependency format.
 */
export function parseCargoDeps(content: string): Array<{ name: string; version: string }> {
  const results: Array<{ name: string; version: string }> = []
  let inDeps = false
  for (const line of content.split('\n')) {
    if (/^\[(?:dependencies|dev-dependencies)\]/.test(line)) { inDeps = true; continue }
    if (/^\[/.test(line)) { inDeps = false; continue }
    if (!inDeps) continue
    const m = /^([a-z][a-z0-9_-]*)\s*=\s*"([^"]+)"/.exec(line)
    if (m) {
      results.push({ name: m[1], version: m[2].replace(/^[^0-9]*/, '') })
    }
  }
  return results
}

/**
 * Parses Cargo.lock (TOML-like) to extract versions and checksums.
 */
export function parseCargoLock(content: string): Array<{ name: string; version: string; hash?: string; deps?: string[] }> {
  const packages: Array<{ name: string; version: string; hash?: string; deps?: string[] }> = []
  const blocks = content.split('[[package]]').slice(1)

  for (const block of blocks) {
    const nameMatch = /name\s*=\s*"([^"]+)"/.exec(block)
    const verMatch  = /version\s*=\s*"([^"]+)"/.exec(block)
    const hashMatch = /checksum\s*=\s*"([^"]+)"/.exec(block)
    
    if (nameMatch && verMatch) {
      const deps: string[] = []
      const depBlockMatch = /dependencies\s*=\s*\[([\s\S]*?)\]/.exec(block)
      if (depBlockMatch) {
        const depLines = depBlockMatch[1].split(',')
        for (const dl of depLines) {
          const dm = /"([^"\s]+)/.exec(dl)
          if (dm) deps.push(dm[1])
        }
      }

      packages.push({
        name: nameMatch[1],
        version: verMatch[1],
        hash: hashMatch?.[1],
        deps
      })
    }
  }
  return packages
}

/**
 * Parses poetry.lock (TOML-like) for Python project integrity.
 */
export function parsePoetryLock(content: string): Array<{ name: string; version: string; hash?: string }> {
  const packages: Array<{ name: string; version: string; hash?: string }> = []
  const blocks = content.split('[[package]]').slice(1)

  for (const block of blocks) {
    const nameMatch = /name\s*=\s*"([^"]+)"/.exec(block)
    const verMatch  = /version\s*=\s*"([^"]+)"/.exec(block)
    
    if (nameMatch && verMatch) {
      packages.push({
        name: nameMatch[1],
        version: verMatch[1]
      })
    }
  }
  return packages
}
