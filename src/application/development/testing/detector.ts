import * as fs from 'fs'
import * as path from 'path'
import type { TestFramework, Logger } from '../../../interfaces/index.js'

export interface DetectionRule {
  framework: TestFramework
  check: (root: string) => boolean
  command: string
  relatedFileFlag?: (file: string) => string
}

const DETECTION_RULES: DetectionRule[] = [
  {
    framework: 'vitest',
    check: root =>
      hasPackage(root, 'vitest') ||
      hasScript(root, 'vitest') ||
      fileExists(root, 'vite.config.ts') ||
      fileExists(root, 'vitest.config.ts'),
    command: 'npx vitest run --reporter=verbose',
    relatedFileFlag: file => `--testPathPattern=${escapeRegex(path.basename(file, path.extname(file)))}`,
  },
  {
    framework: 'jest',
    check: root =>
      hasPackage(root, 'jest') ||
      hasPackage(root, '@jest/core') ||
      hasScript(root, 'jest') ||
      fileExists(root, 'jest.config.ts') ||
      fileExists(root, 'jest.config.js') ||
      fileExists(root, 'jest.config.json'),
    command: 'npx jest --no-coverage',
    relatedFileFlag: file => `--testPathPattern=${escapeRegex(path.basename(file, path.extname(file)))}`,
  },
  {
    framework: 'mocha',
    check: root =>
      hasPackage(root, 'mocha') ||
      hasScript(root, 'mocha') ||
      fileExists(root, '.mocharc.js') ||
      fileExists(root, '.mocharc.json') ||
      fileExists(root, '.mocharc.yml'),
    command: 'npx mocha --reporter spec',
    relatedFileFlag: file => `--grep "${path.basename(file, path.extname(file))}"`,
  },
  {
    framework: 'jasmine',
    check: root =>
      hasPackage(root, 'jasmine') ||
      fileExists(root, 'jasmine.json') ||
      fileExists(root, 'spec/support/jasmine.json'),
    command: 'npx jasmine',
  },
  {
    framework: 'pytest',
    check: root =>
      fileExists(root, 'pytest.ini') ||
      fileExists(root, 'pyproject.toml') ||
      fileExists(root, 'setup.cfg') ||
      fileExists(root, 'conftest.py'),
    command: 'python -m pytest -v',
    relatedFileFlag: file => path.dirname(file),
  },
  {
    framework: 'cargo-test',
    check: root => fileExists(root, 'Cargo.toml'),
    command: 'cargo test',
  },
  {
    framework: 'go-test',
    check: root => fileExists(root, 'go.mod'),
    command: 'go test ./...',
  },
  {
    framework: 'phpunit',
    check: root =>
      fileExists(root, 'phpunit.xml') ||
      fileExists(root, 'phpunit.xml.dist') ||
      hasPackage(root, 'phpunit/phpunit'),
    command: 'vendor/bin/phpunit',
  },
  {
    framework: 'rspec',
    check: root =>
      fileExists(root, 'Gemfile') &&
      (fileExists(root, '.rspec') || fileExists(root, 'spec/spec_helper.rb')),
    command: 'bundle exec rspec',
    relatedFileFlag: file => `spec/${path.basename(file, path.extname(file))}_spec.rb`,
  },
]

/**
 * FrameworkDetector — Responsible for identifying the testing environment.
 */
export class FrameworkDetector {
  static detect(projectRoot: string, logger: Logger): { framework: TestFramework; command: string; rule?: DetectionRule } {
    for (const rule of DETECTION_RULES) {
      if (rule.check(projectRoot)) {
        logger.debug?.(`TestRunner: Detected framework '${rule.framework}'`)
        return { framework: rule.framework, command: rule.command, rule }
      }
    }
    return { framework: 'unknown', command: '' }
  }
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function hasPackage(root: string, pkg: string): boolean {
  try {
    const pkgJson = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
    return !!(pkgJson.dependencies?.[pkg] || pkgJson.devDependencies?.[pkg])
  } catch {
    return false
  }
}

function hasScript(root: string, keyword: string): boolean {
  try {
    const pkgJson = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
    return Object.values(pkgJson.scripts ?? {}).some((s: any) => String(s).includes(keyword))
  } catch {
    return false
  }
}

function fileExists(root: string, file: string): boolean {
  return fs.existsSync(path.join(root, file))
}

function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}
