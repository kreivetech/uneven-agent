import { describe, it, expect } from '@jest/globals'
import { classifyIntent, extractFilePath } from '../src/cli/shell/intent-classifier.js'

// ─── extractFilePath ──────────────────────────────────────────────────────────

describe('extractFilePath', () => {
  it('extracts a simple relative path',     () => expect(extractFilePath('explain src/app.ts')).toBe('src/app.ts'))
  it('extracts a path starting with ./',   () => expect(extractFilePath('docs ./src/utils/parser.ts')).toBe('./src/utils/parser.ts'))
  it('extracts a path starting with ../',  () => expect(extractFilePath('explain ../lib/index.js')).toBe('../lib/index.js'))
  it('extracts a bare filename',            () => expect(extractFilePath('explain app.ts')).toBe('app.ts'))
  it('returns undefined for no path',       () => expect(extractFilePath('index my project')).toBeUndefined())
  it('returns undefined for no extension', () => expect(extractFilePath('explain this thing')).toBeUndefined())
})

// ─── classifyIntent — exact command names ─────────────────────────────────────

describe('classifyIntent — exit', () => {
  it.each(['exit', 'quit', 'bye'])('classifies "%s"', (w) =>
    expect(classifyIntent(w).action).toBe('exit'))
})

describe('classifyIntent — simple commands', () => {
  it('help',   () => expect(classifyIntent('help').action).toBe('help'))
  it('log',    () => expect(classifyIntent('log').action).toBe('log'))
  it('undo',   () => expect(classifyIntent('undo').action).toBe('undo'))
  it('index',  () => expect(classifyIntent('index').action).toBe('index'))
  it('scan',   () => expect(classifyIntent('scan').action).toBe('scan'))
  it('watch',  () => expect(classifyIntent('watch').action).toBe('watch'))
  it('askf',   () => expect(classifyIntent('askf create a server').action).toBe('askf'))
})

describe('classifyIntent — review', () => {
  it('matches "review"', () => expect(classifyIntent('review').action).toBe('review'))

  it('extracts a commit hash', () => {
    const r = classifyIntent('review abc1234')
    expect(r.action).toBe('review')
    expect(r.args.commit).toBe('abc1234')
  })

  it('sets staged flag', () => {
    const r = classifyIntent('review staged')
    expect(r.action).toBe('review')
    expect(r.args.staged).toBe(true)
  })
})

describe('classifyIntent — docs', () => {
  it('matches "docs"', () => expect(classifyIntent('docs').action).toBe('docs'))

  it('extracts file', () => {
    const r = classifyIntent('docs src/parser.ts')
    expect(r.action).toBe('docs')
    expect(r.args.file).toBe('src/parser.ts')
  })
})

describe('classifyIntent — explain', () => {
  it('matches "explain src/app.ts" with high confidence', () => {
    const r = classifyIntent('explain src/app.ts')
    expect(r.action).toBe('explain')
    expect(r.args.file).toBe('src/app.ts')
    expect(r.confidence).toBe('high')
  })

  it('classifies a bare file path as explain', () => {
    expect(classifyIntent('src/utils/parser.ts').action).toBe('explain')
  })
})

describe('classifyIntent — ask', () => {
  it('classifies a question mark input as ask', () => {
    const r = classifyIntent('how does auth work?')
    expect(r.action).toBe('ask')
    expect(r.args.question).toBe('how does auth work?')
  })
})

describe('classifyIntent — unknown', () => {
  it('returns unknown for gibberish',    () => expect(classifyIntent('xyzzy foo bar').action).toBe('unknown'))
  it('returns low confidence for unknown', () => expect(classifyIntent('asdfghjkl').confidence).toBe('low'))
  it('returns unknown for empty string', () => expect(classifyIntent('').action).toBe('unknown'))
})
