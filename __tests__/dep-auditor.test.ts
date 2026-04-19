import { describe, it, expect } from '@jest/globals'
import {
  parseNpmAudit,
  countVulnsBySeverity,
  getVulnTitle,
} from '../src/application/analysis/dep-auditor.js'

// ─── Fixtures ─────────────────────────────────────────────────────────────────

const CLEAN_AUDIT = JSON.stringify({
  auditReportVersion: 2,
  vulnerabilities: {},
  metadata: { vulnerabilities: { info: 0, low: 0, moderate: 0, high: 0, critical: 0, total: 0 } },
})

const SAMPLE_AUDIT = JSON.stringify({
  auditReportVersion: 2,
  vulnerabilities: {
    lodash: {
      name: 'lodash',
      severity: 'high',
      isDirect: true,
      range: '<4.17.21',
      fixAvailable: { name: 'lodash', version: '4.17.21', isSemVerMajor: false },
      via: [
        {
          source: 1,
          name: 'lodash',
          dependency: 'lodash',
          title: 'Prototype Pollution',
          url: 'https://npmjs.com/advisories/1',
          severity: 'high',
          cwe: ['CWE-1321'],
          cvss: {},
          range: '<4.17.21',
        },
      ],
    },
    minimist: {
      name: 'minimist',
      severity: 'critical',
      isDirect: false,
      range: '<1.2.6',
      fixAvailable: false,
      via: ['lodash'],
    },
    'semver-bad': {
      name: 'semver-bad',
      severity: 'moderate',
      isDirect: true,
      range: '<7.5.2',
      fixAvailable: true,
      via: [],
    },
  },
  metadata: { vulnerabilities: { info: 0, low: 0, moderate: 1, high: 1, critical: 1, total: 3 } },
})

// ─── parseNpmAudit ────────────────────────────────────────────────────────────

describe('parseNpmAudit', () => {
  it('returns empty array for empty string', () => {
    expect(parseNpmAudit('')).toEqual([])
  })

  it('returns empty array for invalid JSON', () => {
    expect(parseNpmAudit('not json')).toEqual([])
  })

  it('returns empty array for clean audit (no vulnerabilities)', () => {
    expect(parseNpmAudit(CLEAN_AUDIT)).toHaveLength(0)
  })

  it('returns correct count from sample audit', () => {
    expect(parseNpmAudit(SAMPLE_AUDIT)).toHaveLength(3)
  })

  it('maps severity correctly', () => {
    const vulns = parseNpmAudit(SAMPLE_AUDIT)
    const lodash = vulns.find(v => v.name === 'lodash')!
    const minimist = vulns.find(v => v.name === 'minimist')!
    const semver = vulns.find(v => v.name === 'semver-bad')!
    expect(lodash.severity).toBe('high')
    expect(minimist.severity).toBe('critical')
    expect(semver.severity).toBe('moderate')
  })

  it('maps isDirect correctly', () => {
    const vulns = parseNpmAudit(SAMPLE_AUDIT)
    expect(vulns.find(v => v.name === 'lodash')!.isDirect).toBe(true)
    expect(vulns.find(v => v.name === 'minimist')!.isDirect).toBe(false)
  })

  it('maps range correctly', () => {
    const vulns = parseNpmAudit(SAMPLE_AUDIT)
    expect(vulns.find(v => v.name === 'lodash')!.range).toBe('<4.17.21')
  })

  it('maps fixAvailable as object when a version is given', () => {
    const vulns = parseNpmAudit(SAMPLE_AUDIT)
    const fix = vulns.find(v => v.name === 'lodash')!.fixAvailable
    expect(typeof fix).toBe('object')
    expect((fix as any).version).toBe('4.17.21')
  })

  it('maps fixAvailable as false when unavailable', () => {
    const vulns = parseNpmAudit(SAMPLE_AUDIT)
    expect(vulns.find(v => v.name === 'minimist')!.fixAvailable).toBe(false)
  })

  it('maps via array (string entries for transitive)', () => {
    const vulns = parseNpmAudit(SAMPLE_AUDIT)
    expect(vulns.find(v => v.name === 'minimist')!.via).toEqual(['lodash'])
  })

  it('normalises unknown severity to info', () => {
    const json = JSON.stringify({
      vulnerabilities: {
        pkg: { name: 'pkg', severity: 'UNKNOWN_LEVEL', isDirect: true, range: '*', fixAvailable: false, via: [] },
      },
    })
    expect(parseNpmAudit(json)[0].severity).toBe('info')
  })

  it('handles missing optional fields gracefully', () => {
    const json = JSON.stringify({
      vulnerabilities: {
        bare: { name: 'bare' },
      },
    })
    const vulns = parseNpmAudit(json)
    expect(vulns[0]).toMatchObject({
      name: 'bare',
      severity: 'info',
      isDirect: false,
      range: '*',
      fixAvailable: false,
      via: [],
    })
  })
})

// ─── countVulnsBySeverity ─────────────────────────────────────────────────────

describe('countVulnsBySeverity', () => {
  it('returns all zeros for empty array', () => {
    expect(countVulnsBySeverity([])).toEqual({
      critical: 0, high: 0, moderate: 0, low: 0, info: 0,
    })
  })

  it('counts correctly from parsed sample', () => {
    const vulns = parseNpmAudit(SAMPLE_AUDIT)
    const counts = countVulnsBySeverity(vulns)
    expect(counts.critical).toBe(1)
    expect(counts.high).toBe(1)
    expect(counts.moderate).toBe(1)
    expect(counts.low).toBe(0)
    expect(counts.info).toBe(0)
  })
})

// ─── getVulnTitle ─────────────────────────────────────────────────────────────

describe('getVulnTitle', () => {
  it('returns title from via object', () => {
    const vulns = parseNpmAudit(SAMPLE_AUDIT)
    const lodash = vulns.find(v => v.name === 'lodash')!
    expect(getVulnTitle(lodash)).toBe('Prototype Pollution')
  })

  it('falls back to generic title when via has no objects', () => {
    const vulns = parseNpmAudit(SAMPLE_AUDIT)
    const minimist = vulns.find(v => v.name === 'minimist')!
    expect(getVulnTitle(minimist)).toBe('Vulnerability in minimist')
  })

  it('falls back to generic title when via is empty', () => {
    const vulns = parseNpmAudit(SAMPLE_AUDIT)
    const semver = vulns.find(v => v.name === 'semver-bad')!
    expect(getVulnTitle(semver)).toBe('Vulnerability in semver-bad')
  })
})
