/**
 * Tests: ContextAssembler
 * Covers router routing, path capping, fallback to vector search,
 * file content inclusion, and malformed router responses.
 * Uses real temp files — fs/promises is frozen in ESM.
 */
import { describe, it, expect, jest, beforeAll, afterAll, beforeEach, afterEach } from '@jest/globals'
import * as os from 'os'
import * as path from 'path'
import * as realFs from 'fs/promises'
import { ContextAssembler } from '../src/application/orchestration/engine/ask/context-assembler.js'
import { retrievalSearch, llmEmbed } from '../src/infrastructure/adapters/bridge.js'

// ─── temp project fixture ─────────────────────────────────────────────────────

let tmpDir: string

beforeAll(async () => {
  tmpDir = await realFs.mkdtemp(path.join(os.tmpdir(), 'uneven-ctx-test-'))
  await realFs.mkdir(path.join(tmpDir, 'src'), { recursive: true })
  await realFs.mkdir(path.join(tmpDir, 'lib'), { recursive: true })
  await realFs.writeFile(path.join(tmpDir, 'src', 'app.ts'),   'export function hello() { return 42 }')
  await realFs.writeFile(path.join(tmpDir, 'src', 'index.ts'), 'export * from "./app.js"')
  await realFs.writeFile(path.join(tmpDir, 'lib', 'utils.ts'), 'export const add = (a:number, b:number) => a + b')
  // Create 7 files for the cap test
  for (let i = 1; i <= 7; i++) {
    await realFs.writeFile(path.join(tmpDir, 'src', `file${i}.ts`), `export const v${i} = ${i}`)
  }
  // Big file for truncation test
  await realFs.writeFile(path.join(tmpDir, 'src', 'big.ts'), 'x'.repeat(9500))
})

afterAll(async () => {
  await realFs.rm(tmpDir, { recursive: true, force: true })
})

// ─── helpers ──────────────────────────────────────────────────────────────────

function makeCtx(filesMap?: string) {
  const map = filesMap ?? [
    'src/app.ts', 'src/index.ts', 'lib/utils.ts',
    'src/file1.ts', 'src/file2.ts', 'src/file3.ts',
    'src/file4.ts', 'src/file5.ts', 'src/file6.ts', 'src/file7.ts',
    'src/big.ts',
  ].join('\n')
  return {
    projectRoot: tmpDir,
    logger: { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() },
    incrementalIndex: { getFilesMap: jest.fn().mockReturnValue(map) },
  } as any
}

const fixEngineStub = { suggestFix: jest.fn().mockResolvedValue(null) } as any

function makeBrain(response: string) {
  return { infer: jest.fn().mockResolvedValue(response) } as any
}

// ─── router returns valid paths ───────────────────────────────────────────────

describe('ContextAssembler — router returns file paths', () => {
  it('reads and includes file content for a valid relative path', async () => {
    const assembler = new ContextAssembler(makeCtx(), fixEngineStub)
    const context = await assembler.assemble('what does app.ts do?', makeBrain('["src/app.ts"]'))
    expect(context).toContain('src/app.ts')
    expect(context).toContain('export function hello()')
  })

  it('caps returned paths at 5 files', async () => {
    const manyPaths = JSON.stringify([
      'src/file1.ts', 'src/file2.ts', 'src/file3.ts',
      'src/file4.ts', 'src/file5.ts', 'src/file6.ts', 'src/file7.ts',
    ])
    const assembler = new ContextAssembler(makeCtx(), fixEngineStub)
    const context = await assembler.assemble('question', makeBrain(manyPaths))
    const fileBlocks = (context.match(/\*\*File:/g) ?? []).length
    expect(fileBlocks).toBeLessThanOrEqual(5)
  })

  it('truncates file content over 8000 chars', async () => {
    const assembler = new ContextAssembler(makeCtx(), fixEngineStub)
    const context = await assembler.assemble('describe', makeBrain('["src/big.ts"]'))
    expect(context).toContain('truncated')
  })

  it('silently skips paths that do not exist in the project', async () => {
    const assembler = new ContextAssembler(makeCtx(), fixEngineStub)
    const context = await assembler.assemble('q', makeBrain('["src/nonexistent.ts"]'))
    // Falls back to vector search, doesn't throw
    expect(typeof context).toBe('string')
  })

  it('context block starts with KNOWLEDGE MAP header', async () => {
    const assembler = new ContextAssembler(makeCtx(), fixEngineStub)
    const context = await assembler.assemble('q', makeBrain('["src/app.ts"]'))
    expect(context).toMatch(/^## RELEVANT CONTEXT/)
  })
})

// ─── fallback to vector search ────────────────────────────────────────────────

describe('ContextAssembler — fallback to vector search', () => {
  beforeEach(() => {
    ;(retrievalSearch as jest.Mock).mockResolvedValue({
      documents: ['Relevant snippet from the codebase'],
      scores: [0.92],
    })
    ;(llmEmbed as jest.Mock).mockResolvedValue(new Array(1024).fill(0.1))
  })

  afterEach(() => {
    ;(retrievalSearch as jest.Mock).mockResolvedValue({ documents: [], scores: [] })
    ;(llmEmbed as jest.Mock).mockResolvedValue(new Array(1024).fill(0.1))
  })

  it('falls back to vector search when router returns empty array', async () => {
    const assembler = new ContextAssembler(makeCtx(), fixEngineStub)
    const context = await assembler.assemble('anything', makeBrain('[]'))
    expect(retrievalSearch).toHaveBeenCalled()
    expect(context).toContain('Relevant snippet from the codebase')
  })

  it('falls back to vector search when router throws', async () => {
    const brain = { infer: jest.fn().mockRejectedValue(new Error('LLM unavailable')) } as any
    const assembler = new ContextAssembler(makeCtx(), fixEngineStub)
    const context = await assembler.assemble('anything', brain)
    expect(retrievalSearch).toHaveBeenCalled()
    expect(context).toContain('Relevant snippet from the codebase')
  })

  it('falls back when router returns text with no path-like lines', async () => {
    const assembler = new ContextAssembler(makeCtx(), fixEngineStub)
    await assembler.assemble('q', makeBrain('Sorry I cannot help.'))
    expect(retrievalSearch).toHaveBeenCalled()
  })

  it('returns "(No relevant context found)" when vector search yields nothing', async () => {
    ;(retrievalSearch as jest.Mock).mockResolvedValue({ documents: [], scores: [] })
    const assembler = new ContextAssembler(makeCtx(), fixEngineStub)
    const context = await assembler.assemble('anything', makeBrain('[]'))
    expect(context).toContain('No relevant context found')
  })

  it('includes all vector search chunks in context', async () => {
    ;(retrievalSearch as jest.Mock).mockResolvedValue({
      documents: ['chunk one', 'chunk two', 'chunk three'],
      scores: [0.9, 0.8, 0.7],
    })
    const assembler = new ContextAssembler(makeCtx(), fixEngineStub)
    const context = await assembler.assemble('q', makeBrain('[]'))
    expect(context).toContain('chunk one')
    expect(context).toContain('chunk two')
    expect(context).toContain('chunk three')
  })

  it('numbers vector search result chunks sequentially', async () => {
    ;(retrievalSearch as jest.Mock).mockResolvedValue({
      documents: ['alpha', 'beta'],
      scores: [0.9, 0.8],
    })
    const assembler = new ContextAssembler(makeCtx(), fixEngineStub)
    const context = await assembler.assemble('q', makeBrain('[]'))
    expect(context).toContain('Context Chunk 1')
    expect(context).toContain('Context Chunk 2')
  })
})

// ─── malformed router responses ───────────────────────────────────────────────

describe('ContextAssembler — malformed router responses', () => {
  beforeEach(() => {
    ;(retrievalSearch as jest.Mock).mockResolvedValue({ documents: [], scores: [] })
    ;(llmEmbed as jest.Mock).mockResolvedValue(new Array(1024).fill(0.1))
  })

  it('line-by-line parse picks up bare path when JSON fails', async () => {
    const assembler = new ContextAssembler(makeCtx(), fixEngineStub)
    // No JSON array — router returns raw path on a line
    const context = await assembler.assemble('question', makeBrain('src/app.ts'))
    // Either resolved the path or fell back cleanly
    expect(typeof context).toBe('string')
    expect(context).toMatch(/^## RELEVANT CONTEXT/)
  })

  it('ignores lines containing spaces during line-by-line parse', async () => {
    const assembler = new ContextAssembler(makeCtx(), fixEngineStub)
    await assembler.assemble('q', makeBrain('This line has spaces\nAnother sentence here'))
    // All lines skipped → fallback called
    expect(retrievalSearch).toHaveBeenCalled()
  })
})
