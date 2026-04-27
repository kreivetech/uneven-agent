/**
 * Askf command — Ask with file creation enabled
 *
 * Same as `ask` but wraps the prompt with structured instructions
 * that tell the LLM to declare files using FILE:/END_FILE markers.
 * Any declared files are written to the current working directory.
 *
 * Usage:
 *   uneven-ai askf "create a simple express server"
 *   uneven-ai askf "create index.html with a login form"
 */

import * as fs from 'fs/promises'
import * as path from 'path'
import chalk from 'chalk'
import ora from 'ora'
import { Uneven } from '../../index.js'
import { loadConfig } from '../../infrastructure/index.js'
import { t, blank, info } from '../theme.js'

// ─── Security helpers ─────────────────────────────────────────────────────────

/**
 * Reject filenames that could escape the working directory.
 * The write loop has a second check, but filtering early prevents
 * polluted ParsedFile objects from reaching any caller that skips the guard.
 */
function isSafeFilename(name: string): boolean {
  if (path.isAbsolute(name)) return false
  const normalized = path.normalize(name)
  // Reject any path that starts with ../ or contains a traversal segment
  if (normalized.startsWith('..')) return false
  // Reject names with null bytes or control characters
  if (/[\x00-\x1F\x7F]/.test(name)) return false
  return true
}

// ─── File block parser ────────────────────────────────────────────────────────

interface ParsedFile {
  filename: string
  content: string
}

/**
 * Parse LLM response for FILE:/END_FILE blocks.
 *
 * Supported formats in the response:
 *   FILE: path/to/file.ext
 *   ```
 *   <content>
 *   ```
 *   END_FILE
 *
 * Also handles bare markdown code blocks with a filename comment on the first line.
 */
export function parseFiles(response: string): ParsedFile[] {
  const files: ParsedFile[] = []

  // Pattern 1: explicit FILE: / END_FILE markers
  const markerPattern = /FILE:\s*(\S+)\n```[\w]*\n([\s\S]*?)```\s*END_FILE/g
  let match: RegExpExecArray | null
  while ((match = markerPattern.exec(response)) !== null) {
    const name = match[1].trim()
    if (isSafeFilename(name)) files.push({ filename: name, content: match[2] })
  }

  if (files.length > 0) return files

  // Pattern 2: FILE: / END_FILE without code fences
  const plainMarker = /FILE:\s*(\S+)\n([\s\S]*?)END_FILE/g
  while ((match = plainMarker.exec(response)) !== null) {
    const name = match[1].trim()
    if (isSafeFilename(name)) files.push({ filename: name, content: match[2] })
  }

  if (files.length > 0) return files

  // Pattern 3: markdown code block with filename comment on the first line only.
  // Blocks without a filename comment are skipped — treating unlabelled code blocks
  // in the LLM's explanation as files would create spurious output files.
  const codeBlockPattern = /```(\w+)?\n(?:(?:\/\/|#|<!--)\s*([\w./\-]+\.[\w]+)\s*(?:-->)?\n)([\s\S]*?)```/g
  while ((match = codeBlockPattern.exec(response)) !== null) {
    const filenameHint = match[2]
    const content = match[3]
    if (filenameHint && isSafeFilename(filenameHint)) {
      files.push({ filename: filenameHint, content })
    }
  }

  return files
}

// ─── System prompt wrapper ────────────────────────────────────────────────────

function buildPrompt(userRequest: string, sessionId: string): string {
  return `You are a coding assistant with file creation capability.

When the user asks you to create, generate, or write a file, respond using this EXACT format for each file:

FILE_${sessionId}: <filename>
\`\`\`<language>
<file content here>
\`\`\`
END_FILE_${sessionId}

Rules:
- Use relative paths (e.g. index.html, src/server.ts)
- Include the full file content inside markdown code fences
- You can create multiple files — repeat the block for each
- ALWAYS put the filename in a comment on the first line inside the code block (e.g. // index.js or <!-- index.html -->)
- After all files, add a short explanation of what was created
- If no file creation is needed, answer normally

User request: ${userRequest}`
}

/**
 * Parse LLM response for FILE_ID / END_FILE_ID blocks.
 */
export function parseFilesWithId(response: string, sessionId: string): ParsedFile[] {
  const files: ParsedFile[] = []
  // Allow optional whitespace/blank line between the filename and opening code fence
  const pattern = new RegExp(`FILE_${sessionId}:\\s*(\\S+)\\s*\\n\\s*\`\`\`[\\w]*\\n([\\s\\S]*?)\`\`\`\\s*END_FILE_${sessionId}`, 'g')

  let match: RegExpExecArray | null
  while ((match = pattern.exec(response)) !== null) {
    files.push({ filename: match[1].trim(), content: match[2] })
  }
  return files
}

// ─── Command ──────────────────────────────────────────────────────────────────

export async function askfCommand(
  question: string,
  options: { provider?: string; model?: string } = {}
): Promise<void> {
  const { license } = await import('../../infrastructure/index.js')
  await license.requirePro()

  const sessionId = Math.random().toString(36).substring(2, 8).toUpperCase()
  const spinner = ora({ text: t.dim('Thinking...'), color: 'blue' }).start()

  try {
    const { findProjectRoot } = await import('../../infrastructure/index.js')
    const root = await findProjectRoot()
    const config = await loadConfig(undefined, root)
    if (options.provider) config.brain.provider = options.provider as any
    if (options.model) config.brain.model = options.model

    const uneven = new Uneven(config, root)
    await uneven.init()

    let streamingStarted = false
    const answer = await uneven.ask(buildPrompt(question, sessionId), (token) => {
      if (spinner.isSpinning) {
        spinner.stop()
        blank()
        console.log(t.dim('  ┌─ Response'))
        process.stdout.write(t.dim('  │  '))
        streamingStarted = true
      }
      const parts = token.split('\n')
      for (let i = 0; i < parts.length; i++) {
        if (i > 0) process.stdout.write('\n' + t.dim('  │  '))
        process.stdout.write(t.crystal(parts[i]))
      }
    })

    if (streamingStarted) {
      process.stdout.write('\n')
      console.log(t.dim('  └─ Done'))
    } else {
      if (spinner.isSpinning) spinner.stop()
    }

    // Parse the sanitized answer so file content passes through sanitizeResponse.
    // answer is post-sanitized; also covers the non-streaming path where
    // streaming never started and fullAnswer would be empty.
    let files = parseFilesWithId(answer, sessionId)
    if (files.length === 0) {
      files = parseFiles(answer)
    }

    if (files.length > 0) {
      blank()
      console.log(t.accent(`  ◈  Requested ${files.length} file${files.length > 1 ? 's' : ''}...`))
      blank()

      let overwriteAll = false
      const readline = await import('readline/promises')
      const rl = readline.createInterface({ input: process.stdin, output: process.stdout })

      try {
        for (const file of files) {
          // --- Security: Path Traversal Protection ---
          const safeFilename = path.normalize(file.filename).replace(/^(\.\.(\/|\\|$))+/, '')
          const filePath = path.resolve(process.cwd(), safeFilename)

          // Ensure path is still within process.cwd().
          // Append sep so "/tmp/proj" does not accept "/tmp/proj-evil/".
          if (!filePath.startsWith(process.cwd() + path.sep)) {
            console.log(t.rust('  ⚠  ') + t.dim(`Skipping unsafe path: ${file.filename}`))
            continue
          }

          const dir = path.dirname(filePath)

          // --- UX: Overwrite Confirmation ---
          let exists = false
          try { await fs.access(filePath); exists = true } catch {}

          if (exists && !overwriteAll) {
            const choice = (await rl.question(t.rust(`  ?  File ${file.filename} exists. Overwrite? [y/n/a] `))).toLowerCase().trim()
            if (choice === 'a') overwriteAll = true
            else if (choice !== 'y') {
              console.log(t.dim(`     Skipping ${file.filename}`))
              continue
            }
          }

          await fs.mkdir(dir, { recursive: true })
          await fs.writeFile(filePath, file.content, 'utf-8')

          // Register in index so the map is updated for the next turn
          await uneven.incrementalIndex.markIndexed(filePath, [])

          const sizeKb = (Buffer.byteLength(file.content, 'utf-8') / 1024).toFixed(1)
          console.log(t.green('  ✓  ') + t.crystal(file.filename) + t.dim(` (${sizeKb} KB)`))
        }
        await uneven.incrementalIndex.save()
      } finally {
        rl.close()
      }
      blank()

      // Strip markers from sanitized answer for clean summary
      const explanation = answer
        .replace(new RegExp(`FILE_${sessionId}:\\s*\\S+\\n\`\`\`[\\w]*\\n[\\s\\S]*?\`\`\`\\s*END_FILE_${sessionId}\\n?`, 'g'), '')
        .trim()

      if (explanation) {
        info('Summary:')
        for (const line of explanation.split('\n')) {
          console.log(t.dim(`  ${line}`))
        }
        blank()
      }
    } else {
      // If we didn't stream (unlikely but possible if empty response)
      if (spinner.isSpinning) {
        spinner.stop()
        blank()
        for (const line of answer.split('\n')) {
          console.log('     ' + t.crystal(line))
        }
        blank()
      }
      
      info('The LLM did not declare any files.')
      info('Try: "create a file called index.html with a login form"')
      blank()
    }
  } catch (error) {
    if (spinner.isSpinning) spinner.fail(t.rust('Askf failed'))
    console.error(chalk.red(`  ${error instanceof Error ? error.message : String(error)}`))
    process.exit(1)
  }
}
