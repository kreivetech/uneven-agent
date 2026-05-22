import * as path from 'path'
import * as fs from 'fs/promises'
import chalk from 'chalk'
import ora from 'ora'
import { Uneven, UnevenEvent } from '../../index.js'
import { loadConfig, brainLabel, findProjectRoot, acquireLock, license } from '../../infrastructure/index.js'
import { handleCommandError } from '../errors.js'

export async function autofixCommand(options: { off?: boolean; provider?: string; model?: string } = {}): Promise<void> {
  await license.requirePro()
  const root = await findProjectRoot()
  const pidFile = path.join(root, '.uneven', 'autofix.pid')

  if (options.off) {
    try {
      const pidStr = await fs.readFile(pidFile, 'utf8')
      const pid = parseInt(pidStr.trim(), 10)
      if (!isNaN(pid)) {
        process.kill(pid, 'SIGINT')
        
        // Wait up to 2 seconds for the background process to write the tokens file
        const tokensFile = path.join(root, '.uneven', 'autofix_tokens.txt')
        let tokens = '0'
        for (let i = 0; i < 20; i++) {
          await new Promise(resolve => setTimeout(resolve, 100))
          try {
            const content = await fs.readFile(tokensFile, 'utf8')
            tokens = content.trim()
            break
          } catch {}
        }
        
        console.log(chalk.green(`✓ Proactive autofix service (PID ${pid}) stopped.`))
        const totalTokens = parseInt(tokens, 10)
        if (totalTokens > 0) {
          console.log(chalk.dim(`  [Total tokens used by autofix: ${totalTokens}]`))
        }
        try { await fs.unlink(tokensFile) } catch {}
      }
      await fs.unlink(pidFile)
    } catch (err: any) {
      if (err.code === 'ENOENT') {
        console.log(chalk.yellow('⚠ No active autofix service found.'))
      } else {
        console.log(chalk.red(`✗ Failed to stop service: ${err.message}`))
      }
    }
    return
  }

  // Check if already running
  try {
    const existingPid = await fs.readFile(pidFile, 'utf8')
    const pid = parseInt(existingPid.trim(), 10)
    try {
      process.kill(pid, 0) // check if exists
      console.log(chalk.yellow(`⚠ Proactive autofix service is already running (PID ${pid}).`))
      console.log(chalk.dim('  To stop it, run: uneven-ai autofix --off'))
      return
    } catch {
      // Process not running, stale pid file
      await fs.unlink(pidFile)
    }
  } catch { /* ignore */ }

  const config = await loadConfig(undefined, root, 'autofix')
  if (options.provider) config.brain.provider = options.provider as any
  if (options.model) config.brain.model = options.model

  // Ensure proactive is enabled for this session
  if (!config.proactive) config.proactive = { enabled: true, autoFix: true, confirmBeforeFix: false }
  config.proactive.enabled = true

  const confirmBeforeFix = config.proactive?.confirmBeforeFix ?? false
  const watchConfirmBeforeFix = config.watch?.confirmBeforeFix ?? false
  const needsConfirmation = confirmBeforeFix || watchConfirmBeforeFix

  const isBackgroundChild = process.env.UNEVEN_AUTOFIX_BACKGROUND === 'true'

  if (!needsConfirmation && !isBackgroundChild) {
    // Parent process for autonomous autofix - daemonize!
    console.log(chalk.green('✓ Proactive autofix service active') + chalk.dim(`  brain: ${brainLabel(config.brain.provider, config.brain.model)}`))
    console.log(chalk.dim(`  Observing: ${config.proactive?.dirs?.join(', ') || 'project root'}`))
    console.log(chalk.dim('  Press Ctrl+C to stop or run "uneven-ai autofix --off"\n'))

    const { spawn } = await import('child_process')
    const isBunCompiled = process.argv[1]?.startsWith('/$bunfs/')
    const spawnCmd = isBunCompiled ? process.execPath : process.argv[0]
    const spawnArgs = isBunCompiled ? process.argv.slice(2) : process.argv.slice(1)

    const child = spawn(spawnCmd, spawnArgs, {
      detached: true,
      stdio: 'ignore',
      env: {
        ...process.env,
        UNEVEN_AUTOFIX_BACKGROUND: 'true'
      }
    })
    child.unref()
    return
  }

  // If we are in interactive mode OR we are the background child process
  let spinner: any = null
  if (!isBackgroundChild) {
    spinner = ora('Starting proactive autofix service...').start()
  }

  const uneven = new Uneven(config, root)

  if (!isBackgroundChild) {
    uneven.on('brain-ready', (event: UnevenEvent) => {
      const { provider, model } = event.data as { provider: string; model: string }
      if (spinner) {
        spinner.succeed(chalk.green('✓ Proactive autofix service active') + chalk.dim(`  brain: ${brainLabel(provider, model)}`))
      }
      console.log(chalk.dim(`  Observing: ${config.proactive?.dirs?.join(', ') || 'project root'}`))
      console.log(chalk.dim('  Press Ctrl+C to stop or run "uneven-ai autofix --off"\n'))
    })

    uneven.on('file-changed', (event: UnevenEvent) => {
      const d = event.data as any
      console.log(chalk.dim(`  ~ ${path.basename(d.path)} saved`))
    })

    uneven.on('fix-applied', (event: UnevenEvent) => {
      const { suggestion } = (event.data as any) ?? {}
      console.log(chalk.hex('#00ff8c')(`  ✓ Auto-fixed ${path.basename(suggestion.file)}: ${suggestion.explanation}`))
    })
  }

  // Save PID (child or foreground process)
  await fs.mkdir(path.dirname(pidFile), { recursive: true })
  await fs.writeFile(pidFile, process.pid.toString())

  const releaseLock = await acquireLock('autofix', root)
  
  const cleanup = async () => {
    const tokensFile = path.join(root, '.uneven', 'autofix_tokens.txt')
    try {
      await fs.writeFile(tokensFile, (uneven.totalTokensUsed || 0).toString(), 'utf8')
    } catch {}
    if (!isBackgroundChild && (uneven.totalTokensUsed || 0) > 0) {
      console.log(chalk.dim(`\n  [Total tokens used in autofix session: ${uneven.totalTokensUsed}]`))
    }
    await uneven.stop()
    releaseLock()
    try { await fs.unlink(pidFile) } catch { /* ignore */ }
    process.exit(0)
  }

  process.on('SIGINT', cleanup)
  process.on('SIGTERM', cleanup)

  try {
    await uneven.init()
    // Run ONLY proactive watch
    await uneven.watch({ terminal: false, proactive: true })
  } catch (error) {
    if ((error as any).code === 'ERR_USE_AFTER_CLOSE') return
    if (spinner && spinner.isSpinning) spinner.stop()
    handleCommandError(error, 'Autofix service failed')
  } finally {
    await cleanup()
  }
}
