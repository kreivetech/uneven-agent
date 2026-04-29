import * as fs from 'fs/promises';
import * as path from 'path';
import type { Dirent } from 'fs';
import { SKIP_DIRS, TEXT_EXTENSIONS } from './security-definitions.js';

/* ── SECURITY MATHEMATICS ────────────────────────────────────────────────── */

/**
 * Shannon entropy calculation for a string.
 * Used to detect high-randomness strings like API tokens and keys.
 */
export function shannonEntropy(s: string): number {
  const freq: Record<string, number> = {};
  for (const c of s) freq[c] = (freq[c] ?? 0) + 1;
  let entropy = 0;
  for (const count of Object.values(freq)) {
    const p = count / s.length;
    entropy -= p * Math.log2(p);
  }
  return entropy;
}

/**
 * Checks if a string looks like a real high-entropy secret.
 */
export function isHighEntropy(value: string, threshold: number = 3.5): boolean {
  if (value.length < 16) return false;
  return shannonEntropy(value) > threshold;
}

/* ── VERSIONING ──────────────────────────────────────────────────────────── */

/**
 * Simple semver <= comparison (supports clean versions only).
 * Useful for checking against vulnerable dependency ranges.
 */
export function semverLte(a: string, b: string): boolean {
  const clean = (v: string) => v.replace(/[-+].*$/, '');
  const pa = clean(a).split('.').map(Number);
  const pb = clean(b).split('.').map(Number);
  
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const na = pa[i] ?? 0;
    const nb = pb[i] ?? 0;
    if (na < nb) return true;
    if (na > nb) return false;
  }
  return true;
}

/* ── SQL SECURITY ────────────────────────────────────────────────────────── */

/**
 * Block any non-SELECT SQL before it reaches the database.
 * Supports read-only introspection (PRAGMA) and CTEs.
 */
export function isSafeQuery(sql: string): boolean {
  const normalized = sql.trim().replace(/\s+/g, ' ').toUpperCase();
  
  // Allow SELECT, WITH (CTEs), and safe PRAGMA (SQLite introspection)
  if (!/^(SELECT|WITH\s|PRAGMA\s)/.test(normalized)) return false;
  
  // Block dangerous keywords. PRAGMA is restricted to safe introspection commands.
  const dangerous = /\b(INSERT|UPDATE|DELETE|DROP|TRUNCATE|ALTER|CREATE|GRANT|REVOKE|EXEC|EXECUTE|PRAGMA\s+(?!TABLE_INFO|INDEX_LIST|FOREIGN_KEY_LIST))\b/;
  return !dangerous.test(normalized);
}

/**
 * Masks sensitive credentials in a database URL for safe logging.
 */
export function sanitizeUrl(url: string): string {
  try {
    const u = new URL(url);
    u.password = '***';
    return u.toString();
  } catch {
    return 'database://...';
  }
}

/* ── STRING & REGEX ──────────────────────────────────────────────────────── */

/**
 * Escapes special regex characters in a string for safe dynamic Regex creation.
 */
export function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Levenshtein-style edit distance with a max limit for performance.
 * Consolidates duplicate implementations into a single optimized version.
 */
export function editDistance(a: string, b: string, maxDist: number = 2): number {
  const m = a.length, n = b.length
  if (m === 0) return n
  if (n === 0) return m
  if (maxDist !== undefined && Math.abs(m - n) > maxDist) return maxDist + 1

  let prev = Array.from({ length: n + 1 }, (_, j) => j)
  let curr = new Array<number>(n + 1)

  for (let i = 1; i <= m; i++) {
    curr[0] = i
    let rowMin = curr[0]
    for (let j = 1; j <= n; j++) {
      curr[j] = a[i-1] === b[j-1] ? prev[j-1] : 1 + Math.min(prev[j], curr[j-1], prev[j-1])
      if (curr[j] < rowMin) rowMin = curr[j]
    }
    if (maxDist !== undefined && rowMin > maxDist) return maxDist + 1
    ;[prev, curr] = [curr, prev]
  }
  return prev[n]
}

/**
 * Returns the most similar popular package name if edit distance <= 2.
 * Used for detecting potential typosquatting attacks.
 */
export function findTyposquatCandidate(name: string, popular: string[]): string | null {
  if (popular.includes(name)) return null;
  if (name.startsWith('@') || name.length <= 3) return null;

  for (const pkg of popular) {
    if (Math.abs(name.length - pkg.length) > 3) continue;
    const dist = editDistance(name, pkg, 2);
    if (dist > 0 && dist <= 2) return pkg;
  }
  return null;
}

/**
 * Deduplicates an array of items based on a generated key.
 */
export function dedup<T>(items: T[], keyGenerator: (item: T) => string): T[] {
  const seen = new Set<string>();
  return items.filter((item) => {
    const key = keyGenerator(item);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * Returns true if the file path suggests it is a test file.
 */
export function isTestFile(filePath: string): boolean {
  const testPattern = /[/\\](__tests__|test|tests|spec)[/\\]|\.(test|spec)\./i;
  return testPattern.test(filePath);
}

/**
 * Safely reads a file's content if it doesn't exceed a size limit.
 * Used to prevent memory exhaustion when scanning large projects.
 */
export async function readFileSafe(
  filePath: string,
  maxSize: number = 512 * 1024 // 512KB default
): Promise<string | null> {
  try {
    const stat = await fs.stat(filePath);
    if (stat.size > maxSize) return null;
    return await fs.readFile(filePath, 'utf-8');
  } catch {
    return null;
  }
}

/* ── FILE SYSTEM SECURITY ────────────────────────────────────────────────── */

/**
 * Recursively collect files from directory, respecting security SKIP_DIRS.
 * Only includes files with recognized text-based extensions.
 */
export async function collectFiles(dirs: string[]): Promise<string[]> {
  const files: string[] = [];

  for (const dir of dirs) {
    await walk(dir, files);
  }

  return files;
}

/**
 * Internal recursive walker for collectFiles
 */
async function walk(dir: string, fileList: string[]): Promise<void> {
  let entries: Dirent[];
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }

  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);

    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) {
        await walk(fullPath, fileList);
      }
    } else if (entry.isFile()) {
      const ext = entry.name.split('.').pop()?.toLowerCase() || '';
      if (TEXT_EXTENSIONS.has(ext)) {
        fileList.push(fullPath);
      }
    }
  }
}

/**
 * Extracts a window of lines around a specific line in a file.
 * Returns the lines prefixed with their line numbers.
 */
export async function extractFileContext(filePath: string, lineNum: number, window: number = 15): Promise<string | null> {
  try {
    const content = await fs.readFile(filePath, 'utf-8')
    const lines = content.split('\n')
    const start = Math.max(0, lineNum - window - 1)
    const end = Math.min(lines.length, lineNum + window)
    return lines
      .slice(start, end)
      .map((l, i) => `${start + i + 1}: ${l}`)
      .join('\n')
  } catch {
    return null
  }
}

/**
 * Masks potential secrets and sensitive data in a code snippet 
 * before sending it to an external provider.
 */
export function sanitizeSecurityContext(content: string): string {
  const patterns = [
    /(key|secret|password|token|auth|pwd)\s*[:=]\s*["'][^"']{4,}["']/gi,
    /([a-z0-9_-]{20,})/gi, // entropy-based masking
    /((?:\d{1,3}\.){3}\d{1,3})/g, // IP addresses
  ]

  let sanitized = content
  for (const pattern of patterns) {
    sanitized = sanitized.replace(pattern, (match, p1) => {
      if (p1 && (match.includes(':') || match.includes('='))) {
        return match.replace(/["'].+["']/, '"[MASKED]"')
      }
      return '[MASKED]'
    })
  }
  return sanitized.replace(/```/g, '`` `') // prevent markdown breakage
}

/**
 * Checks if a target (IP, CIDR, or hostname) matches an authorized entry.
 * Supports exact matches, CIDR ranges (/1-/32), and wildcard hostnames (*.example.com).
 */
export function matchesAuthorizedTarget(target: string, authorized: string): boolean {
  const t = target.toLowerCase().trim()
  const a = authorized.toLowerCase().trim()

  if (t === a) return true

  // CIDR match (IPv4 only)
  const cidrMatch = a.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)\/(\d+)$/)
  if (cidrMatch) {
    const prefix = parseInt(cidrMatch[5])
    const netOctets = [cidrMatch[1], cidrMatch[2], cidrMatch[3], cidrMatch[4]]
    const targetOctets = t.split('.')

    if (prefix % 8 === 0) {
      const octetsToCheck = prefix / 8
      return netOctets.slice(0, octetsToCheck).every((o, i) =>
        parseInt(o, 10) === parseInt(targetOctets[i] ?? '0', 10)
      )
    } else {
      const maskBits = (0xffffffff << (32 - prefix)) >>> 0
      const toInt = (parts: string[]) =>
        ((parseInt(parts[0]) << 24) | (parseInt(parts[1]) << 16) |
         (parseInt(parts[2]) << 8)  |  parseInt(parts[3])) >>> 0
      const netInt = toInt(netOctets) & maskBits
      const tarInt = toInt(targetOctets) & maskBits
      return netInt === tarInt
    }
  }

  // Wildcard hostname
  if (a.startsWith('*.')) {
    const domain = a.slice(2)
    return t === domain || t.endsWith('.' + domain)
  }

  return false
}

export const SEVERITY_ORDER: Record<string, number> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
  info: 4,
};

export const SEVERITY_BADGE_HTML: Record<string, string> = {
  critical: '<span style="background:#d73a49;color:#fff;padding:2px 8px;border-radius:3px;font-weight:bold;font-size:12px;">CRITICAL</span>',
  high:     '<span style="background:#e36209;color:#fff;padding:2px 8px;border-radius:3px;font-weight:bold;font-size:12px;">HIGH</span>',
  medium:   '<span style="background:#b08800;color:#fff;padding:2px 8px;border-radius:3px;font-weight:bold;font-size:12px;">MEDIUM</span>',
  low:      '<span style="background:#0075ca;color:#fff;padding:2px 8px;border-radius:3px;font-weight:bold;font-size:12px;">LOW</span>',
  info:     '<span style="background:#6f42c1;color:#fff;padding:2px 8px;border-radius:3px;font-weight:bold;font-size:12px;">INFO</span>',
};

export const SEVERITY_EMOJI: Record<string, string> = {
  critical: '🔴',
  high:     '🟠',
  medium:   '🟡',
  low:      '🔵',
  info:     '⚪',
};

/**
 * Generates a clean Markdown report for security findings.
 */
export function buildSecurityMarkdownReport(data: {
  projectName: string
  target: string
  date: string
  findings: any[]
  summary: any
}): string {
  const riskLevel =
    data.summary.critical > 0 ? '🔴 **CRITICAL RISK**' :
    data.summary.high > 0 ? '🟠 **HIGH RISK**' :
    data.summary.medium > 0 ? '🟡 **MEDIUM RISK**' : '🔵 **LOW RISK**';

  const lines = [
    `# Security Report — ${data.projectName}`,
    '',
    `**Generated:** ${data.date}  `,
    `**Target:** ${data.target}  `,
    '**Tool:** Uneven Security Analyzer  ',
    '',
    '---',
    '',
    '## Executive Summary',
    '',
    '| Severity | Count |',
    '|----------|-------|',
    `| 🔴 Critical | ${data.summary.critical} |`,
    `| 🟠 High     | ${data.summary.high} |`,
    `| 🟡 Medium   | ${data.summary.medium} |`,
    `| 🔵 Low      | ${data.summary.low} |`,
    `| ⚪ Info     | ${data.summary.info} |`,
    `| **Total**   | **${data.summary.total}** |`,
    '',
    `**Overall Risk:** ${riskLevel}`,
    '',
    '---',
    '',
    '## Findings',
    '',
  ];

  if (data.findings.length === 0) {
    lines.push('> ✅ No security issues found.');
  } else {
    const groups = ['critical', 'high', 'medium', 'low', 'info'];
    for (const sev of groups) {
      const group = data.findings.filter(f => f.severity === sev);
      if (group.length === 0) continue;

      lines.push(`### ${SEVERITY_EMOJI[sev]} ${sev.toUpperCase()} (${group.length})`, '');
      group.forEach((f, i) => {
        lines.push(
          `#### ${i + 1}. ${f.type}`,
          '',
          `**Message:** ${f.message}  `,
          f.file ? `**File:** \`${f.file}\`${f.line ? `:${f.line}` : ''}  ` : '',
          f.cvss != null ? `**CVSS:** ${f.cvss.toFixed(1)}  ` : '',
          `**Remediation:** ${f.recommendation}`,
          ''
        );
      });
    }
  }

  lines.push('---', '', '*Generated by [Uneven](https://github.com/kreivesler/uneven)*');
  return lines.join('\n');
}

