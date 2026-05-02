import { describe, it, expect, jest, beforeEach } from '@jest/globals';

// We need to mock child_process before importing HardwareDetector
jest.unstable_mockModule('child_process', () => ({
  exec: jest.fn()
}));

jest.unstable_mockModule('os', () => ({
  cpus: jest.fn(() => [{ model: 'test' }, { model: 'test' }]), // 2 cores default
  totalmem: jest.fn(() => 4 * 1024 * 1024 * 1024), // 4GB default
}));

import type { HardwareDetector as HardwareDetectorType } from '../../src/domain/services/hardware-detector.js';

const { HardwareDetector } = await import('../../src/domain/services/hardware-detector.js');
const { exec } = await import('child_process');
const os = await import('os');

describe('HardwareDetector', () => {
  let detector: HardwareDetectorType;
  let mockLogger: any;

  beforeEach(() => {
    mockLogger = {
      info: jest.fn(),
      debug: jest.fn(),
      warn: jest.fn()
    };
    detector = new HardwareDetector(mockLogger);
    jest.clearAllMocks();
  });

  it('should detect a weak system (low RAM and CPU)', async () => {
    (os.cpus as jest.Mock).mockReturnValue([{}, {}]); // 2 cores
    (os.totalmem as jest.Mock).mockReturnValue(4 * 1024 * 1024 * 1024); // 4GB
    
    // Fail nvidia-smi to keep it simple
    (exec as any).mockImplementation((cmd: string, cb: any) => cb(new Error('not found')));

    const info = await detector.detectSystem();
    expect(info.isWeakSystem).toBe(true);
    expect(info.recommendation).toContain('Low hardware detected');
  });

  it('should detect a powerful system', async () => {
    (os.cpus as jest.Mock).mockReturnValue(new Array(16).fill({})); // 16 cores
    (os.totalmem as jest.Mock).mockReturnValue(32 * 1024 * 1024 * 1024); // 32GB
    
    const info = await detector.detectSystem();
    expect(info.isWeakSystem).toBe(false);
  });

  it('should detect NVIDIA GPU via nvidia-smi', async () => {
    (exec as any).mockImplementation((cmd: string, cb: any) => {
      if (cmd.includes('nvidia-smi')) {
        cb(null, { stdout: 'RTX 4090, 24576, 20000\n' });
      } else {
        cb(new Error('not found'));
      }
    });

    const gpu = await detector.detectGPU();
    expect(gpu.detected).toBe(true);
    expect(gpu.name).toBe('RTX 4090');
    expect(gpu.vramTotal).toBe(24576);
    expect(gpu.recommendation.gpuLayers).toBe(35); // > 4096 free
  });

  it('should handle missing nvidia-smi and try fallback', async () => {
    (exec as any).mockImplementation((cmd: string, cb: any) => {
      if (cmd.includes('lspci')) {
        cb(null, { stdout: '01:00.0 VGA compatible controller: NVIDIA Corporation GA102' });
      } else {
        cb(new Error('command not found'));
      }
    });

    const gpu = await detector.detectGPU();
    expect(gpu.detected).toBe(false); // Detected card but not usable via drivers
    expect(mockLogger.debug).toHaveBeenCalledWith(expect.stringContaining('NVIDIA card seen via lspci'));
  });
});
