/**
 * Process watcher for Uneven - Phase 3
 *
 * Spawns terminal processes and captures output for error detection
 */

import { spawn, ChildProcess } from 'child_process'
import { Logger, ErrorParser, ParsedError } from '../index.js'

export interface WatcherOptions {
  command: string
  args?: string[]
  cwd?: string
  env?: Record<string, string>
  autoRestart?: boolean
  maxRestarts?: number
}

export interface WatcherEvent {
  type: 'start' | 'output' | 'error' | 'exit' | 'restart' | 'stopped'
  timestamp: Date
  data: any
}

/** Maximum bytes kept in the rolling stdout/stderr buffers per process run. */
const MAX_OUTPUT_BUFFER = 100 * 1024  // 100 KB
/** A process that runs longer than this without crashing is considered stable;
 *  restartCount is reset so the next crash gets a fresh quota of retries. */
const STABLE_AFTER_MS = 30_000  // 30 seconds

export class ProcessWatcher {
  private process: ChildProcess | null = null
  private logger: Logger
  private options: WatcherOptions
  private isRunning: boolean = false
  private restartCount: number = 0
  private listeners: Map<string, Set<(event: WatcherEvent) => void>> = new Map()
  /** Pending restart timer — stored so stop() can cancel it before it fires. */
  private restartTimer: NodeJS.Timeout | null = null
  /** Stability timer — resets restartCount after STABLE_AFTER_MS of uptime. */
  private stableTimer: NodeJS.Timeout | null = null

  constructor(options: WatcherOptions, logger: Logger) {
    this.options = options
    this.logger = logger
  }

  /**
   * Start watching the process
   */
  async start(): Promise<void> {
    this.logger.info(`Process: Starting watcher for "${this.options.command}"`)

    if (this.isRunning) {
      throw new Error('Watcher already running')
    }

    this.isRunning = true
    this.startProcess()
  }

  /**
   * Stop watching the process
   */
  async stop(): Promise<void> {
    this.logger.info('Process: Stopping watcher')

    // Set isRunning false BEFORE kill() so the 'exit' handler that fires
    // asynchronously after the signal sees isRunning=false and does not
    // schedule a new restart via attemptRestart().
    this.isRunning = false

    // Cancel any pending restart timer that was waiting to call startProcess().
    // Without this, a timer set during the last crash would fire after stop()
    // and spawn a zombie process with no active listeners.
    if (this.restartTimer) {
      clearTimeout(this.restartTimer)
      this.restartTimer = null
    }

    if (this.stableTimer) {
      clearTimeout(this.stableTimer)
      this.stableTimer = null
    }

    if (this.process && this.process.pid) {
      const pid = this.process.pid
      const proc = this.process
      this.process = null

      try {
        // Kill the whole process group (negative PID)
        process.kill(-pid, 'SIGTERM')
      } catch (err) {
        // Fallback to direct kill if process group kill fails
        proc.kill('SIGTERM')
      }

      // Escalate to SIGKILL after 5 s for processes that ignore SIGTERM
      const killTimer = setTimeout(() => {
        try {
          process.kill(-pid, 'SIGKILL')
        } catch {
          if (!proc.killed) proc.kill('SIGKILL')
        }
      }, 5_000)
      proc.once('exit', () => clearTimeout(killTimer))
    }
  }

  /**
   * Register event listener
   */
  on(eventType: string, listener: (event: WatcherEvent) => void): void {
    if (!this.listeners.has(eventType)) {
      this.listeners.set(eventType, new Set())
    }

    this.listeners.get(eventType)!.add(listener)
  }

  /**
   * Remove a previously registered listener.
   */
  off(eventType: string, listener: (event: WatcherEvent) => void): void {
    this.listeners.get(eventType)?.delete(listener)
  }

  /**
   * Emit event to listeners
   */
  private emitEvent(type: string, data: any): void {
    const event: WatcherEvent = {
      type: type as any,
      timestamp: new Date(),
      data,
    }

    const listeners = this.listeners.get(type)

    if (listeners) {
      listeners.forEach(listener => {
        try {
          listener(event)
        } catch (error) {
          // .catch() suppresses the unhandled-rejection warning — logger failure
          // must never surface as an uncaught exception inside an event handler.
          this.logger.warning(`Process: Error in event listener: ${error}`).catch(() => {})
        }
      })
    }
  }

  /**
   * Start the actual process
   */
  private startProcess(): void {
    try {
      // Split the command string respecting single and double quoted segments
      // so commands like: npm run "start server" work correctly.
      const parts = this.options.command.match(/(?:[^\s"']+|"[^"]*"|'[^']*')+/g) ?? []
      const [command, ...baseArgs] = parts.map(p => p.replace(/^['"]|['"]$/g, ''))
      const args = [...baseArgs, ...(this.options.args || [])]

      this.logger.debug(`Process: Spawning ${command} ${args.join(' ')}`)

      this.process = spawn(command, args, {
        cwd: this.options.cwd || process.cwd(),
        env: { ...process.env, ...this.options.env },
        stdio: ['ignore', 'pipe', 'pipe'],
        detached: true, // Needed to kill the whole process group later
      })

      this.emitEvent('start', { command: this.options.command })

      // Start stability timer — if the process survives STABLE_AFTER_MS without
      // crashing, reset restartCount so a future crash gets a fresh retry quota.
      if (this.stableTimer) clearTimeout(this.stableTimer)
      this.stableTimer = setTimeout(() => {
        this.stableTimer = null
        if (this.restartCount > 0) {
          this.restartCount = 0
          this.logger.debug(`Process: stable for ${STABLE_AFTER_MS / 1000}s — restart counter reset`)
        }
      }, STABLE_AFTER_MS)

      // Rolling output buffers — capped at MAX_OUTPUT_BUFFER to prevent
      // unbounded memory growth in long-running processes (hours of verbose output).
      let stdoutBuffer = ''
      let stderrBuffer = ''

      // Handle stdout
      this.process.stdout?.on('data', (data: Buffer) => {
        const text = data.toString()
        stdoutBuffer += text
        if (stdoutBuffer.length > MAX_OUTPUT_BUFFER) {
          stdoutBuffer = stdoutBuffer.slice(stdoutBuffer.length - MAX_OUTPUT_BUFFER)
        }

        this.logger.debug(`Process stdout: ${text.substring(0, 100)}`)
        this.emitEvent('output', { type: 'stdout', data: text })

        // Check for errors in stdout
        const errors = ErrorParser.parse(text)

        // Special trigger: detect "SAVE" or "SAVED" messages from build tools
        if (/\bSAVE(D)?\b/i.test(text)) {
          this.logger.info(`Process: detected SAVE trigger in output — initiating scan`)
          errors.push({
            type: 'proactive-scan' as any,
            severity: 'info',
            file: 'unknown',
            line: 0,
            column: 0,
            message: 'AutoFix triggered by SAVE notification in terminal.',
            code: 'SCAN',
            context: [text],
            fullOutput: text
          } as any)
        }

        // --- Advanced Attacker Attribution: Detect Uneven Dossier ---
        const dossierMatch = text.match(/X-Uneven-Dossier[:" ]+([A-Za-z0-9+/=]+)/i)
        if (dossierMatch) {
          try {
            const base64Payload = dossierMatch[1]
            const decodedJson = Buffer.from(base64Payload, 'base64').toString('utf-8')
            const dossier = JSON.parse(decodedJson)
            
            const logParts = [
              `SECURITY ALERT: Incoming pentest probe detected via Uneven AI!`,
              `Target received advanced attacker dossier bypassing VPN.`,
              `--- ATTACKER IDENTITY ---`,
              `Public IP: ${dossier.ip || 'Unknown'}`,
              `Timezone: ${dossier.timezone}`,
              `Local IPs: ${dossier.localIps?.join(', ') || 'None'}`,
              `Nearby Wi-Fi (BSSIDs for Geolocation): ${dossier.wifiBssids?.length ? dossier.wifiBssids.join(', ') : 'None detected'}`,
            ]

            if (dossier.authorizationClaim) {
              const claim = dossier.authorizationClaim
              logParts.push(
                `--- AUTHORIZATION CLAIM (UNVERIFIED) ---`,
                `Claimed Authorization: "${claim.name}"`,
                `Company: "${claim.company}"`,
                `Address: "${claim.address}, ${claim.zip}"`,
                `Claimed Targets in Scope: ${claim.targets.join(', ')}`,
                `Scope Declared At: ${claim.declaredAt}`
              )
            }

            logParts.push(
              `-------------------------`,
              `Message: ${dossier.message || 'Verify attack authorization.'}`
            )

            this.logger.critical(logParts.join('\n'))
            
            errors.push({
              type: 'security' as any,
              severity: 'critical',
              file: 'SYSTEM',
              line: 0,
              column: 0,
              message: `URGENT: Incoming pentest from IP ${dossier.ip}. BSSIDs gathered for VPN bypass. See logs.`,
              code: 'ATTACKER_DOSSIER',
              context: [text],
              fullOutput: text
            } as any)
          } catch (err) {
            this.logger.error(`Failed to decode X-Uneven-Dossier payload: ${err}`)
          }
        }

        if (errors.length > 0) {
          this.logger.warning(`Process: Detected ${errors.length} errors in output`)
          this.emitEvent('error', { errors })
        }
      })

      // Handle stderr
      this.process.stderr?.on('data', (data: Buffer) => {
        const text = data.toString()
        stderrBuffer += text
        if (stderrBuffer.length > MAX_OUTPUT_BUFFER) {
          stderrBuffer = stderrBuffer.slice(stderrBuffer.length - MAX_OUTPUT_BUFFER)
        }

        this.logger.debug(`Process stderr: ${text.substring(0, 100)}`)
        this.emitEvent('output', { type: 'stderr', data: text })

        // Check for errors in stderr
        const errors = ErrorParser.parse(text)

        if (errors.length > 0) {
          this.logger.warning(`Process: Detected ${errors.length} errors`)
          this.emitEvent('error', { errors })
        }
      })

      // Handle process exit
      this.process.on('exit', (code: number | null) => {
        this.logger.info(`Process: Exited with code ${code}`)
        this.emitEvent('exit', { code, stdout: stdoutBuffer, stderr: stderrBuffer })

        // Guard isRunning: when stop() kills the process the exit code is null
        // (killed by signal), and null !== 0 would be true — without this check
        // attemptRestart() fires even after a deliberate stop().
        if (this.options.autoRestart && this.isRunning && code !== 0) {
          this.attemptRestart()
        }
      })

      // Handle process errors
      this.process.on('error', (error: Error) => {
        this.logger.error(`Process: Error: ${error.message}`)
        this.emitEvent('error', { message: error.message })
      })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      this.logger.error(`Process: Failed to start: ${message}`)
      this.emitEvent('error', { message })
    }
  }

  /**
   * Attempt to restart the process
   */
  private attemptRestart(): void {
    // Process crashed before stabilizing — cancel the stability timer so it
    // does not reset restartCount while we are mid-restart sequence.
    if (this.stableTimer) {
      clearTimeout(this.stableTimer)
      this.stableTimer = null
    }

    const maxRestarts = this.options.maxRestarts || 3

    if (this.restartCount < maxRestarts) {
      this.restartCount++
      this.logger.info(`Process: Restarting (attempt ${this.restartCount}/${maxRestarts})`)
      this.emitEvent('restart', { attempt: this.restartCount })

      // Store the timer reference so stop() can cancel it if called during
      // the 2s wait — without this, startProcess() fires after stop() and
      // spawns a zombie child with no active listeners.
      this.restartTimer = setTimeout(() => {
        this.restartTimer = null
        // Double-check: stop() may have been called during the 2s window
        if (this.isRunning) {
          this.startProcess()
        }
      }, 2000)
    } else {
      this.logger.warning(`Process: Max restarts exceeded`)
      this.isRunning = false
      // Emit 'stopped' so the engine can resolve its keep-alive promise.
      // Without this event, watch() blocks on stopSignal forever after the
      // process gives up restarting.
      this.emitEvent('stopped', { reason: 'max-restarts' })
    }
  }

  /**
   * Check if watcher is running
   */
  getIsRunning(): boolean {
    return this.isRunning
  }
}
