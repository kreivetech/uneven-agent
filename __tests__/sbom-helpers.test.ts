import { describe, it, expect } from '@jest/globals';
import { 
  urnUuid, 
  normalizeLicense, 
  mapIntegrityToCycloneHash, 
  parsePythonRequirements,
  parseCargoDeps,
  parseCargoLock,
  parsePoetryLock
} from '../src/utils/sbom-helpers.js';

describe('SBOM Helpers', () => {
  describe('urnUuid', () => {
    it('should generate a valid URN UUID string', () => {
      const uuid = urnUuid();
      expect(uuid).toMatch(/^urn:uuid:[0-9a-f-]{36}$/);
    });
  });

  describe('normalizeLicense', () => {
    it('should handle single license', () => {
      expect(normalizeLicense('MIT')).toEqual([{ license: { id: 'MIT' } }]);
    });

    it('should handle multi-license with OR', () => {
      const result = normalizeLicense('MIT OR Apache-2.0');
      expect(result).toHaveLength(2);
      expect(result[0].license.id).toBe('MIT');
      expect(result[1].license.id).toBe('Apache-2.0');
    });

    it('should return empty array for undefined', () => {
      expect(normalizeLicense(undefined)).toEqual([]);
    });
  });

  describe('mapIntegrityToCycloneHash', () => {
    it('should map sha512 integrity', () => {
      const result = mapIntegrityToCycloneHash('sha512-abc123');
      expect(result).toEqual({ alg: 'SHA-512', content: 'abc123' });
    });

    it('should return null for unsupported algorithm', () => {
      expect(mapIntegrityToCycloneHash('md5-abc')).toBeNull();
    });

    it('should return null for malformed string', () => {
      expect(mapIntegrityToCycloneHash('abc')).toBeNull();
    });
  });

  describe('parsePythonRequirements', () => {
    it('should parse simple requirements', () => {
      const content = 'flask==2.0.1\nrequests>=2.25.1';
      const result = parsePythonRequirements(content);
      expect(result).toHaveLength(2);
      expect(result[0]).toEqual({ name: 'flask', version: '2.0.1' });
      expect(result[1]).toEqual({ name: 'requests', version: '2.25.1' });
    });
  });

  describe('parseCargoDeps', () => {
    it('should parse dependencies from Cargo.toml', () => {
      const content = '[dependencies]\nserde = "1.0"\ntokio = "1.12.0"';
      const result = parseCargoDeps(content);
      expect(result).toHaveLength(2);
      expect(result[0]).toEqual({ name: 'serde', version: '1.0' });
    });
  });

  describe('parseCargoLock', () => {
    it('should parse package blocks from Cargo.lock', () => {
      const content = `
[[package]]
name = "serde"
version = "1.0.1"
checksum = "deadbeef"

[[package]]
name = "tokio"
version = "1.0.0"
dependencies = [
 "serde",
]
      `;
      const result = parseCargoLock(content);
      expect(result).toHaveLength(2);
      expect(result[0].name).toBe('serde');
      expect(result[1].deps).toContain('serde');
    });
  });

  describe('parsePoetryLock', () => {
    it('should parse package blocks from poetry.lock', () => {
      const content = `
[[package]]
name = "flask"
version = "2.0.0"

[[package]]
name = "jinja2"
version = "3.0.0"
      `;
      const result = parsePoetryLock(content);
      expect(result).toHaveLength(2);
      expect(result[0].name).toBe('flask');
      expect(result[1].version).toBe('3.0.0');
    });
  });
});
