import { describe, it, expect } from '@jest/globals'
import { labelFromCommand, resolveWatchCommands } from '../src/cli/commands/watch.js'

// ─── labelFromCommand ─────────────────────────────────────────────────────────

describe('labelFromCommand', () => {
  it('extracts script name from npm run', () => {
    expect(labelFromCommand('npm run dev')).toBe('dev')
    expect(labelFromCommand('npm run build:prod')).toBe('build:prod')
    expect(labelFromCommand('npm run worker:queue')).toBe('worker:queue')
  })

  it('extracts script name from pnpm run', () => {
    expect(labelFromCommand('pnpm run dev')).toBe('dev')
    expect(labelFromCommand('pnpm run worker')).toBe('worker')
  })

  it('extracts script name from yarn (non-lifecycle)', () => {
    expect(labelFromCommand('yarn dev')).toBe('dev')
    expect(labelFromCommand('yarn start')).toBe('start')
  })

  it('does not treat yarn lifecycle commands as scripts', () => {
    expect(labelFromCommand('yarn add lodash')).toBe('lodash')
    expect(labelFromCommand('yarn install')).toBe('install')
    expect(labelFromCommand('yarn remove pkg')).toBe('pkg')
    expect(labelFromCommand('yarn upgrade')).toBe('upgrade')
    expect(labelFromCommand('yarn dlx create-app')).toBe('create-app')
  })

  it('uses basename for direct executables', () => {
    expect(labelFromCommand('python server.py')).toBe('server.py')
    expect(labelFromCommand('./scripts/start.sh')).toBe('start.sh')
    expect(labelFromCommand('node dist/main.js')).toBe('main.js')
  })

  it('handles single-word commands', () => {
    expect(labelFromCommand('nodemon')).toBe('nodemon')
    expect(labelFromCommand('redis-server')).toBe('redis-server')
  })

  it('trims surrounding whitespace', () => {
    expect(labelFromCommand('  npm run dev  ')).toBe('dev')
  })
})

// ─── resolveWatchCommands ─────────────────────────────────────────────────────

describe('resolveWatchCommands', () => {
  it('returns cli args when provided', () => {
    expect(resolveWatchCommands(['npm run dev', 'npm run worker'])).toEqual([
      'npm run dev',
      'npm run worker',
    ])
  })

  it('cli args take priority over config.terminal', () => {
    expect(resolveWatchCommands(['python app.py'], { terminal: 'npm run dev' })).toEqual([
      'python app.py',
    ])
  })

  it('cli args take priority over config.terminals', () => {
    expect(
      resolveWatchCommands(['python app.py'], { terminals: ['npm run dev', 'npm run worker'] })
    ).toEqual(['python app.py'])
  })

  it('falls back to config.terminals when no cli args', () => {
    expect(
      resolveWatchCommands([], { terminals: ['npm run dev', 'npm run api'] })
    ).toEqual(['npm run dev', 'npm run api'])
  })

  it('config.terminals takes priority over config.terminal', () => {
    expect(
      resolveWatchCommands([], { terminals: ['npm run api'], terminal: 'npm run dev' })
    ).toEqual(['npm run api'])
  })

  it('falls back to config.terminal when no cli args and no terminals', () => {
    expect(resolveWatchCommands([], { terminal: 'python manage.py runserver' })).toEqual([
      'python manage.py runserver',
    ])
  })

  it('defaults to npm run dev when nothing provided', () => {
    expect(resolveWatchCommands([])).toEqual(['npm run dev'])
    expect(resolveWatchCommands([], {})).toEqual(['npm run dev'])
  })

  it('ignores empty config.terminals array', () => {
    expect(resolveWatchCommands([], { terminals: [] })).toEqual(['npm run dev'])
  })
})
