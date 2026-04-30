import { jest, describe, it, expect, beforeAll } from '@jest/globals'

let parseFiles: (response: string) => { filename: string; content: string }[]
let parseFilesWithId: (response: string, sessionId: string) => { filename: string; content: string }[]

beforeAll(async () => {
  const mock: (path: string, factory: () => Record<string, unknown>) => void =
    (jest as any).unstable_mockModule.bind(jest)

  mock('../src/index.js', () => ({ Uneven: class {}, UnevenEvent: {} }))

  mock('../src/infrastructure/index.js', () => ({
    loadConfig:      jest.fn(async () => ({})),
    findProjectRoot: jest.fn(async () => '/mock/root'),
    acquireLock:     jest.fn(async () => () => {}),
    brainLabel:      jest.fn(() => ''),
    license:         { requirePro: jest.fn(async () => {}) },
    Logger:          jest.fn().mockImplementation(() => ({})),
    GitManager:      jest.fn().mockImplementation(() => ({})),
  }))

  mock('../src/application/index.js', () => ({
    SecurityReporter:       jest.fn().mockImplementation(() => ({})),
    PentestSecurityContext: jest.fn().mockImplementation(() => ({})),
  }))

  mock('../src/cli/theme.js', () => ({
    t:     { dim: (s: string) => s, crystal: (s: string) => s, accent: (s: string) => s, rust: (s: string) => s, green: (s: string) => s },
    blank: jest.fn(),
    info:  jest.fn(),
  }))

  const mod = await import('../src/cli/commands/askf.js')
  parseFiles     = (mod as any).parseFiles
  parseFilesWithId = (mod as any).parseFilesWithId
})

// ─── parseFilesWithId ─────────────────────────────────────────────────────────

describe('parseFilesWithId', () => {
  it('parses a single file block', () => {
    const response = [
      'FILE_ABC123: index.ts',
      '```typescript',
      'const x = 1',
      '```',
      'END_FILE_ABC123',
    ].join('\n')

    const files = parseFilesWithId(response, 'ABC123')
    expect(files).toHaveLength(1)
    expect(files[0].filename).toBe('index.ts')
    expect(files[0].content).toContain('const x = 1')
  })

  it('parses multiple file blocks', () => {
    const response = [
      'FILE_XY9Z: a.ts',
      '```typescript',
      'const a = 1',
      '```',
      'END_FILE_XY9Z',
      '',
      'FILE_XY9Z: b.ts',
      '```typescript',
      'const b = 2',
      '```',
      'END_FILE_XY9Z',
    ].join('\n')

    const files = parseFilesWithId(response, 'XY9Z')
    expect(files).toHaveLength(2)
    expect(files[0].filename).toBe('a.ts')
    expect(files[1].filename).toBe('b.ts')
  })

  it('tolerates a blank line between filename and opening code fence', () => {
    const response = [
      'FILE_ID001: server.ts',
      '',
      '```typescript',
      'export default {}',
      '```',
      'END_FILE_ID001',
    ].join('\n')

    const files = parseFilesWithId(response, 'ID001')
    expect(files).toHaveLength(1)
    expect(files[0].filename).toBe('server.ts')
  })

  it('returns empty when session ID does not match', () => {
    const response = [
      'FILE_WRONG: foo.ts',
      '```typescript',
      'const x = 1',
      '```',
      'END_FILE_WRONG',
    ].join('\n')

    expect(parseFilesWithId(response, 'RIGHT')).toHaveLength(0)
  })
})

// ─── parseFiles — Pattern 1: FILE: / END_FILE with fences ────────────────────

describe('parseFiles — Pattern 1 (FILE: marker with fences)', () => {
  it('parses a single file', () => {
    const response = [
      'FILE: hello.py',
      '```python',
      'print("hello")',
      '```',
      'END_FILE',
    ].join('\n')

    const files = parseFiles(response)
    expect(files).toHaveLength(1)
    expect(files[0].filename).toBe('hello.py')
    expect(files[0].content).toContain('print("hello")')
  })

  it('parses multiple files', () => {
    const response = [
      'FILE: a.js',
      '```javascript',
      'const a = 1',
      '```',
      'END_FILE',
      'FILE: b.js',
      '```javascript',
      'const b = 2',
      '```',
      'END_FILE',
    ].join('\n')

    const files = parseFiles(response)
    expect(files).toHaveLength(2)
  })
})

// ─── parseFiles — Pattern 2: FILE: / END_FILE without fences ─────────────────

describe('parseFiles — Pattern 2 (FILE: marker without fences)', () => {
  it('parses plain content block', () => {
    const response = [
      'FILE: notes.txt',
      'line one',
      'line two',
      'END_FILE',
    ].join('\n')

    const files = parseFiles(response)
    expect(files).toHaveLength(1)
    expect(files[0].filename).toBe('notes.txt')
    expect(files[0].content).toContain('line one')
  })
})

// ─── parseFiles — Pattern 3: code block with filename comment ────────────────

describe('parseFiles — Pattern 3 (code block with filename comment)', () => {
  it('parses block with // filename comment', () => {
    const response = [
      '```typescript',
      '// server.ts',
      'export default {}',
      '```',
    ].join('\n')

    const files = parseFiles(response)
    expect(files).toHaveLength(1)
    expect(files[0].filename).toBe('server.ts')
  })

  it('parses block with <!-- filename --> comment', () => {
    const response = [
      '```html',
      '<!-- index.html -->',
      '<h1>Hello</h1>',
      '```',
    ].join('\n')

    const files = parseFiles(response)
    expect(files).toHaveLength(1)
    expect(files[0].filename).toBe('index.html')
  })

  it('does NOT create a file from a code block without a filename comment', () => {
    const response = [
      'Here is an example:',
      '```typescript',
      'const x = 42',
      '```',
      'That is all.',
    ].join('\n')

    const files = parseFiles(response)
    expect(files).toHaveLength(0)
  })

  it('does NOT produce spurious output.ts files from explanation blocks', () => {
    const response = [
      'Use it like this:',
      '```typescript',
      'import { foo } from "./foo"',
      'foo()',
      '```',
      'And also like this:',
      '```python',
      'import bar',
      'bar.run()',
      '```',
    ].join('\n')

    const files = parseFiles(response)
    expect(files).toHaveLength(0)
  })
})
