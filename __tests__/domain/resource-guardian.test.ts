import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';

// Mock os and infrastructure before import
jest.unstable_mockModule('os', () => ({
  cpus: jest.fn(),
  totalmem: jest.fn(() => 16 * 1024 * 1024 * 1024),
  freemem: jest.fn(() => 8 * 1024 * 1024 * 1024),
}));

// Use the path as it's likely resolved in the test environment
jest.unstable_mockModule('../../src/infrastructure/index.js', () => ({
  interruptLocalInference: jest.fn(),
}));

import type { ResourceGuardian as ResourceGuardianType } from '../../src/domain/services/resource-guardian.js';

const { ResourceGuardian } = await import('../../src/domain/services/resource-guardian.js');
const { interruptLocalInference } = await import('../../src/infrastructure/index.js');
const os = await import('os');

describe('ResourceGuardian', () => {
  let guardian: ResourceGuardianType;
  let mockLogger: any;
  let callCount = 0;

  beforeEach(() => {
    mockLogger = {
      warn: jest.fn(),
      debug: jest.fn(),
      info: jest.fn()
    };
    guardian = new ResourceGuardian(mockLogger);
    
    // Reset defaults for each test
    (os.freemem as any).mockReturnValue(8 * 1024 * 1024 * 1024);
    
    callCount = 0;
    (os.cpus as any).mockImplementation(() => {
      callCount++;
      return [{ 
        times: { 
          user: callCount * 1000, 
          sys: callCount * 1000, 
          idle: 10, 
          nice: 0, 
          irq: 0 
        } 
      }];
    });
    
    jest.useFakeTimers();
  });

  afterEach(() => {
    guardian.stop();
    jest.useRealTimers();
    jest.clearAllMocks();
  });

  it('should trigger interrupt if memory is critically low', async () => {
    const onInterrupt = jest.fn();
    (os.freemem as any).mockReturnValue(100 * 1024 * 1024); // 100MB free
    
    guardian.start(onInterrupt);
    jest.advanceTimersByTime(1000);
    await Promise.resolve();

    expect(interruptLocalInference).toHaveBeenCalled();
    expect(onInterrupt).toHaveBeenCalledWith(expect.stringContaining('Memory critically low'));
  });

  it('should trigger interrupt after sustained CPU spikes', async () => {
    const onInterrupt = jest.fn();
    
    guardian.start(onInterrupt); // Call 1 (lastCpuSample set to 1000/1000)

    jest.advanceTimersByTime(1000); // Interval fires -> Call 2 (current set to 2000/2000)
    await Promise.resolve();
    expect(mockLogger.debug).toHaveBeenCalledWith(expect.stringContaining('Violation 1/3'));

    jest.advanceTimersByTime(1000); // Interval fires -> Call 3 (current set to 3000/3000)
    await Promise.resolve();
    expect(mockLogger.debug).toHaveBeenCalledWith(expect.stringContaining('Violation 2/3'));

    jest.advanceTimersByTime(1000); // Interval fires -> Call 4 -> INTERRUPT
    await Promise.resolve();

    expect(interruptLocalInference).toHaveBeenCalled();
    expect(onInterrupt).toHaveBeenCalledWith(expect.stringContaining('Sustained CPU usage too high'));
  });

  it('should reset violation count if CPU drops', async () => {
    let useHighCpu = true;
    let userTicks = 1000;
    let sysTicks = 1000;
    let idleTicks = 1000;

    (os.cpus as any).mockImplementation(() => {
      if (useHighCpu) {
        userTicks += 1000;
        sysTicks += 1000;
        idleTicks += 10;
      } else {
        userTicks += 10;
        sysTicks += 10;
        idleTicks += 1000;
      }
      return [{ 
        times: { 
          user: userTicks, 
          sys: sysTicks, 
          idle: idleTicks, 
          nice: 0, 
          irq: 0 
        } 
      }];
    });

    guardian.start(); // Call 1 (set initial sample)

    // Spike 1
    useHighCpu = true;
    jest.advanceTimersByTime(1000);
    await Promise.resolve();
    expect(mockLogger.debug).toHaveBeenCalledWith(expect.stringContaining('Violation 1/3'));
    
    // Drop
    useHighCpu = false;
    jest.advanceTimersByTime(1000);
    await Promise.resolve();

    // Spike 2 (should be 1/3 again)
    jest.clearAllMocks(); // Clear history to be sure we see the new Violation 1/3
    useHighCpu = true;
    jest.advanceTimersByTime(1000);
    await Promise.resolve();

    expect(mockLogger.debug).toHaveBeenCalledWith(expect.stringContaining('Violation 1/3'));
    expect(interruptLocalInference).not.toHaveBeenCalled();
  });

  it('should calculate CPU usage correctly', () => {
    const start = [{ times: { user: 100, nice: 0, sys: 100, idle: 1000, irq: 0 } }] as any;
    const end = [{ times: { user: 1100, nice: 0, sys: 1100, idle: 1000, irq: 0 } }] as any;
    const usage = (guardian as any).calculateCpuUsage(start, end);
    expect(usage).toBe(100);
  });
});
