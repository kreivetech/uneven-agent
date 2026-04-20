import { describe, it, expect } from '@jest/globals';
import { validateConfig } from '../../src/infrastructure/utils/config-loader.js';

describe('Config Validation', () => {
  it('should apply defaults for empty config', () => {
    const config = validateConfig({});
    expect(config.brain.provider).toBe('local');
    expect(config.brain.temperature).toBe(0.3);
  });

  it('should clamp temperature to valid range [0, 2]', () => {
    const low = validateConfig({ brain: { temperature: -1 } });
    expect(low.brain.temperature).toBe(0);

    const high = validateConfig({ brain: { temperature: 5.5 } });
    expect(high.brain.temperature).toBe(2);
  });

  it('should fallback to default provider if invalid', () => {
    const config = validateConfig({ brain: { provider: 'unknown-ai' } });
    expect(config.brain.provider).toBe('local');
  });

  it('should ensure maxTokens is a positive integer', () => {
    const config = validateConfig({ brain: { maxTokens: -100 } });
    expect(config.brain.maxTokens).toBe(2048); // default
  });

  it('should validate local threads is positive', () => {
    const config = validateConfig({ brain: { local: { threads: 0 } } });
    expect(config.brain.local?.threads).toBe(4); // default
  });

  it('should preserve valid nested structures', () => {
    const config = validateConfig({ 
      knowledge: { dirs: ['./src', './test'] },
      watch: { autoFix: false }
    });
    expect(config.knowledge!.dirs).toContain('./test');
    expect(config.watch!.autoFix).toBe(false);
  });

  it('should handle invalid array types by falling back to defaults', () => {
    const config = validateConfig({ knowledge: { dirs: 'not-an-array' } });
    expect(Array.isArray(config.knowledge!.dirs)).toBe(true);
    expect(config.knowledge!.dirs).toContain('./src');
  });
});
