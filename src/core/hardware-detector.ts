import { exec } from 'child_process'
import { promisify } from 'util'
import { Logger } from './logger/index.js'

const execAsync = promisify(exec)

export interface GPUInfo {
  detected: boolean
  name?: string
  vramTotal?: number // in MB
  vramFree?: number  // in MB
  recommendation: {
    gpuLayers: number
    useGPU: boolean
  }
}

/**
 * Utility to detect system hardware capabilities (GPU/VRAM)
 */
export class HardwareDetector {
  private logger: Logger

  constructor(logger: Logger) {
    this.logger = logger
  }

  /**
   * Detects available NVIDIA GPUs and their VRAM status
   */
  async detectGPU(): Promise<GPUInfo> {
    try {
      // 1. Try NVIDIA-SMI (Primary source for CUDA)
      const { stdout } = await execAsync('nvidia-smi --query-gpu=name,memory.total,memory.free --format=csv,noheader,nounits')
      
      const lines = stdout.trim().split('\n')
      if (lines.length > 0) {
        const [name, total, free] = lines[0].split(',').map(s => s.trim())
        const vramTotal = parseInt(total)
        const vramFree = parseInt(free)

        this.logger.info(`HardwareDetector: NVIDIA GPU detected: ${name} (${vramTotal}MB VRAM)`)

        // Conservative logic: if we have more than 2GB free VRAM, use 32 layers
        // If we have less, use fewer layers to avoid system UI lag
        const useGPU = vramFree > 1024
        const gpuLayers = vramFree > 4096 ? 35 : vramFree > 2048 ? 32 : vramFree > 1024 ? 16 : 0

        return {
          detected: true,
          name,
          vramTotal,
          vramFree,
          recommendation: { useGPU, gpuLayers }
        }
      }
    } catch (err) {
      // 2. Fallback: Check for any GPU via lspci
      try {
        const { stdout: lspciOut } = await execAsync('lspci | grep -i vga')
        if (lspciOut.toLowerCase().includes('nvidia')) {
           this.logger.debug('HardwareDetector: NVIDIA card seen via lspci, but drivers might be missing.')
        }
      } catch { /* ignore */ }
    }

    this.logger.debug('HardwareDetector: No compatible NVIDIA GPU detected or drivers missing.')
    return {
      detected: false,
      recommendation: { useGPU: false, gpuLayers: 0 }
    }
  }
}
