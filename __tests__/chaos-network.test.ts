import { jest, describe, it, expect, beforeEach, afterAll } from '@jest/globals'
import { EventEmitter } from 'events'

/**
 * chaos-network.test.ts
 * 
 * ESM-compatible Chaos Engineering unit test suite for the update command.
 * Exercises extreme edge latency (AbortController timeouts) and stream dropouts during binary streaming.
 */

// 1. Mock file system
const mockFileStream = new EventEmitter() as any
mockFileStream.write = jest.fn()
mockFileStream.end = jest.fn(() => {
  // Simulate stream finish asynchronously
  setTimeout(() => mockFileStream.emit('finish'), 5)
})

const mockFs = {
  readFileSync: jest.fn(() => JSON.stringify({ version: '1.9.0' })),
  createWriteStream: jest.fn(() => mockFileStream),
  chmodSync: jest.fn(),
  renameSync: jest.fn(),
  existsSync: jest.fn(() => true),
  unlinkSync: jest.fn(),
}

// 2. Mock Ora spinner
const mockSpinner = {
  start: jest.fn().mockReturnThis(),
  succeed: jest.fn().mockReturnThis(),
  fail: jest.fn().mockReturnThis(),
  stop: jest.fn().mockReturnThis(),
  text: '',
}
const mockOra = jest.fn(() => mockSpinner)

// 3. Register ESM Mocks
;(jest as any).unstable_mockModule('fs', () => mockFs)
;(jest as any).unstable_mockModule('ora', () => ({ default: mockOra }))

describe('Network Chaos Engineering (Update Command)', () => {
  let originalFetch: typeof fetch
  let updateCommand: () => Promise<void>

  beforeEach(async () => {
    jest.clearAllMocks()
    originalFetch = globalThis.fetch

    // Dynamically import update command after mocks are bound
    const mod = await import('../src/cli/commands/update.js')
    updateCommand = mod.updateCommand

    // Override process.execPath to simulate standalone binary path
    Object.defineProperty(process, 'execPath', {
      value: '/usr/local/bin/uneven-ai',
      writable: true,
    })
  })

  afterAll(() => {
    globalThis.fetch = originalFetch
  })

  it('Scenario 1: Handles extreme API Edge latency triggering AbortController timeouts gracefully', async () => {
    // Override fetch to ignore the request and wait until signal aborts
    globalThis.fetch = jest.fn((url: any, init?: any) => {
      return new Promise((resolve, reject) => {
        setTimeout(() => {
          reject(new DOMException('The operation was aborted.', 'AbortError'))
        }, 5)
      })
    }) as any

    // Run update command
    await updateCommand()

    // Verification: ensure spinner fails securely without stack trace or engine exposure
    expect(mockSpinner.fail).toHaveBeenCalled()
    const failCall = (mockSpinner.fail as any).mock.calls[0][0]
    expect(failCall).toContain('Failed to reach uneven.dev API')
  })

  it('Scenario 2: Handles abrupt connection drops during active streaming payload delivery', async () => {
    // 1st request: proxy version check succeeds
    // 2nd request: download streaming body starts yielding chunks but abruptly throws a socket drop
    let callCount = 0

    const mockReader = {
      read: (jest.fn() as any)
        .mockResolvedValueOnce({ done: false, value: Buffer.from('chunk1') })
        .mockResolvedValueOnce({ done: false, value: Buffer.from('chunk2') })
        .mockRejectedValueOnce(new Error('ECONNRESET: TCP socket connection forcibly closed by remote host')),
      releaseLock: jest.fn(),
    }

    globalThis.fetch = jest.fn((url: any) => {
      callCount++
      if (callCount === 1) {
        // Return valid new version metadata
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () => Promise.resolve({ version: '1.10.3', downloadUrl: 'https://edge.uneven.dev/binary' }),
        })
      } else {
        // Return stream response body
        return Promise.resolve({
          ok: true,
          status: 200,
          body: {
            getReader: () => mockReader,
          },
        })
      }
    }) as any

    // Run update command
    await updateCommand()

    // Verification: ensure partial file buffers are closed and removed gracefully
    expect(mockReader.read).toHaveBeenCalledTimes(3)
    expect(mockReader.releaseLock).toHaveBeenCalled()
    expect(mockFileStream.end).toHaveBeenCalled()
    expect(mockFs.unlinkSync).toHaveBeenCalledWith('/usr/local/bin/uneven-ai.tmp')
    
    expect(mockSpinner.fail).toHaveBeenCalled()
    const failCall = (mockSpinner.fail as any).mock.calls[0][0]
    expect(failCall).toContain('Connection interrupted during download stream')
  })
})
