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
    // Strip .js extensions so ts-jest resolves .ts sources
    '^(\\.{1,2}/.*)\\.js$': '$1',
    // Stub the native binding for tests
    '^.*core/bridge\\.js$': '<rootDir>/__tests__/__mocks__/bridge.ts',
    '^.*core/bridge$': '<rootDir>/__tests__/__mocks__/bridge.ts',
  },
  collectCoverageFrom: ['src/core/**/*.ts', '!src/core/engine.ts'],
  coverageReporters: ['text', 'lcov'],
}
