import * as os from 'os'
import { interruptLocalInference, Logger } from '../../infrastructure/index.js'

export interface GuardianStats {
  cpuUsage: number // 0-100 total system average
  totalMemory: number
  freeMemory: number
  memoryUsagePercent: number
}

export class ResourceGuardian {
  private logger: Logger
  private checkInterval: NodeJS.Timeout | null = null
  private cpuThreshold: number = 87
  private memoryThresholdMb: number = 200
  private isActive: boolean = false
  private violationCount: number = 0
  private maxViolations: number = 3 // Must fail 3 times in a row (~3 seconds)
  private lastCpuSample: os.CpuInfo[] | null = null

  constructor(logger: Logger) {
    this.logger = logger
  }

  start(onInterrupt?: (reason: string) => void) {
    if (this.isActive) return
    this.isActive = true
    this.violationCount = 0
    this.lastCpuSample = os.cpus()

    this.checkInterval = setInterval(() => {
      const stats = this.getStats()

      // Check RAM (Interrupted immediately as RAM starvation causes swap-death fast)
      if (stats.freeMemory < this.memoryThresholdMb) {
        this.triggerInterrupt(`Memory critically low (${stats.freeMemory.toFixed(0)}MB free)`, onInterrupt)
        return
      }

      if (stats.cpuUsage > this.cpuThreshold) {
        this.violationCount++
        this.logger.debug(`Resource Guardian: CPU spike detected (${stats.cpuUsage.toFixed(1)}%). Violation ${this.violationCount}/${this.maxViolations}`)

        if (this.violationCount >= this.maxViolations) {
          this.triggerInterrupt(`Sustained CPU usage too high (${stats.cpuUsage.toFixed(1)}%)`, onInterrupt)
        }
      } else {
        this.violationCount = 0
      }
    }, 1000)
  }

  stop() {
    if (this.checkInterval) {
      clearInterval(this.checkInterval)
      this.checkInterval = null
    }
    this.isActive = false
    this.violationCount = 0
  }

  private getStats(): GuardianStats {
    const currentCpus = os.cpus()
    const totalMem = os.totalmem()
    const freeMem = os.freemem()

    let cpuUsage = 0
    
    if (this.lastCpuSample) {
      cpuUsage = this.calculateCpuUsage(this.lastCpuSample, currentCpus)
    }

    this.lastCpuSample = currentCpus

    return {
      cpuUsage,
      totalMemory: totalMem / (1024 * 1024),
      freeMemory: freeMem / (1024 * 1024),
      memoryUsagePercent: ((totalMem - freeMem) / totalMem) * 100
    }
  }

  private calculateCpuUsage(start: os.CpuInfo[], end: os.CpuInfo[]): number {
    if (start.length === 0 || start.length !== end.length) return 0

    let totalIdle = 0
    let totalTick = 0

    for (let i = 0; i < start.length; i++) {
      const s = start[i].times
      const e = end[i].times

      const idle = e.idle - s.idle
      const total = (e.user - s.user) + (e.nice - s.nice) + (e.sys - s.sys) + (e.irq - s.irq) + idle

      totalIdle += idle
      totalTick += total
    }

    if (totalTick === 0) return 0
    return (1 - totalIdle / totalTick) * 100
  }

  private triggerInterrupt(reason: string, callback?: (reason: string) => void) {
    this.logger.warn(`Resource Guardian: Triggering safety interrupt: ${reason}`)
    interruptLocalInference()
    this.stop()
    if (callback) {
      try {
        callback(reason)
      } catch (err) {
        this.logger.warn(`Resource Guardian: interrupt callback threw — ${err}`)
      }
    }
  }
}
