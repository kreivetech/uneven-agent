/** @type {import('ts-jest').JestConfigWithTsJest} */
module.exports = {
  preset: 'ts-jest/presets/default-esm',
  testEnvironment: 'node',
  extensionsToTreatAsEsm: ['.ts'],
  roots: ['<rootDir>/__tests__'],
  testMatch: ['**/*.test.ts'],
  transform: {
    '^.+\\.tsx?$': ['ts-jest', {
      useESM: true,
      tsconfig: 'tsconfig.test.json',
    }],
  },
  moduleNameMapper: {
    // Stub the native binding for tests — must come BEFORE the .js stripper
    // so these patterns match `bridge.js` before it gets its extension stripped.
    '^.*adapters/bridge\\.js$': '<rootDir>/__tests__/__mocks__/bridge.ts',
    '^.*adapters/bridge$': '<rootDir>/__tests__/__mocks__/bridge.ts',
    // Strip .js extensions so ts-jest resolves .ts sources
    '^(\\.{1,2}/.*)\\.js$': '$1',
  },
  collectCoverageFrom: ['src/**/*.ts', '!src/**/*.d.ts'],
  coverageReporters: ['text', 'lcov'],
}
