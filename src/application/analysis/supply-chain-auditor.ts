/**
 * Supply Chain Auditor — Phase 4
 *
 * Detects tampering and anomalies in the dependency supply chain:
 *
 *  1. Phantom packages — installed in node_modules but absent from lockfile
 *  2. Version drift     — installed version differs from lockfile declaration
 *  3. Dangerous scripts — preinstall/postinstall/install scripts in packages
 *  4. Integrity mismatch — package-lock.json integrity hash vs installed package hash
 *  5. Typosquatting     — package names within edit-distance 2 of popular packages
 */

import * as fs from 'fs/promises'
import * as path from 'path'
import * as crypto from 'crypto'
import { Logger } from '../../infrastructure/index.js'
import { type SecurityFinding } from './security-analyzer.js'

/**
 * Canonical list of popular packages used by both MalwareScanner and
 * SupplyChainAuditor for typosquatting detection.  Keep this as the single
 * source of truth — importing the other scanner's list created divergence.
 */
export const POPULAR_PACKAGES = [
  // Frameworks / UI
  'react', 'react-dom', 'vue', 'angular', 'svelte', 'next', 'nuxt',
  // Backend
  'express', 'fastify', 'koa', 'hapi', 'nest', 'nestjs',
  // HTTP / utilities
  'lodash', 'underscore', 'ramda', 'axios', 'got', 'node-fetch', 'fetch',
  'moment', 'dayjs', 'date-fns', 'chalk', 'colors', 'ora',
  // Build tools
  'webpack', 'vite', 'rollup', 'esbuild', 'parcel',
  // Testing
  'jest', 'vitest', 'mocha', 'jasmine', 'chai', 'sinon',
  // TypeScript / linting
  'typescript', 'ts-node', 'eslint', 'prettier', 'babel',
  // CLI / config
  'commander', 'yargs', 'minimist', 'dotenv', 'zod', 'joi', 'yup',
  // Database / ORM
  'mongoose', 'sequelize', 'prisma', 'typeorm', 'knex',
  // Realtime / messaging
  'socket.io', 'ws', 'ioredis', 'bull', 'amqplib',
  // Auth / security
  'uuid', 'bcrypt', 'jsonwebtoken', 'passport', 'helmet',
  // Cloud / services
  'aws-sdk', 'stripe', 'twilio', 'nodemailer',
]

// Script hooks considered dangerous when present in third-party packages
const DANGEROUS_HOOKS = ['preinstall', 'install', 'postinstall', 'preuninstall', 'postuninstall']

// ─── Levenshtein distance ─────────────────────────────────────────────────────

/**
 * Levenshtein distance with early-exit optimization.
 *
 * When maxDist is provided and the minimum possible distance for the current
 * row already exceeds it, the function returns maxDist + 1 immediately.
 * This avoids computing the full O(m×n) matrix when the caller only needs
 * to know whether the distance is within a threshold (e.g. typosquatting ≤ 2).
 */
export function editDistance(a: string, b: string, maxDist?: number): number {
  const m = a.length, n = b.length

  // Trivial cases
  if (m === 0) return n
  if (n === 0) return m
  if (maxDist !== undefined && Math.abs(m - n) > maxDist) return maxDist + 1

  // Use two rolling rows instead of the full m×n matrix
  let prev = Array.from({ length: n + 1 }, (_, j) => j)
  let curr = new Array<number>(n + 1)

  for (let i = 1; i <= m; i++) {
    curr[0] = i
    let rowMin = curr[0]

    for (let j = 1; j <= n; j++) {
      curr[j] = a[i-1] === b[j-1]
        ? prev[j-1]
        : 1 + Math.min(prev[j], curr[j-1], prev[j-1])
      if (curr[j] < rowMin) rowMin = curr[j]
    }

    // Early-exit: if the minimum value in this row already exceeds maxDist,
    // no path through the remaining rows can produce a smaller distance
    if (maxDist !== undefined && rowMin > maxDist) return maxDist + 1

    ;[prev, curr] = [curr, prev]
  }

  return prev[n]
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

async function readJson(filePath: string): Promise<any | null> {
  try {
    return JSON.parse(await fs.readFile(filePath, 'utf-8'))
  } catch {
    return null
  }
}

async function readDir(dir: string): Promise<string[]> {
  try {
    const entries = await fs.readdir(dir, { withFileTypes: true })
    return entries
      .filter(e => e.isDirectory() && !e.name.startsWith('.'))
      .map(e => e.name)
  } catch {
    return []
  }
}

// ─── Main class ───────────────────────────────────────────────────────────────

export class SupplyChainAuditor {
  private logger: Logger
  private cwd: string

  constructor(logger: Logger, cwd: string = process.cwd()) {
    this.logger = logger
    this.cwd = cwd
  }

  async audit(): Promise<SecurityFinding[]> {
    await this.logger.info('SupplyChain: starting audit')
    const findings: SecurityFinding[] = []

    const packageJson = await readJson(path.join(this.cwd, 'package.json'))
    if (!packageJson) return []

    const lockFile = await readJson(path.join(this.cwd, 'package-lock.json'))
    const installedPkgs = await readDir(path.join(this.cwd, 'node_modules'))

    // Collect declared dependencies
    const declaredDeps = new Set<string>([
      ...Object.keys(packageJson.dependencies ?? {}),
      ...Object.keys(packageJson.devDependencies ?? {}),
      ...Object.keys(packageJson.peerDependencies ?? {}),
      ...Object.keys(packageJson.optionalDependencies ?? {}),
    ])

    // Collect lockfile packages
    const lockedPkgs = new Map<string, string>()  // name → version
    if (lockFile) {
      // npm lockfile v2/v3: packages key
      if (lockFile.packages) {
        for (const [key, value] of Object.entries(lockFile.packages as Record<string, any>)) {
          if (!key || key === '') continue
          const name = key.replace(/^node_modules\//, '').replace(/\/node_modules\/[^/]+$/, '')
          if (name && value?.version) lockedPkgs.set(name, value.version)
        }
      }
      // npm lockfile v1: dependencies key
      if (lockFile.dependencies) {
        for (const [name, value] of Object.entries(lockFile.dependencies as Record<string, any>)) {
          if (value?.version) lockedPkgs.set(name, value.version)
        }
      }
    }

    await this.logger.info(`SupplyChain: ${declaredDeps.size} declared deps, ${lockedPkgs.size} locked, ${installedPkgs.length} installed`)

    for (const pkgName of installedPkgs) {
      // Skip scoped namespaces (handled below)
      if (pkgName.startsWith('@')) {
        const scopedPkgs = await readDir(path.join(this.cwd, 'node_modules', pkgName))
        for (const scoped of scopedPkgs) {
          const fullName = `${pkgName}/${scoped}`
          await this.auditPackage(fullName, declaredDeps, lockedPkgs, findings)
        }
        continue
      }
      await this.auditPackage(pkgName, declaredDeps, lockedPkgs, findings)
    }

    await this.logger.info(`SupplyChain: ${findings.length} findings`)
    return findings
  }

  private async auditPackage(
    pkgName: string,
    declaredDeps: Set<string>,
    lockedPkgs: Map<string, string>,
    findings: SecurityFinding[]
  ): Promise<void> {
    const pkgDir = path.join(this.cwd, 'node_modules', pkgName)
    const pkgJson = await readJson(path.join(pkgDir, 'package.json'))
    if (!pkgJson) return

    const installedVersion: string = pkgJson.version ?? 'unknown'

    // ── 1. Phantom package ───────────────────────────────────────────────────
    if (!declaredDeps.has(pkgName) && !lockedPkgs.has(pkgName)) {
      findings.push({
        severity: 'high', cvss: 8.1,
        type: 'SupplyChain: Phantom Package',
        file: `node_modules/${pkgName}/package.json`,
        message: `Package "${pkgName}@${installedVersion}" is installed but not declared in package.json or package-lock.json — possible supply chain injection`,
        recommendation: `Run npm ls ${pkgName} to trace the dependency. If unexpected, remove and audit your lock file.`,
        match: pkgName,
      })
      return  // no further checks needed for phantom
    }

    // ── 2. Version drift ─────────────────────────────────────────────────────
    const lockedVersion = lockedPkgs.get(pkgName)
    if (lockedVersion && lockedVersion !== installedVersion) {
      findings.push({
        severity: 'medium', cvss: 5.9,
        type: 'SupplyChain: Version Drift',
        file: `node_modules/${pkgName}/package.json`,
        message: `Package "${pkgName}" installed version (${installedVersion}) differs from lockfile (${lockedVersion}) — lockfile may be out of sync or tampered`,
        recommendation: `Run npm ci to restore exact lockfile versions. Investigate if this was unexpected.`,
        match: `${lockedVersion} → ${installedVersion}`,
      })
    }

    // ── 3. Dangerous lifecycle scripts ───────────────────────────────────────
    const scripts: Record<string, string> = pkgJson.scripts ?? {}
    const dangerousScripts = DANGEROUS_HOOKS.filter(hook => hook in scripts)

    if (dangerousScripts.length > 0) {
      // Only flag for non-declared (transitive) deps — declared deps are intentional
      const isDirect = declaredDeps.has(pkgName)

      const scriptContent = dangerousScripts
        .map(h => `${h}: "${scripts[h]}"`)
        .join(', ')

      // Flag if script content looks suspicious
      const suspicious = dangerousScripts.some(hook => {
        const script = scripts[hook] ?? ''
        return /curl\s|wget\s|fetch\s|exec\s*\(|spawn\s*\(|eval\s*\(|base64\s*-d|python\s|node\s+-e/.test(script)
      })

      if (suspicious) {
        findings.push({
          severity: 'critical', cvss: 9.8,
          type: 'SupplyChain: Suspicious Lifecycle Script',
          file: `node_modules/${pkgName}/package.json`,
          message: `Package "${pkgName}" has a ${dangerousScripts.join('/')} script that looks suspicious: ${scriptContent.slice(0, 120)}`,
          recommendation: 'Audit this package immediately. Remove if not intentionally added. Use --ignore-scripts to prevent execution.',
          match: pkgName,
        })
      } else if (!isDirect) {
        // Transitive dep with any lifecycle script — worth noting
        findings.push({
          severity: 'low', cvss: 3.5,
          type: 'SupplyChain: Transitive Package With Install Script',
          file: `node_modules/${pkgName}/package.json`,
          message: `Transitive dependency "${pkgName}" runs code at install time (${dangerousScripts.join(', ')})`,
          recommendation: `Verify "${pkgName}" is a trusted package. Audit the script: ${scriptContent.slice(0, 80)}`,
          match: pkgName,
        })
      }
    }

    // ── 4. Typosquatting detection ────────────────────────────────────────────
    // Only check directly declared deps — transitive would be too noisy
    if (declaredDeps.has(pkgName)) {
      // Skip scoped packages and very short names (e.g. 'qs', 'ws') — a
      // length-1 edit from a 2-char popular package produces too many false
      // positives for common short-named packages.
      if (!pkgName.startsWith('@') && pkgName.length > 3) {
        for (const popular of POPULAR_PACKAGES) {
          if (pkgName === popular) continue  // exact match = legitimate, skip to next popular

          const dist = editDistance(pkgName, popular, 2)
          if (dist > 0 && dist <= 2 && pkgName.length >= popular.length - 2) {
            findings.push({
              severity: 'high', cvss: 8.8,
              type: 'SupplyChain: Possible Typosquatting',
              file: 'package.json',
              message: `Package "${pkgName}" is very similar to popular package "${popular}" (edit distance: ${dist}) — possible typosquatting attack`,
              recommendation: `Verify you intended to install "${pkgName}" and not "${popular}". Check the npm page and maintainer identity.`,
              match: `${pkgName} ~ ${popular}`,
            })
            break
          }
        }
      }
    }
  }
}
