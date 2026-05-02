import { describe, it, expect, jest } from '@jest/globals';
import { withTimeout, TimeoutError } from '../../src/infrastructure/utils/timeout.js';

describe('Timeout Utility', () => {
  it('should resolve if promise completes within time', async () => {
    const p = new Promise(resolve => setTimeout(() => resolve('ok'), 10));
    const result = await withTimeout(p, 50, 'Test Task');
    expect(result).toBe('ok');
  });

  it('should reject if promise takes too long', async () => {
    const p = new Promise(resolve => setTimeout(() => resolve('too late'), 100));
    await expect(withTimeout(p, 20, 'Slow Task')).rejects.toThrow(TimeoutError);
  });

  it('should include label and ms in TimeoutError', async () => {
    const p = new Promise(resolve => setTimeout(() => resolve('too late'), 100));
    try {
      await withTimeout(p, 20, 'My Task');
    } catch (err: any) {
      expect(err).toBeInstanceOf(TimeoutError);
      expect(err.label).toBe('My Task');
      expect(err.ms).toBe(20);
      expect(err.message).toContain('My Task');
      expect(err.message).toContain('0s'); // 20ms / 1000 = 0.02 -> toFixed(0) = 0
    }
  });

  it('should propagate errors from the promise itself', async () => {
    const p = Promise.reject(new Error('Inner Error'));
    await expect(withTimeout(p, 100, 'Error Task')).rejects.toThrow('Inner Error');
  });
});
