import ora from 'ora'
import * as path from 'path'
import { Uneven } from '../../index.js'
import { loadConfig, findProjectRoot, Logger } from '../../infrastructure/index.js'
import { ResourceGuardian } from '../../domain/index.js'
import { handleCommandError } from '../errors.js'
import { t, blank } from '../theme.js'

export async function askCommand(
  question: string,
  options: { provider?: string; model?: string } = {}
): Promise<void> {
  const spinner = ora({ text: t.dim('Thinking...'), color: 'blue' }).start()
  let guardian: InstanceType<typeof ResourceGuardian> | undefined
  let uneven: Uneven | undefined

  try {
    const root = await findProjectRoot()
    const config = await loadConfig(undefined, root, 'ask')
    if (options.provider) config.brain.provider = options.provider as typeof config.brain.provider
    if (options.model) config.brain.model = options.model
    
    uneven = new Uneven(config, root)
    await uneven.init()

    const logPath = path.resolve(root, '.uneven/logs/guardian.md')
    guardian = new ResourceGuardian(new Logger(logPath))

    guardian.start((reason) => {
      if (!spinner.isSpinning) return
      const isLocal = config.brain.provider === 'local'
      spinner.warn(t.rust(`Safety interrupt: ${reason}`))
      blank()
      if (isLocal) {
        console.log(t.dim('  Action stopped to prevent system freeze during local inference.'))
      } else {
        console.log(t.dim(`  System is under heavy external load (${config.brain.provider} mode).`))
        console.log(t.dim('  Action stopped to keep your machine responsive.'))
      }
      blank()
      process.exit(0)
    })

    const { StreamRenderer } = await import('../utils/stream-renderer.js')
    const renderer = new StreamRenderer({ color: t.crystal })
    
    let streamingStarted = false
    const answer = await uneven.ask(question, (token) => {
      if (spinner.isSpinning) {
        spinner.stop()
        blank()
        console.log(t.dim('  ┌─ Response'))
        process.stdout.write(t.dim('  │  '))
        streamingStarted = true
      }
      renderer.push(token)
    })

    await renderer.flush()

    if (streamingStarted) {
      process.stdout.write('\n')
      console.log(t.dim('  └─ Done'))
    } else {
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
    }

    if (uneven.lastTokensUsed) {
      console.log(t.dim(`  [Tokens used: ${uneven.lastTokensUsed}]`))
    }
    blank()
  } catch (error) {
    if (spinner.isSpinning) spinner.stop()
    handleCommandError(error, 'Ask failed')
  } finally {
    if (uneven) await uneven.stop()
    guardian?.stop()
  }
}
