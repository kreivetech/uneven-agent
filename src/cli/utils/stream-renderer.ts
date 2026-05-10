import chalk from 'chalk'

const D = (s: string) => chalk.hex('#6b7a96')(s)   // dim grey
const C = (s: string) => chalk.hex('#e8edf5')(s)   // crystal/whiteish text

export interface StreamRendererOptions {
  delay?: number    // base delay in ms
  prefix?: string   // line prefix for multi-line output
  color?: (s: string) => string
}

/**
 * StreamRenderer provides smooth, non-stuttering output for AI tokens.
 * It uses a dynamic buffer to ensure the UI feels alive and responsive
 * even when tokens arrive in bursts.
 */
export class StreamRenderer {
  private queue: string[] = []
  private isRunning: boolean = false
  private options: Required<StreamRendererOptions>
  private lastCharWasNewline: boolean = false

  constructor(options: StreamRendererOptions = {}) {
    this.options = {
      delay: options.delay ?? 15,
      prefix: options.prefix ?? '  │  ',
      color: options.color ?? C
    }
  }

  /**
   * Push a new token into the rendering queue.
   */
  push(token: string) {
    // Split token by characters to allow fine-grained smooth rendering
    // but keep newlines as single units to handle prefixing correctly.
    for (const char of token) {
      this.queue.push(char)
    }
    
    if (!this.isRunning) {
      this.start()
    }
  }

  private async start() {
    this.isRunning = true
    
    while (this.queue.length > 0) {
      // Dynamic speed adjustment: if the queue is backing up, speed up the rendering.
      const currentDelay = this.queue.length > 50 ? 0 : this.options.delay
      
      const char = this.queue.shift()!
      
      if (char === '\n') {
        process.stdout.write('\n' + D(this.options.prefix))
        this.lastCharWasNewline = true
      } else {
        process.stdout.write(this.options.color(char))
        this.lastCharWasNewline = false
      }

      if (currentDelay > 0) {
        await new Promise(resolve => setTimeout(resolve, currentDelay))
      }
    }
    
    this.isRunning = false
  }

  /**
   * Finalizes the stream and ensures all tokens are flushed.
   */
  async flush() {
    while (this.isRunning) {
      await new Promise(resolve => setTimeout(resolve, 50))
    }
  }
}
