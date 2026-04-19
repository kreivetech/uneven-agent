import { describe, it, expect } from '@jest/globals'
import { shouldIgnoreError } from '../src/cli/commands/watch.js'

describe('shouldIgnoreError', () => {
  it('returns false when patterns list is empty', () => {
    expect(shouldIgnoreError({ message: 'Cannot find module', file: 'src/app.ts' }, [])).toBe(false)
  })

  it('matches substring in error message (case-insensitive)', () => {
    expect(shouldIgnoreError({ message: 'Cannot find module lodash' }, ['cannot find module'])).toBe(true)
    expect(shouldIgnoreError({ message: 'DeprecationWarning: use X instead' }, ['deprecationwarning'])).toBe(true)
  })

  it('matches substring in file path', () => {
    expect(shouldIgnoreError({ message: 'some error', file: 'node_modules/pkg/index.js' }, ['node_modules'])).toBe(true)
  })

  it('is case-insensitive for both pattern and input', () => {
    expect(shouldIgnoreError({ message: 'ENOENT: file not found' }, ['enoent'])).toBe(true)
    expect(shouldIgnoreError({ message: 'enoent: file not found' }, ['ENOENT'])).toBe(true)
    expect(shouldIgnoreError({ message: 'SyntaxError' }, ['SYNTAXERROR'])).toBe(true)
  })

  it('returns false when no pattern matches', () => {
    expect(shouldIgnoreError({ message: 'SyntaxError: unexpected token' }, ['cannot find module'])).toBe(false)
  })

  it('matches if any pattern in the list matches', () => {
    expect(
      shouldIgnoreError({ message: 'DeprecationWarning: old API' }, ['cannot find module', 'deprecationwarning'])
    ).toBe(true)
  })

  it('returns false when all patterns miss', () => {
    expect(
      shouldIgnoreError({ message: 'TypeError: x is not a function' }, ['enoent', 'cannot find module'])
    ).toBe(false)
  })

  it('handles missing message gracefully', () => {
    expect(shouldIgnoreError({ file: 'src/app.ts' }, ['enoent'])).toBe(false)
    expect(shouldIgnoreError({}, ['error'])).toBe(false)
  })

  it('handles missing file gracefully', () => {
    expect(shouldIgnoreError({ message: 'some error' }, ['src/app'])).toBe(false)
  })

  it('matches partial substrings', () => {
    expect(shouldIgnoreError({ message: 'UnhandledPromiseRejectionWarning' }, ['unhandled'])).toBe(true)
  })
})
