import { getNativeVersion } from '../../infrastructure/index.js'
import chalk from 'chalk'
import { HardwareDetector } from '../../domain/index.js'
import { Logger } from '../../infrastructure/index.js'

export async function infoAction() {
  console.log(chalk.bold.cyan('\n🛰️  UNEVEN AI — SYSTEM DIAGNOSTICS\n'))

  const { findProjectRoot } = await import('../../infrastructure/index.js')
  const root = await findProjectRoot()
  
  let logPath = '.uneven/info.md'
  const path = await import('path')
  if (!path.isAbsolute(logPath)) logPath = path.resolve(root, logPath)
  
  const logger = new Logger(logPath)
  const detector = new HardwareDetector(logger)

  // 1. Version Info
  console.log(`${chalk.white('  Engine Version :')} ${chalk.green(getNativeVersion())}`)
  console.log(`${chalk.white('  CLI Version    :')} ${chalk.green('0.11.0')}`)

  // 2. Hardware Detection
  process.stdout.write(chalk.white('  Hardware Scan  : ') + chalk.dim('Scanning...'))
  const gpu = await detector.detectGPU()
  process.stdout.clearLine(0)
  process.stdout.cursorTo(0)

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

  // 3. Status
  console.log(`\n${chalk.dim('---')}`)
  console.log(chalk.dim('Uneven AI is optimized for your hardware.'))
  console.log(chalk.dim('Configuration: ./.uneven/config.json\n'))
}
