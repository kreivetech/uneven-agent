import { spawn } from 'child_process'
import { join, dirname } from 'path'
import { fileURLToPath } from 'url'
import * as fs from 'fs/promises'

const __dirname = dirname(fileURLToPath(import.meta.url))
const BIN_PATH = join(__dirname, '../../dist/cli/index.js') // adjust if needed

export interface CloudTestResult {
  stdout: string
  stderr: string
  code: number
}

/**
 * Runs a CLI command for a specific provider.
 * Uses --provider assuming the CLI supports it.
 */
export async function runCloudCommand(
  args: string[], 
  provider: string, 
  timeoutMs = 60000
): Promise<CloudTestResult> {
  return new Promise((resolve, reject) => {
    const binPath = join(process.cwd(), 'test-project/dist/cli/index.js')
    const env = { ...process.env }

    let model = ''
    if (provider === 'gemini') model = 'gemini-2.5-flash'
    if (provider === 'openai') model = 'gpt-4o-mini'

    const cliArgs = [...args, '--provider', provider]
    if (model) cliArgs.push('--model', model)

    const cwd = join(process.cwd(), 'test-project')
    const child = spawn('node', [binPath, ...cliArgs], { env, cwd })

    let stdout = ''
    let stderr = ''

    child.stdout.on('data', chunk => stdout += chunk.toString())
    child.stderr.on('data', chunk => stderr += chunk.toString())

    const timer = setTimeout(() => {
      child.kill('SIGKILL')
      reject(new Error(`Command timed out after ${timeoutMs}ms: uneven ${cliArgs.join(' ')}`))
    }, timeoutMs)

    child.on('close', code => {
      clearTimeout(timer)
      resolve({ stdout, stderr, code: code ?? 1 })
    })

    child.on('error', err => {
      clearTimeout(timer)
      reject(err)
    })
  })
}

/**
 * Strips ANSI escape codes from a string to make assertion easier.
 */
export function stripAnsi(str: string): string {
  return str.replace(/[\u001b\u009b][[()#;?]*(?:[0-9]{1,4}(?:;[0-9]{0,4})*)?[0-9A-ORZcf-nqry=><]/g, '')
}
