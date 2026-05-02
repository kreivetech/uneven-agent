import { describe, it, expect } from '@jest/globals';
import { 
  normalizeSeverity, 
  parseNpmAudit, 
  countVulnsBySeverity, 
  getVulnTitle 
} from '../src/utils/dependency-helpers.js';

describe('Dependency Helpers', () => {
  describe('normalizeSeverity', () => {
    it('should normalize standard levels', () => {
      expect(normalizeSeverity('CRITICAL')).toBe('critical');
      expect(normalizeSeverity('High')).toBe('high');
      expect(normalizeSeverity('moderate')).toBe('moderate');
      expect(normalizeSeverity('low')).toBe('low');
    });

    it('should return info for unknown levels', () => {
      expect(normalizeSeverity('unknown')).toBe('info');
      expect(normalizeSeverity('')).toBe('info');
    });
  });

  describe('parseNpmAudit', () => {
    it('should parse valid npm audit JSON', () => {
      const json = JSON.stringify({
        vulnerabilities: {
          lodash: {
            name: 'lodash',
            severity: 'high',
            isDirect: true,
            range: '<4.17.21',
            fixAvailable: true,
            via: [{ title: 'Prototype Pollution' }]
          }
        }
      });
      const result = parseNpmAudit(json);
      expect(result).toHaveLength(1);
      expect(result[0].name).toBe('lodash');
      expect(result[0].severity).toBe('high');
    });

    it('should return empty array for invalid JSON', () => {
      expect(parseNpmAudit('invalid-json')).toEqual([]);
      expect(parseNpmAudit('{}')).toEqual([]);
    });
  });

  describe('countVulnsBySeverity', () => {
    it('should sum counts correctly', () => {
      const vulns: any[] = [
        { severity: 'critical' },
        { severity: 'critical' },
        { severity: 'high' },
        { severity: 'info' }
      ];
      const counts = countVulnsBySeverity(vulns);
      expect(counts.critical).toBe(2);
      expect(counts.high).toBe(1);
      expect(counts.moderate).toBe(0);
      expect(counts.info).toBe(1);
    });
  });

  describe('getVulnTitle', () => {
    it('should extract title from via array', () => {
      const vuln: any = {
        name: 'test-pkg',
        via: [{ title: 'Real Title' }]
      };
      expect(getVulnTitle(vuln)).toBe('Real Title');
    });

    it('should fallback to generic title if no via title found', () => {
      const vuln: any = {
        name: 'test-pkg',
        via: ['string-only']
      };
      expect(getVulnTitle(vuln)).toBe('Vulnerability in test-pkg');
    });
  });
});
