import * as path from 'path'
import { readFileSync } from 'fs'
import { fileURLToPath } from 'url'
import chalk from 'chalk'
import { getNativeVersion, findProjectRoot, Logger } from '../../infrastructure/index.js'
import { HardwareDetector } from '../../domain/index.js'
import { handleCommandError } from '../errors.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

export async function infoAction() {
  try {
    console.log(chalk.bold.cyan('\n🛰️  UNEVEN AI — SYSTEM DIAGNOSTICS\n'))

    const root = await findProjectRoot()
    const logPath = path.resolve(root, '.uneven/info.md')
    const logger = new Logger(logPath)
    const detector = new HardwareDetector(logger)

    const pkgPath = path.resolve(__dirname, '../../../package.json')
    let pkg = { version: '1.10.3' }
    try {
      pkg = JSON.parse(readFileSync(pkgPath, 'utf-8'))
    } catch { /* graceful fallback */ }

    console.log(`${chalk.white('  Engine Version :')} ${chalk.green(getNativeVersion())}`)
    console.log(`${chalk.white('  CLI Version    :')} ${chalk.green(pkg.version)}`)

    process.stdout.write(chalk.white('  Hardware Scan  : ') + chalk.dim('Scanning...'))
    const gpu = await detector.detectGPU()
    if (process.stdout.isTTY) {
      process.stdout.clearLine(0)
      process.stdout.cursorTo(0)
    } else {
      process.stdout.write('\n')
    }

    if (gpu.detected) {
      console.log(`${chalk.white('  GPU Detected   :')} ${chalk.hex('#FFD700')(gpu.name)}`)
      console.log(`${chalk.white('  VRAM Total     :')} ${chalk.cyan(gpu.vramTotal + ' MB')}`)
      console.log(`${chalk.white('  VRAM Free      :')} ${chalk.cyan(gpu.vramFree + ' MB')}`)
      console.log(`${chalk.white('  Acceleration   :')} ${chalk.bold.green('⚡ ACTIVE (CUDA/GPU)')}`)
      console.log(`${chalk.white('  Auto-Layers    :')} ${chalk.hex('#A8C8FF')(gpu.recommendation.gpuLayers)}`)
    } else {
      console.log(`${chalk.white('  GPU Status     :')} ${chalk.yellow('Not found or drivers missing')}`)
      console.log(`${chalk.white('  Acceleration   :')} ${chalk.dim('CPU Only (AVX/NEON optimized)')}`)
    }

    console.log(`\n${chalk.dim('---')}`)
    console.log(chalk.dim('Uneven AI is optimized for your hardware.'))
    console.log(chalk.dim('Configuration: ./.uneven/config.json\n'))
  } catch (error) {
    handleCommandError(error, 'System diagnostics failed')
  }
}
