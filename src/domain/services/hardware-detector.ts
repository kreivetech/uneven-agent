import * as os from 'os'
import { exec } from 'child_process'
import { promisify } from 'util'
import { Logger } from '../../infrastructure/index.js'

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

export interface HardwareInfo {
  gpu: GPUInfo
  cpuCores: number
  ramTotalMb: number
  isWeakSystem: boolean
  recommendation: string
}

/**
 * Utility to detect system hardware capabilities (GPU/VRAM/CPU/RAM)
 */
export class HardwareDetector {
  private logger: Logger

  constructor(logger: Logger) {
    this.logger = logger
  }

  /**
   * Complete system diagnostic
   */
  async detectSystem(): Promise<HardwareInfo> {
    const gpu = await this.detectGPU()
    const cpuCores = os.cpus().length
    const ramTotalMb = os.totalmem() / (1024 * 1024)
    
    // Logic for "Weak System" (minimum for smooth local LLM experience: 8GB RAM, 4 cores)
    const isWeakSystem = ramTotalMb < 7500 || cpuCores < 4
    
    let recommendation = "Your system is well-equipped for Uneven AI."
    if (isWeakSystem) {
      recommendation = "Low hardware detected. Local LLM might be slow or non-responsive. Consider using Gemini or Claude for a better experience."
    }

    return {
      gpu,
      cpuCores,
      ramTotalMb,
      isWeakSystem,
      recommendation
    }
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
      // 2. Fallback: Check for any GPU via platform-specific tools
      try {
        if (process.platform === 'win32') {
          // Windows: use wmic or powershell
          const { stdout: wmicOut } = await execAsync('wmic path win32_VideoController get name')
          if (wmicOut.toLowerCase().includes('nvidia')) {
            this.logger.debug('HardwareDetector: NVIDIA card seen via wmic, but drivers might be missing.')
          }
        } else {
          // Linux: use lspci
          const { stdout: lspciOut } = await execAsync('lspci 2>/dev/null | grep -i vga || true')
          if (lspciOut.toLowerCase().includes('nvidia')) {
             this.logger.debug('HardwareDetector: NVIDIA card seen via lspci, but drivers might be missing.')
          }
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
