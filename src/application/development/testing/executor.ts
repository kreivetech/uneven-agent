import { spawn } from 'child_process'
import type { Logger } from '../../../interfaces/index.js'

export interface ExecutionResult {
  output: string
  exitCode: number | null
  timedOut: boolean
  duration: number
}

/**
 * TestExecutor — Responsible for running the test command in a sub-process.
 * Handles timeouts, output buffering with safety caps, and process cleanup.
 */
export class TestExecutor {
  private static MAX_OUTPUT_BYTES = 2 * 1024 * 1024 // 2 MB safety cap

  static async execute(
    command: string,
    cwd: string,
    logger: Logger,
    timeoutMs: number,
    env: Record<string, string> = {}
  ): Promise<ExecutionResult> {
    const start = Date.now()
    
    return new Promise(resolve => {
      let output = ''
      let timedOut = false
      let processExited = false

      const child = spawn('sh', ['-c', command], {
        cwd,
        env: { ...process.env, ...env, CI: 'true', FORCE_COLOR: '0' },
      })

      const appendOutput = (chunk: Buffer) => {
        if (output.length < this.MAX_OUTPUT_BYTES) {
          output += chunk.toString()
        }
      }

      child.stdout.on('data', appendOutput)
      child.stderr.on('data', appendOutput)

      const timer = setTimeout(() => {
        timedOut = true
        child.kill('SIGTERM')
        
        // Final fallback if SIGTERM is ignored
        const killTimer = setTimeout(() => {
          if (!processExited) child.kill('SIGKILL')
        }, 5_000)
        
        child.once('close', () => clearTimeout(killTimer))
      }, timeoutMs)

      child.on('close', exitCode => {
        processExited = true
        clearTimeout(timer)
        
        resolve({
          output,
          exitCode,
          timedOut,
          duration: Date.now() - start
        })
      })

      child.on('error', err => {
        logger.error(`TestExecutor: Process error: ${err.message}`)
        processExited = true
        clearTimeout(timer)
        resolve({
          output: output + `\n[ERROR] Process failed: ${err.message}`,
          exitCode: 1,
          timedOut: false,
          duration: Date.now() - start
        })
      })
    })
  }
}
