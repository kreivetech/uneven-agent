import { describe, it, expect } from '@jest/globals'
import { classifyIntent, extractFilePath } from '../src/cli/shell/intent-classifier.js'

// ─── extractFilePath ──────────────────────────────────────────────────────────

describe('extractFilePath', () => {
  it('extracts a simple relative path', () => {
    expect(extractFilePath('explain src/app.ts')).toBe('src/app.ts')
  })

  it('extracts a path starting with ./', () => {
    expect(extractFilePath('docs ./src/utils/parser.ts')).toBe('./src/utils/parser.ts')
  })

  it('extracts a path starting with ../', () => {
    expect(extractFilePath('explain ../lib/index.js')).toBe('../lib/index.js')
  })

  it('extracts a bare filename with extension', () => {
    expect(extractFilePath('explica app.ts')).toBe('app.ts')
  })

  it('returns undefined when no file path is present', () => {
    expect(extractFilePath('index my project')).toBeUndefined()
  })

  it('returns undefined when input has no file extension', () => {
    expect(extractFilePath('explain this thing')).toBeUndefined()
  })
})

// ─── classifyIntent — exit ────────────────────────────────────────────────────

describe('classifyIntent — exit', () => {
  it.each(['sair', 'exit', 'quit', 'bye', 'tchau', 'fechar', 'close'])(
    'classifies "%s" as exit',
    (input) => expect(classifyIntent(input).action).toBe('exit')
  )

  it('is case-insensitive', () => {
    expect(classifyIntent('EXIT').action).toBe('exit')
  })
})

// ─── classifyIntent — help ────────────────────────────────────────────────────

describe('classifyIntent — help', () => {
  it('matches "help"',                         () => expect(classifyIntent('help').action).toBe('help'))
  it('matches "ajuda"',                        () => expect(classifyIntent('ajuda').action).toBe('help'))
  it('matches "comandos"',                     () => expect(classifyIntent('comandos').action).toBe('help'))
  it('matches "o que você faz"',               () => expect(classifyIntent('o que você faz').action).toBe('help'))
  it('matches "o que voce pode fazer"',        () => expect(classifyIntent('o que voce pode fazer').action).toBe('help'))
})

// ─── classifyIntent — log ─────────────────────────────────────────────────────

describe('classifyIntent — log', () => {
  it('matches "log"',                          () => expect(classifyIntent('log').action).toBe('log'))
  it('matches "histórico"',                    () => expect(classifyIntent('histórico').action).toBe('log'))
  it('matches "o que você fez"',               () => expect(classifyIntent('o que você fez').action).toBe('log'))
  it('matches "atividade"',                    () => expect(classifyIntent('atividade').action).toBe('log'))
})

// ─── classifyIntent — undo ────────────────────────────────────────────────────

describe('classifyIntent — undo', () => {
  it('matches "undo"',                         () => expect(classifyIntent('undo').action).toBe('undo'))
  it('matches "desfaz"',                       () => expect(classifyIntent('desfaz').action).toBe('undo'))
  it('matches "reverte"',                      () => expect(classifyIntent('reverte').action).toBe('undo'))
  it('matches "desfazer o último fix"',        () => expect(classifyIntent('desfazer o último fix').action).toBe('undo'))
})

// ─── classifyIntent — index ───────────────────────────────────────────────────

describe('classifyIntent — index', () => {
  it('matches "index"',                        () => expect(classifyIntent('index').action).toBe('index'))
  it('matches "indexa meu projeto"',           () => expect(classifyIntent('indexa meu projeto').action).toBe('index'))
  it('matches "index my project"',             () => expect(classifyIntent('index my project').action).toBe('index'))
  it('matches "aprende meu código"',           () => expect(classifyIntent('aprende meu código').action).toBe('index'))
  it('matches "lê meu projeto"',               () => expect(classifyIntent('lê meu projeto').action).toBe('index'))
})

// ─── classifyIntent — scan ───────────────────────────────────────────────────

describe('classifyIntent — scan', () => {
  it('matches "scan"',                         () => expect(classifyIntent('scan').action).toBe('scan'))
  it('matches "verifica vulnerabilidades"',    () => expect(classifyIntent('verifica vulnerabilidades').action).toBe('scan'))
  it('matches "tem algum malware?"',           () => expect(classifyIntent('tem algum malware?').action).toBe('scan'))
  it('matches "verifica cve"',                 () => expect(classifyIntent('verifica cve').action).toBe('scan'))
  it('matches "check for vulnerabilities"',    () => expect(classifyIntent('check for vulnerabilities').action).toBe('scan'))
})

// ─── classifyIntent — watch ───────────────────────────────────────────────────

describe('classifyIntent — watch', () => {
  it('matches "watch"',                        () => expect(classifyIntent('watch').action).toBe('watch'))
  it('matches "monitora os erros"',            () => expect(classifyIntent('monitora os erros').action).toBe('watch'))
  it('matches "observa o projeto"',            () => expect(classifyIntent('observa o projeto').action).toBe('watch'))
  it('matches "corrige erros automaticamente"',() => expect(classifyIntent('corrige erros automaticamente').action).toBe('watch'))
})

// ─── classifyIntent — review ──────────────────────────────────────────────────

describe('classifyIntent — review', () => {
  it('matches "review"',                       () => expect(classifyIntent('review').action).toBe('review'))
  it('matches "revisa meu último commit"',     () => expect(classifyIntent('revisa meu último commit').action).toBe('review'))
  it('matches "code review"',                  () => expect(classifyIntent('code review').action).toBe('review'))
  it('matches "analisa o commit"',             () => expect(classifyIntent('analisa o commit').action).toBe('review'))

  it('extracts a commit hash from the input', () => {
    const result = classifyIntent('review commit abc1234')
    expect(result.action).toBe('review')
    expect(result.args.commit).toBe('abc1234')
  })

  it('extracts a from-ref from the input', () => {
    const result = classifyIntent('review changes since main')
    expect(result.action).toBe('review')
    expect(result.args.from).toBe('main')
  })

  it('sets staged flag when "staged" is mentioned', () => {
    const result = classifyIntent('review staged changes')
    expect(result.action).toBe('review')
    expect(result.args.staged).toBe(true)
  })
})

// ─── classifyIntent — docs ────────────────────────────────────────────────────

describe('classifyIntent — docs', () => {
  it('matches "docs"',                         () => expect(classifyIntent('docs').action).toBe('docs'))

  it('extracts file when specified', () => {
    const result = classifyIntent('documenta src/parser.ts')
    expect(result.action).toBe('docs')
    expect(result.args.file).toBe('src/parser.ts')
  })

  it('matches English form and extracts file', () => {
    const result = classifyIntent('generate docs for src/utils.ts')
    expect(result.action).toBe('docs')
    expect(result.args.file).toBe('src/utils.ts')
  })
})

// ─── classifyIntent — explain ─────────────────────────────────────────────────

describe('classifyIntent — explain', () => {
  it('matches keyword + file and returns high confidence', () => {
    const result = classifyIntent('explain src/app.ts')
    expect(result.action).toBe('explain')
    expect(result.args.file).toBe('src/app.ts')
    expect(result.confidence).toBe('high')
  })

  it('classifies bare file path as explain with high confidence', () => {
    const result = classifyIntent('src/utils/parser.ts')
    expect(result.action).toBe('explain')
    expect(result.confidence).toBe('high')
  })

  it('classifies "o que faz" without a file as explain with low confidence', () => {
    const result = classifyIntent('o que faz isso')
    expect(result.action).toBe('explain')
    expect(result.confidence).toBe('low')
  })
})

// ─── classifyIntent — ask ─────────────────────────────────────────────────────

describe('classifyIntent — ask', () => {
  it('classifies a question ending with ? as ask', () => {
    const result = classifyIntent('how does the auth flow work?')
    expect(result.action).toBe('ask')
    expect(result.args.question).toBe('how does the auth flow work?')
  })

  it('classifies a "how" prefix as ask when no other intent matches', () => {
    expect(classifyIntent('how does dependency injection work here').action).toBe('ask')
  })

  it('classifies a "como" prefix as ask when no other intent matches', () => {
    expect(classifyIntent('como funciona a injeção de dependência aqui').action).toBe('ask')
  })

  it('classifies a "why" prefix as ask', () => {
    expect(classifyIntent('why is this function using a closure').action).toBe('ask')
  })

  it('preserves the full question in args.question', () => {
    const q = 'what is the purpose of buildReviewPrompt?'
    expect(classifyIntent(q).args.question).toBe(q)
  })
})

// ─── classifyIntent — askf ────────────────────────────────────────────────────

describe('classifyIntent — askf', () => {
  it('matches "cria um endpoint de login"',      () => expect(classifyIntent('cria um endpoint de login').action).toBe('askf'))
  it('matches "escreve um componente Button"',   () => expect(classifyIntent('escreve um componente Button').action).toBe('askf'))
  it('matches "implementa a função de hash"',    () => expect(classifyIntent('implementa a função de hash').action).toBe('askf'))
  it('matches "create a login route"',           () => expect(classifyIntent('create a login route').action).toBe('askf'))
  it('matches "write a Button component"',       () => expect(classifyIntent('write a Button component').action).toBe('askf'))
  it('matches "implement the hash function"',    () => expect(classifyIntent('implement the hash function').action).toBe('askf'))
  it('matches "generate a JWT middleware"',      () => expect(classifyIntent('generate a JWT middleware').action).toBe('askf'))
  it('matches "adiciona validação no formulário"', () => expect(classifyIntent('adiciona validação no formulário').action).toBe('askf'))
  it('matches "faça um index que inicie um servidor node"', () => expect(classifyIntent('faça um index que inicie um servidor node').action).toBe('askf'))
  it('matches "build a REST API"',               () => expect(classifyIntent('build a REST API').action).toBe('askf'))
  it('matches "make a config loader"',           () => expect(classifyIntent('make a config loader').action).toBe('askf'))
  it('does not collide with index command',      () => expect(classifyIntent('index my project').action).toBe('index'))

  it('preserves the full task in args.task', () => {
    const task = 'create an auth middleware with JWT'
    const result = classifyIntent(task)
    expect(result.action).toBe('askf')
    expect(result.args.task).toBe(task)
  })
})

// ─── classifyIntent — unknown ─────────────────────────────────────────────────

describe('classifyIntent — unknown', () => {
  it('returns unknown for gibberish', () => {
    expect(classifyIntent('xyzzy foo bar').action).toBe('unknown')
  })

  it('returns low confidence for unknown input', () => {
    expect(classifyIntent('asdfghjkl').confidence).toBe('low')
  })

  it('returns unknown for empty string', () => {
    expect(classifyIntent('').action).toBe('unknown')
  })
})
