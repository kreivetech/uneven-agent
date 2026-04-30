import * as fs from 'fs/promises'
import * as path from 'path'
import * as readline from 'readline/promises'
import chalk from 'chalk'
import ora from 'ora'
import { Uneven } from '../../index.js'
import { loadConfig, findProjectRoot } from '../../infrastructure/index.js'
import { t, blank, info } from '../theme.js'

function isSafeFilename(name: string): boolean {
  // second check is in the write loop; filtering here prevents unsafe ParsedFile objects reaching callers that skip it
  if (path.isAbsolute(name)) return false
  const normalized = path.normalize(name)
  if (normalized.startsWith('..')) return false
  if (/[\x00-\x1F\x7F]/.test(name)) return false
  return true
}

interface ParsedFile {
  filename: string
  content: string
}

export function parseFiles(response: string): ParsedFile[] {
  const files: ParsedFile[] = []

  // Pattern 1: explicit FILE: / END_FILE markers with code fences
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

  // Pattern 3: markdown code block with filename comment on first line only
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

export function parseFilesWithId(response: string, sessionId: string): ParsedFile[] {
  const files: ParsedFile[] = []
  const pattern = new RegExp(`FILE_${sessionId}:\\s*(\\S+)\\s*\\n\\s*\`\`\`[\\w]*\\n([\\s\\S]*?)\`\`\`\\s*END_FILE_${sessionId}`, 'g')

  let match: RegExpExecArray | null
  while ((match = pattern.exec(response)) !== null) {
    files.push({ filename: match[1].trim(), content: match[2] })
  }
  return files
}

export async function askfCommand(
  question: string,
  options: { provider?: string; model?: string } = {}
): Promise<void> {
  const { license } = await import('../../infrastructure/index.js')
  await license.requirePro()

  const sessionId = Math.random().toString(36).substring(2, 8).toUpperCase()
  const spinner = ora({ text: t.dim('Thinking...'), color: 'blue' }).start()

  try {
    const root = await findProjectRoot()
    const config = await loadConfig(undefined, root)
    if (options.provider) config.brain.provider = options.provider as typeof config.brain.provider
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
      spinner.stop()
    }

    let files = parseFilesWithId(answer, sessionId)
    if (files.length === 0) files = parseFiles(answer)

    if (files.length > 0) {
      blank()
      console.log(t.accent(`  ◈  Requested ${files.length} file${files.length > 1 ? 's' : ''}...`))
      blank()

      let overwriteAll = false
      const rl = readline.createInterface({ input: process.stdin, output: process.stdout })

      try {
        for (const file of files) {
          const safeFilename = path.normalize(file.filename).replace(/^(\.\.(\/|\\|$))+/, '')
          const filePath = path.resolve(process.cwd(), safeFilename)

          if (!filePath.startsWith(process.cwd() + path.sep)) {
            console.log(t.rust('  ⚠  ') + t.dim(`Skipping unsafe path: ${file.filename}`))
            continue
          }

          const dir = path.dirname(filePath)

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
          await uneven.incrementalIndex.markIndexed(filePath, [])

          const sizeKb = (Buffer.byteLength(file.content, 'utf-8') / 1024).toFixed(1)
          console.log(t.green('  ✓  ') + t.crystal(file.filename) + t.dim(` (${sizeKb} KB)`))
        }
        await uneven.incrementalIndex.save()
      } finally {
        rl.close()
      }
      blank()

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
