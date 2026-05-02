import { describe, it, expect } from '@jest/globals';
import { sanitizeSheetName, formatValueForExcel } from '../src/utils/excel-helpers.js';

describe('Excel Helpers', () => {
  describe('sanitizeSheetName', () => {
    it('should replace invalid characters with dashes', () => {
      expect(sanitizeSheetName('My/Sheet:Name?')).toBe('My-Sheet-Name-');
    });

    it('should truncate to 31 characters', () => {
      const longName = 'A'.repeat(50);
      expect(sanitizeSheetName(longName)).toHaveLength(31);
    });

    it('should return default name for empty string', () => {
      expect(sanitizeSheetName('')).toBe('Sheet1');
    });
  });

  describe('formatValueForExcel', () => {
    it('should preserve dates', () => {
      const d = new Date();
      expect(formatValueForExcel(d)).toBe(d);
    });

    it('should return empty string for null/undefined', () => {
      expect(formatValueForExcel(null)).toBe('');
      expect(formatValueForExcel(undefined)).toBe('');
    });

    it('should stringify objects', () => {
      const obj = { a: 1 };
      expect(formatValueForExcel(obj)).toBe(JSON.stringify(obj));
    });

    it('should handle complex objects gracefully', () => {
      const circular: any = {};
      circular.self = circular;
      expect(formatValueForExcel(circular)).toBe('[Complex Object]');
    });

    it('should return primitives as-is', () => {
      expect(formatValueForExcel(123)).toBe(123);
      expect(formatValueForExcel('hello')).toBe('hello');
    });
  });
});
