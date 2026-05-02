import { describe, it, expect, jest, beforeEach } from '@jest/globals';

// Mock fs/promises before import
jest.unstable_mockModule('fs/promises', () => ({
  stat: jest.fn()
}));

import type { IndexPlanner as IndexPlannerType } from '../../src/domain/services/index-planner.js';

const { IndexPlanner, formatBytes, formatDuration, formatUsd } = await import('../../src/domain/services/index-planner.js');
const fs = await import('fs/promises');

describe('IndexPlanner', () => {
  let planner: IndexPlannerType;

  beforeEach(() => {
    planner = new IndexPlanner();
    jest.clearAllMocks();
  });

  describe('resolveRate', () => {
    it('should resolve specific OpenAI models', async () => {
      // Accessing private method via cast for testing logic
      const rate = (planner as any).resolveRate({ provider: 'openai', model: 'gpt-4o-mini' });
      expect(rate).toBe(0.000150);
    });

    it('should fallback to wildcard for unknown models', async () => {
      const rate = (planner as any).resolveRate({ provider: 'openai', model: 'unknown-model' });
      expect(rate).toBe(0.002500); // OpenAI '*' rate
    });

    it('should return 0 for local/ollama', async () => {
      const rate = (planner as any).resolveRate({ provider: 'ollama', model: 'llama3' });
      expect(rate).toBe(0);
    });
  });

  describe('plan', () => {
    it('should aggregate plans for multiple files', async () => {
      (fs.stat as any).mockImplementation((path: string) => {
        if (path === 'small.ts') return Promise.resolve({ size: 1024 }); // 1 chunk
        if (path === 'large.ts') return Promise.resolve({ size: 5 * 1024 * 1024 }); // 5MB -> Large
        return Promise.resolve({ size: 0 });
      });

      const brain = { provider: 'openai', model: 'gpt-4o' };
      const result = await planner.plan(['small.ts', 'large.ts'], brain as any);

      expect(result.totalFiles).toBe(2);
      expect(result.largeFiles).toHaveLength(1);
      expect(result.largeFiles[0].filePath).toBe('large.ts');
      expect(result.totalTokens).toBeGreaterThan(0);
      expect(result.isFree).toBe(false);
    });

    it('should identify hard skip files', async () => {
      (fs.stat as any).mockResolvedValue({ size: 60 * 1024 * 1024 }); // 60MB > 50MB limit
      
      const result = await planner.plan(['giant.iso'], { provider: 'local' } as any);
      expect(result.totalFiles).toBe(0); // Giant file is excluded from total
      expect(result.hardSkipFiles).toHaveLength(1);
    });
  });

  describe('Formatters', () => {
    it('formatBytes should handle different scales', () => {
      expect(formatBytes(500)).toBe('500B');
      expect(formatBytes(1500)).toBe('1.5KB');
      expect(formatBytes(1.5 * 1024 * 1024)).toBe('1.5MB');
    });

    it('formatDuration should handle seconds, minutes, hours', () => {
      expect(formatDuration(45)).toBe('~45s');
      expect(formatDuration(120)).toBe('~2min');
      expect(formatDuration(7200)).toBe('~2.0h');
    });

    it('formatUsd should handle small and large values', () => {
      expect(formatUsd(0)).toBe('free');
      expect(formatUsd(0.00001)).toBe('< $0.0001');
      expect(formatUsd(0.5)).toBe('~$0.500');
      expect(formatUsd(10.5)).toBe('~$10.50');
    });
  });
});
