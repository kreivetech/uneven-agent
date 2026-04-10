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
import { loadConfig } from '../../core/config-loader.js'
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

function buildPrompt(userRequest: string): string {
  return `You are a coding assistant with file creation capability.

When the user asks you to create, generate, or write a file, respond using this EXACT format for each file:

FILE: <filename>
\`\`\`<language>
<file content here>
\`\`\`
END_FILE

Rules:
- Use relative paths (e.g. index.html, src/server.ts)
- Include the full file content between the code fences
- You can create multiple files — repeat the FILE/END_FILE block for each
- After all files, add a short explanation of what was created
- If no file creation is needed, answer normally

User request: ${userRequest}`
}

// ─── Command ──────────────────────────────────────────────────────────────────

export async function askfCommand(question: string): Promise<void> {
  const { requirePro } = await import('../../core/license/gate.js')
  await requirePro()

  const spinner = ora({ text: t.dim('Thinking...'), color: 'blue' }).start()

  try {
    const config = await loadConfig()

    const uneven = new Uneven(config)
    await uneven.init()

    const answer = await uneven.ask(buildPrompt(question))

    spinner.stop()

    // Parse for file blocks
    const files = parseFiles(answer)

    if (files.length > 0) {
      blank()
      console.log(t.accent(`  ◈  Creating ${files.length} file${files.length > 1 ? 's' : ''}...`))
      blank()

      for (const file of files) {
        const filePath = path.resolve(process.cwd(), file.filename)
        const dir = path.dirname(filePath)

        await fs.mkdir(dir, { recursive: true })
        await fs.writeFile(filePath, file.content, 'utf-8')

        const sizeKb = (Buffer.byteLength(file.content, 'utf-8') / 1024).toFixed(1)
        console.log(t.green('  ✓  ') + t.crystal(file.filename) + t.dim(` (${sizeKb} KB)`))
      }

      blank()

      // Strip FILE/END_FILE markers from printed answer
      const explanation = answer
        .replace(/FILE:\s*\S+\n```[\w]*\n[\s\S]*?```\s*END_FILE\n?/g, '')
        .replace(/FILE:\s*\S+\n[\s\S]*?END_FILE\n?/g, '')
        .trim()

      if (explanation) {
        for (const line of explanation.split('\n')) {
          console.log(t.dim(`  ${line}`))
        }
        blank()
      }
    } else {
      // No files — plain answer
      spinner.stop()
      blank()
      console.log(t.dim('  ┌─ Question'))
      console.log(t.dim('  │  ') + t.accent(question))
      console.log(t.dim('  │'))
      console.log(t.dim('  └─ Answer'))
      blank()
      for (const line of answer.split('\n')) {
        console.log('     ' + t.crystal(line))
      }
      blank()
      info('The LLM did not declare any files.')
      info('Try: "create a file called index.html with a login form"')
      blank()
    }
  } catch (error) {
    spinner.fail(t.rust('Askf failed'))
    console.error(chalk.red(`  ${error instanceof Error ? error.message : String(error)}`))
    process.exit(1)
  }
}
