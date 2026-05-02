import { describe, it, expect } from '@jest/globals';
import { 
  isEffectiveCodeChange, 
  applyPatchToString, 
  generateChecksum 
} from '../src/utils/fix-helpers.js';

describe('Fix Helpers', () => {
  describe('isEffectiveCodeChange', () => {
    it('should return true for actual code', () => {
      expect(isEffectiveCodeChange('console.log("hello")')).toBe(true);
      expect(isEffectiveCodeChange('const x = 1')).toBe(true);
    });

    it('should return false for empty strings', () => {
      expect(isEffectiveCodeChange('')).toBe(false);
      expect(isEffectiveCodeChange('   ')).toBe(false);
    });

    it('should return false for various comment styles', () => {
      expect(isEffectiveCodeChange('// this is a comment')).toBe(false);
      expect(isEffectiveCodeChange('/* block comment */')).toBe(false);
      expect(isEffectiveCodeChange('# python comment')).toBe(false);
      expect(isEffectiveCodeChange('""" docstring """')).toBe(false);
    });
  });

  describe('applyPatchToString', () => {
    it('should replace a line and preserve indentation', () => {
      const content = '  oldLine();\nother();';
      const result = applyPatchToString(content, 1, 'newLine();');
      expect(result).toBe('  newLine();\nother();');
    });

    it('should handle multi-line patches with indentation', () => {
      const content = '  oldLine();';
      const patch = 'line1();\nline2();';
      const result = applyPatchToString(content, 1, patch);
      expect(result).toBe('  line1();\n  line2();');
    });

    it('should throw error for out of range lines', () => {
      expect(() => applyPatchToString('test', 0, 'new')).toThrow('out of range');
      expect(() => applyPatchToString('test', 5, 'new')).toThrow('out of range');
    });
  });

  describe('generateChecksum', () => {
    it('should generate a consistent SHA-256 hash', () => {
      const content = 'hello world';
      const hash1 = generateChecksum(content);
      const hash2 = generateChecksum(content);
      expect(hash1).toBe(hash2);
      expect(hash1).toHaveLength(64); // SHA-256 hex length
    });

    it('should change hash if content changes', () => {
      const h1 = generateChecksum('a');
      const h2 = generateChecksum('b');
      expect(h1).not.toBe(h2);
    });
  });
});
