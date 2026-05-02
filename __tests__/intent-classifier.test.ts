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

// ─── exit / utility commands ──────────────────────────────────────────────────

describe('classifyIntent — exit', () => {
  it.each(['exit', 'quit', 'bye'])('classifies "%s"', (w) =>
    expect(classifyIntent(w).action).toBe('exit'))
})

describe('classifyIntent — utility commands', () => {
  it('help',   () => expect(classifyIntent('help').action).toBe('help'))
  it('log',    () => expect(classifyIntent('log').action).toBe('log'))
  it('undo',   () => expect(classifyIntent('undo').action).toBe('undo'))
})

// ─── exact first-word commands ────────────────────────────────────────────────

describe('classifyIntent — exact first-word commands', () => {
  it('index',  () => expect(classifyIntent('index').action).toBe('index'))
  it('scan',   () => expect(classifyIntent('scan').action).toBe('scan'))
  it('watch',  () => expect(classifyIntent('watch').action).toBe('watch'))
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

// ─── ask — question detection ─────────────────────────────────────────────────

describe('classifyIntent — ask', () => {
  it('question mark', () =>
    expect(classifyIntent('how does auth work?').action).toBe('ask'))

  it('starts with "what "',  () => expect(classifyIntent('what does this do').action).toBe('ask'))
  it('starts with "how "',   () => expect(classifyIntent('how is this built').action).toBe('ask'))
  it('starts with "why "',   () => expect(classifyIntent('why does it crash').action).toBe('ask'))
  it('starts with "como "',  () => expect(classifyIntent('como funciona isso').action).toBe('ask'))
  it('starts with "o que "', () => expect(classifyIntent('o que faz esse arquivo').action).toBe('ask'))
  it('starts with "qual "',  () => expect(classifyIntent('qual é o fluxo').action).toBe('ask'))
})

// ─── askf — binary fallback for any command-like phrase ───────────────────────

describe('classifyIntent — askf fallback', () => {
  it('routes English imperative to askf', () =>
    expect(classifyIntent('create a config file').action).toBe('askf'))

  it('routes Portuguese imperative to askf', () =>
    expect(classifyIntent('crie um arquivo de configuração').action).toBe('askf'))

  it('routes "edite" to askf', () =>
    expect(classifyIntent('edite o arquivo buggy.js').action).toBe('askf'))

  it('routes "add logging" to askf', () =>
    expect(classifyIntent('add logging to the main function').action).toBe('askf'))

  it('routes "faça" to askf', () =>
    expect(classifyIntent('faça um endpoint de login').action).toBe('askf'))

  it('routes "modifique" to askf', () =>
    expect(classifyIntent('modifique a função para retornar string').action).toBe('askf'))

  it('routes unknown gibberish to askf', () =>
    expect(classifyIntent('xyzzy foo bar').action).toBe('askf'))

  it('passes the full input as task', () => {
    const r = classifyIntent('create an Express server with 3 routes')
    expect(r.action).toBe('askf')
    expect(r.args.task).toBe('create an Express server with 3 routes')
  })
})

// ─── edge cases ───────────────────────────────────────────────────────────────

describe('classifyIntent — edge cases', () => {
  it('empty string does not throw and returns a valid action', () => {
    const r = classifyIntent('')
    expect(typeof r.action).toBe('string')
    expect(r.action.length).toBeGreaterThan(0)
  })

  it('only whitespace is treated the same as empty', () => {
    const r = classifyIntent('   ')
    expect(typeof r.action).toBe('string')
  })

  it('lone "?" routes to ask', () => {
    expect(classifyIntent('?').action).toBe('ask')
  })

  it('question with trailing spaces is still classified as ask', () => {
    expect(classifyIntent('  what is a closure?  ').action).toBe('ask')
  })

  it('Spanish accented question word routes to ask', () => {
    expect(classifyIntent('cómo funciona el watcher').action).toBe('ask')
  })

  it('Portuguese question with accent routes to ask', () => {
    expect(classifyIntent('qual é a diferença entre ask e askf').action).toBe('ask')
  })

  it('input that is only a file extension is NOT treated as a file path', () => {
    const r = classifyIntent('.ts')
    expect(r.action).not.toBe('explain')
  })

  it('multi-word mixed-case exit command routes to exit', () => {
    expect(classifyIntent('EXIT').action).toBe('exit')
    expect(classifyIntent('Quit').action).toBe('exit')
  })

  it('preserves original casing in task arg for askf', () => {
    const r = classifyIntent('Refactor the AuthService class')
    expect(r.args.task).toBe('Refactor the AuthService class')
  })

  it('review with no hash still returns review action', () => {
    const r = classifyIntent('review')
    expect(r.action).toBe('review')
    expect(r.args.commit).toBeUndefined()
  })
})
