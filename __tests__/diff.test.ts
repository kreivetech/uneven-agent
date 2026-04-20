import { jest, describe, it, expect, beforeAll, beforeEach } from '@jest/globals'
import * as crypto from 'crypto'
import type { PendingDiff } from '../src/domain/entities/session/index.js'

// ─── Shared mock handles ──────────────────────────────────────────────────────

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let mockReadFile:     any
let mockWriteFile:    any
let mockSnapshotTake: any

let findDiff: (diffs: PendingDiff[], idPrefix: string) => PendingDiff | undefined
let applyDiff: (diff: PendingDiff, session: any) => Promise<void>

// ─── Module setup ─────────────────────────────────────────────────────────────

beforeAll(async () => {
  const mockModule = (jest as any).unstable_mockModule.bind(jest)

  mockReadFile     = jest.fn()
  mockWriteFile    = jest.fn()
  mockSnapshotTake = jest.fn()
  mockSnapshotTake.mockResolvedValue(undefined)

  await mockModule('fs/promises', () => ({
    readFile:  mockReadFile,
    writeFile: mockWriteFile,
  }))

  // SnapshotManager constructor calls mkdirSync — must be mocked to avoid FS writes
  await mockModule('../src/domain/entities/snapshot.js', () => ({
    SnapshotManager: jest.fn().mockImplementation(() => ({
      take: mockSnapshotTake,
    })),
  }))

  const mod = await import('../src/cli/commands/diff.js')
  findDiff  = (mod as any).findDiff
  applyDiff = (mod as any).applyDiff
})

beforeEach(() => {
  jest.clearAllMocks()
  mockSnapshotTake.mockResolvedValue(undefined)
}, 30000)

// ─── Helpers ──────────────────────────────────────────────────────────────────

function makeDiff(overrides: Partial<PendingDiff> = {}): PendingDiff {
  return {
    id:               'abcdef12-0000-0000-0000-000000000000',
    createdAt:        new Date().toISOString(),
    file:             '/tmp/test-file.ts',
    errorCode:        'TS2339',
    errorMessage:     "Property 'foo' does not exist on type 'Bar'",
    errorLine:        10,
    explanation:      'Property does not exist',
    suggestedFix:     'Add property foo to Bar',
    beforeCode:       'const x = bar.foo',
    afterCode:        'const x = (bar as any).foo',
    confidence:       0.9,
    expectedChecksum: '',
    status:           'pending',
    ...overrides,
  }
}

function sha256(text: string): string {
  return crypto.createHash('sha256').update(text).digest('hex')
}

// ─── findDiff ─────────────────────────────────────────────────────────────────

describe('findDiff', () => {
  it('returns the diff when the full id matches', () => {
    const diff = makeDiff()
    expect(findDiff([diff], diff.id)).toBe(diff)
  })

  it('returns the diff on a partial id prefix match', () => {
    const diff = makeDiff()
    expect(findDiff([diff], 'abcdef12')).toBe(diff)
  })

  it('ignores diffs that are not pending', () => {
    const diff = makeDiff({ status: 'applied' })
    expect(findDiff([diff], 'abcdef12')).toBeUndefined()
  })

  it('ignores diffs whose id does not start with the prefix', () => {
    const diff = makeDiff()
    expect(findDiff([diff], 'zzzzzzzz')).toBeUndefined()
  })

  it('returns undefined for an empty list', () => {
    expect(findDiff([], 'abcdef12')).toBeUndefined()
  })

  it('returns the first matching pending diff among many', () => {
    const a = makeDiff({ id: 'aaa00000-0000-0000-0000-000000000000' })
    const b = makeDiff({ id: 'bbb00000-0000-0000-0000-000000000000' })
    expect(findDiff([a, b], 'aaa')).toBe(a)
    expect(findDiff([a, b], 'bbb')).toBe(b)
  })
})

// ─── applyDiff ────────────────────────────────────────────────────────────────

describe('applyDiff', () => {
  it('applies the diff and resolves the session when everything matches', async () => {
    const fileContent = 'const x = bar.foo\nconsole.log(x)\n'
    const checksum    = sha256(fileContent)
    const diff        = makeDiff({ expectedChecksum: checksum })
    const session     = { resolveDiff: jest.fn() }

    mockReadFile.mockResolvedValue(fileContent)
    mockWriteFile.mockResolvedValue(undefined)

    await applyDiff(diff, session)

    expect(mockWriteFile).toHaveBeenCalledWith(
      diff.file,
      fileContent.replace(diff.beforeCode, diff.afterCode),
      'utf-8',
    )
    expect(session.resolveDiff).toHaveBeenCalledWith(diff.id, 'applied')
    expect(mockSnapshotTake).toHaveBeenCalledWith(
      diff.file,
      expect.stringContaining(diff.id.slice(0, 8)),
    )
  })

  it('throws when the checksum does not match', async () => {
    const diff    = makeDiff({ expectedChecksum: 'aaaa' })
    const session = { resolveDiff: jest.fn() }

    mockReadFile.mockResolvedValue('something completely different')

    await expect(applyDiff(diff, session)).rejects.toThrow(
      'File was modified after the diff was created',
    )
    expect(session.resolveDiff).not.toHaveBeenCalled()
  })

  it('throws when beforeCode is not found in the file', async () => {
    const fileContent = 'console.log("no match here")\n'
    const diff        = makeDiff({
      expectedChecksum: sha256(fileContent),
      beforeCode:       'const x = bar.foo',
    })
    const session = { resolveDiff: jest.fn() }

    mockReadFile.mockResolvedValue(fileContent)

    await expect(applyDiff(diff, session)).rejects.toThrow(
      'Could not locate the original code block',
    )
    expect(session.resolveDiff).not.toHaveBeenCalled()
  })

  it('skips checksum check when expectedChecksum is empty', async () => {
    const fileContent = 'const x = bar.foo\n'
    const diff        = makeDiff({ expectedChecksum: '' })
    const session     = { resolveDiff: jest.fn() }

    mockReadFile.mockResolvedValue(fileContent)
    mockWriteFile.mockResolvedValue(undefined)

    await expect(applyDiff(diff, session)).resolves.toBeUndefined()
    expect(session.resolveDiff).toHaveBeenCalledWith(diff.id, 'applied')
  })

  it('throws when the file does not exist', async () => {
    const diff    = makeDiff()
    const session = { resolveDiff: jest.fn() }

    mockReadFile.mockRejectedValue(new Error('ENOENT'))

    await expect(applyDiff(diff, session)).rejects.toThrow('File not found')
    expect(session.resolveDiff).not.toHaveBeenCalled()
  })

  it('throws when diff has no file path', async () => {
    const diff    = makeDiff({ file: '' })
    const session = { resolveDiff: jest.fn() }

    await expect(applyDiff(diff, session)).rejects.toThrow('Diff has no file path')
  })
})
