import * as fs from 'fs/promises';
import * as path from 'path';
import type { Dirent } from 'fs';
import { SKIP_DIRS, TEXT_EXTENSIONS } from './security-definitions.js';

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
 */
export function editDistance(s1: string, s2: string, max: number = 2): number {
  if (Math.abs(s1.length - s2.length) > max) return max + 1;
  
  const len1 = s1.length;
  const len2 = s2.length;
  const matrix = Array.from({ length: len1 + 1 }, (_, i) => [i]);

  for (let j = 0; j <= len2; j++) matrix[0][j] = j;

  for (let i = 1; i <= len1; i++) {
    for (let j = 1; j <= len2; j++) {
      const cost = s1[i - 1] === s2[j - 1] ? 0 : 1;
      matrix[i][j] = Math.min(
        matrix[i - 1][j] + 1,      // deletion
        matrix[i][j - 1] + 1,      // insertion
        matrix[i - 1][j - 1] + cost // substitution
      );
    }
  }
  return matrix[len1][len2];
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

/* ── FILE SYSTEM SECURITY ────────────────────────────────────────────────── */

/**
 * Checks if a file path belongs to a test suite using regex patterns.
 */
export function isTestFile(filePath: string): boolean {
  const testPattern = /[/\\](__tests__|test|tests|spec)[/\\]|\.(test|spec)\./i;
  return testPattern.test(filePath);
}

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
