import { describe, it, expect } from '@jest/globals';
import { 
  isNumeric, 
  isDateLike, 
  esc, 
  timestamp, 
  detectChartType, 
  escapeScript 
} from '../src/utils/dashboard-helpers.js';

describe('Dashboard Helpers', () => {
  describe('isNumeric', () => {
    it('should identify numbers', () => {
      expect(isNumeric(123)).toBe(true);
      expect(isNumeric('123')).toBe(true);
      expect(isNumeric('12.3')).toBe(true);
    });

    it('should reject non-numeric values', () => {
      expect(isNumeric('abc')).toBe(false);
      expect(isNumeric('')).toBe(false);
      expect(isNumeric(null)).toBe(false);
    });
  });

  describe('isDateLike', () => {
    it('should identify by column name hints', () => {
      expect(isDateLike('created_at', 'anything')).toBe(true);
      expect(isDateLike('user_name', 'anything')).toBe(false);
    });

    it('should identify by value hints', () => {
      expect(isDateLike('col', new Date())).toBe(true);
      expect(isDateLike('col', '2026-05-02')).toBe(true);
    });
  });

  describe('esc (HTML Escape)', () => {
    it('should escape HTML characters', () => {
      expect(esc('<script>alert("x")</script>')).toBe('&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;');
    });

    it('should handle non-string values', () => {
      expect(esc(123 as any)).toBe('123');
      expect(esc(null as any)).toBe('');
    });
  });

  describe('timestamp', () => {
    it('should return a formatted ISO-like string', () => {
      const ts = timestamp();
      expect(ts).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}$/);
    });
  });

  describe('detectChartType', () => {
    it('should detect "line" for dates + numeric', () => {
      const cols = ['date', 'value'];
      const rows = [{ date: '2026-01-01', value: 10 }];
      expect(detectChartType(cols, rows)).toBe('line');
    });

    it('should detect "doughnut" for small sets of text + numeric', () => {
      const cols = ['category', 'value'];
      const rows = [{ category: 'A', value: 10 }];
      expect(detectChartType(cols, rows)).toBe('doughnut');
    });

    it('should fallback to "table" if no data', () => {
      expect(detectChartType([], [])).toBe('table');
    });
  });

  describe('escapeScript', () => {
    it('should escape closing script tags', () => {
      const json = '{"content": "</script>"}';
      expect(escapeScript(json)).toBe('{"content": "<\\/script>"}');
    });
  });
});
