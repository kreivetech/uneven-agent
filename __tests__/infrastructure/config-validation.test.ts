import { describe, it, expect } from '@jest/globals';
import { validateConfig, brainLabel } from '../../src/infrastructure/utils/config-loader.js';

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

  it('replaces NaN temperature with default', () => {
    const config = validateConfig({ brain: { temperature: NaN } });
    expect(config.brain.temperature).toBe(0.3);
  });

  it('clamps temperature exactly at boundary values', () => {
    expect(validateConfig({ brain: { temperature: 0   } }).brain.temperature).toBe(0);
    expect(validateConfig({ brain: { temperature: 2   } }).brain.temperature).toBe(2);
    expect(validateConfig({ brain: { temperature: 2.0 } }).brain.temperature).toBe(2);
  });

  it('resets gpuLayers when negative', () => {
    const config = validateConfig({ brain: { local: { gpuLayers: -1 } } });
    expect(config.brain.local?.gpuLayers).toBeGreaterThanOrEqual(0);
  });

  it('resets unloadTimeout when negative', () => {
    const config = validateConfig({ brain: { local: { unloadTimeout: -500 } } });
    expect(config.brain.local?.unloadTimeout).toBeGreaterThanOrEqual(0);
  });

  it('resets watch.autoFix when non-boolean', () => {
    const config = validateConfig({ watch: { autoFix: 'yes' as any } });
    expect(typeof config.watch!.autoFix).toBe('boolean');
  });

  it('removes invalid webhookUrl from notifications', () => {
    const config = validateConfig({ notifications: { webhookUrl: 123 as any } });
    expect(config.notifications?.webhookUrl).toBeUndefined();
  });

  it('resets invalid minSeverity to "error"', () => {
    const config = validateConfig({ notifications: { minSeverity: 'critical' as any } });
    expect(config.notifications?.minSeverity).toBe('error');
  });

  it('accepts valid minSeverity "warning"', () => {
    const config = validateConfig({ notifications: { minSeverity: 'warning' } });
    expect(config.notifications?.minSeverity).toBe('warning');
  });
});

// ─── brainLabel ───────────────────────────────────────────────────────────────

describe('brainLabel', () => {
  it('formats local known model with display name', () => {
    const label = brainLabel('local', 'llama-3.2-1b-q4')
    expect(label).toContain('Llama 3.2 1B Q4')
    expect(label).toContain('offline')
  });

  it('falls back to raw model id for unknown local model', () => {
    const label = brainLabel('local', 'my-custom-model-q4')
    expect(label).toContain('my-custom-model-q4')
    expect(label).toContain('offline')
  });

  it('formats cloud provider with capitalized name', () => {
    const label = brainLabel('claude', 'claude-sonnet-4-6')
    expect(label).toContain('Claude')
    expect(label).toContain('claude-sonnet-4-6')
    expect(label).toContain('API')
  });

  it('formats openai correctly', () => {
    const label = brainLabel('openai', 'gpt-4o-mini')
    expect(label).toContain('Openai') // brainLabel uses charAt(0).toUpperCase() + slice(1)
    expect(label).toContain('gpt-4o-mini')
  });

  it('formats gemini correctly', () => {
    const label = brainLabel('gemini', 'gemini-2.5-flash')
    expect(label).toContain('Gemini')
    expect(label).toContain('API')
  });

  it('all local known models resolve to a label', () => {
    const knownModels = [
      'llama-3.2-1b-q4', 'qwen-2.5-1.5b-q8', 'deepseek-r1-1.5b-q8',
      'gemma-3-1b-q8', 'smollm2-1.7b-q8', 'phi-4-mini-q4', 'qwen-2.5-3b-q4',
    ]
    for (const model of knownModels) {
      const label = brainLabel('local', model)
      expect(label).not.toContain(model) // display name replaced the raw id
      expect(label).toContain('offline')
    }
  });
});
