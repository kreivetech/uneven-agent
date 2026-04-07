/** @type {import('ts-jest').JestConfigWithTsJest} */
module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  roots: ['<rootDir>/__tests__'],
  testMatch: ['**/*.test.ts'],
  transform: {
    '^.+\\.tsx?$': ['ts-jest', { tsconfig: 'tsconfig.json' }],
  },
  moduleNameMapper: {
    // Stub the native binding for tests
    '../../core/bridge': '<rootDir>/__tests__/__mocks__/bridge.ts',
  },
  collectCoverageFrom: ['src/core/**/*.ts', '!src/core/engine.ts'],
  coverageReporters: ['text', 'lcov'],
}
