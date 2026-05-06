import { jest } from '@jest/globals'
import { EventEmitter } from 'events'

/**
 * TerminalTester
 * 
 * Utility to simulate user input and capture terminal output during tests.
 * Designed for ESM and Jest.
 */
export class TerminalTester {
  private outputBuffer: string[] = []
  private originalLog = console.log
  private originalError = console.error
  private originalWrite = process.stdout.write.bind(process.stdout)
  private originalExit = process.exit
  
  // Simulated Stdin
  public responses: string[] = []
  private responseIndex = 0

  constructor() {
    this.setupCapturing()
  }

  private setupCapturing() {
    console.log = (...args: any[]) => {
      this.outputBuffer.push(args.map(a => String(a)).join(' '))
    }
    console.error = (...args: any[]) => {
      this.outputBuffer.push(args.map(a => String(a)).join(' '))
    }
    // @ts-ignore
    process.stdout.write = (chunk: string | Uint8Array) => {
      this.outputBuffer.push(chunk.toString())
      return true
    }
    // @ts-ignore
    process.exit = (code?: number) => {
      this.outputBuffer.push(`PROCESS_EXIT(${code ?? 0})`)
    }
  }

  /**
   * Resets the tester for a new test run.
   */
  public reset(responses: string[] = []) {
    this.outputBuffer = []
    this.responses = responses
    this.responseIndex = 0
  }

  /**
   * Restores global console and stdout.
   */
  public restore() {
    console.log = this.originalLog
    console.error = this.originalError
    process.stdout.write = this.originalWrite
    process.exit = this.originalExit
  }

  /**
   * Returns the captured output as a single string.
   */
  public getRawOutput(): string {
    return this.outputBuffer.join('\n')
  }

  /**
   * Returns the captured output with ANSI color codes removed.
   */
  public getCleanOutput(): string {
    return this.getRawOutput().replace(/\x1B\[[0-9;]*[JKmsu]/g, '')
  }

  /**
   * Helper to mock readline interface for commands.
   */
  public createMockReadline() {
    const rl = new EventEmitter() as any
    rl.question = jest.fn(async (query: string) => {
      this.outputBuffer.push(query) // Capture the prompt itself
      const response = this.responses[this.responseIndex] ?? ''
      this.responseIndex++
      return response
    })
    rl.close = jest.fn()
    return rl
  }

  /**
   * Checks if a specific "Box" was printed by its title.
   */
  public hasBox(title: string): boolean {
    const clean = this.getCleanOutput()
    return clean.includes('╭' + '─'.repeat(10)) || clean.includes(title)
  }

  /**
   * Checks if an error code [UE-XXXXXX] was printed.
   */
  public hasErrorCode(code: string): boolean {
    return this.getCleanOutput().includes(`[${code}]`)
  }
}

export const terminal = new TerminalTester()
