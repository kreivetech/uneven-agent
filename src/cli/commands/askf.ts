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
function parseFiles(response: string): ParsedFile[] {
  const files: ParsedFile[] = []

  // Pattern 1: explicit FILE: / END_FILE markers
  const markerPattern = /FILE:\s*(\S+)\n```[\w]*\n([\s\S]*?)```\s*END_FILE/g
  let match: RegExpExecArray | null
  while ((match = markerPattern.exec(response)) !== null) {
    files.push({ filename: match[1].trim(), content: match[2] })
  }

  if (files.length > 0) return files

  // Pattern 2: FILE: / END_FILE without code fences
  const plainMarker = /FILE:\s*(\S+)\n([\s\S]*?)END_FILE/g
  while ((match = plainMarker.exec(response)) !== null) {
    files.push({ filename: match[1].trim(), content: match[2] })
  }

  if (files.length > 0) return files

  // Pattern 3: markdown code block with filename on first line as comment or path
  // e.g.  ```html\n<!-- index.html -->\n...
  //  or   ```typescript\n// server.ts\n...
  const codeBlockPattern = /```(\w+)?\n(?:(?:\/\/|#|<!--)\s*([\w./\-]+\.[\w]+)\s*(?:-->)?\n)?([\s\S]*?)```/g
  while ((match = codeBlockPattern.exec(response)) !== null) {
    const lang = match[1] ?? 'txt'
    const filenameHint = match[2]
    const content = match[3]

    if (filenameHint) {
      files.push({ filename: filenameHint, content })
    } else {
      // Guess extension from language
      const extMap: Record<string, string> = {
        html: 'html', typescript: 'ts', ts: 'ts', javascript: 'js', js: 'js',
        python: 'py', py: 'py', rust: 'rs', go: 'go', css: 'css',
        json: 'json', yaml: 'yml', yml: 'yml', sh: 'sh', bash: 'sh',
        markdown: 'md', md: 'md', sql: 'sql', txt: 'txt',
      }
      const ext = extMap[lang] ?? lang
      files.push({ filename: `output.${ext}`, content })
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
function parseFilesWithId(response: string, sessionId: string): ParsedFile[] {
  const files: ParsedFile[] = []
  const pattern = new RegExp(`FILE_${sessionId}:\\s*(\\S+)\\n\`\`\`[\\w]*\\n([\\s\\S]*?)\`\`\`\\s*END_FILE_${sessionId}`, 'g')
  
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
    const config = await loadConfig()
    if (options.provider) config.brain.provider = options.provider as any
    if (options.model) config.brain.model = options.model

    const uneven = new Uneven(config)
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

          const sizeKb = (Buffer.byteLength(file.content, 'utf-8') / 1024).toFixed(1)
          console.log(t.green('  ✓  ') + t.crystal(file.filename) + t.dim(` (${sizeKb} KB)`))
        }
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
