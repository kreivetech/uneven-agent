import * as fs from 'fs'
import * as path from 'path'
import chalk from 'chalk'
import { findProjectRoot } from '../../infrastructure/index.js'
import { handleCommandError } from '../errors.js'

export async function logCommand(): Promise<void> {
  const root = await findProjectRoot()
  const logPath = path.join(root, '.uneven/log.md')

  try {
    if (!fs.existsSync(logPath)) {
      console.log(chalk.yellow('No log file found. Run: uneven-ai init'))
      return
    }

    console.log(chalk.blue('Uneven Log:\n'))
    await new Promise<void>((resolve, reject) => {
      const stream = fs.createReadStream(logPath, { encoding: 'utf-8' })
      stream.pipe(process.stdout, { end: false })
      stream.on('end', resolve)
      stream.on('error', reject)
    })
    process.stdout.write('\n')
  } catch (error) {
    handleCommandError(error, 'Failed to read log')
  }
}
