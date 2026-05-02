import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';

// Mock chalk simply (safe)
jest.unstable_mockModule('chalk', () => ({
  default: {
    red: (s: string) => s,
    dim: (s: string) => s,
    yellow: (s: string) => s
  }
}));

const { ProcessLock, acquireLock } = await import('../../src/infrastructure/utils/process-lock.js');

describe('ProcessLock', () => {
  let tempDir: string;
  let lockPath: string;

  beforeEach(() => {
    tempDir = path.join(os.tmpdir(), `uneven-lock-${Date.now()}-${Math.random().toString(36).slice(2)}`);
    lockPath = path.join(tempDir, '.uneven', 'uneven.lock');
    fs.mkdirSync(tempDir, { recursive: true });
    
    jest.spyOn(process, 'kill').mockImplementation(() => true);
    jest.spyOn(process, 'exit').mockImplementation(() => { throw new Error('process.exit'); });
    jest.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    if (fs.existsSync(tempDir)) {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
    jest.restoreAllMocks();
  });

  it('should acquire lock if no lock exists', () => {
    const lock = new ProcessLock(tempDir);
    const owner = lock.acquire('index');
    expect(owner).toBeNull();
    expect(fs.existsSync(lockPath)).toBe(true);
    lock.release();
  });

  it('should reject if another process is alive', () => {
    const lockDir = path.dirname(lockPath);
    fs.mkdirSync(lockDir, { recursive: true });
    fs.writeFileSync(lockPath, JSON.stringify({
      pid: 99999,
      command: 'watch',
      startedAt: new Date().toISOString()
    }));

    (process.kill as any).mockImplementation((pid: number) => pid === 99999);

    const lock = new ProcessLock(tempDir);
    const owner = lock.acquire('index');
    expect(owner).not.toBeNull();
    expect(owner?.pid).toBe(99999);
  });

  it('should take over if another process is dead', () => {
    const lockDir = path.dirname(lockPath);
    fs.mkdirSync(lockDir, { recursive: true });
    fs.writeFileSync(lockPath, JSON.stringify({
      pid: 88888,
      command: 'watch',
      startedAt: new Date().toISOString()
    }));

    // Mock PID 88888 as dead
    (process.kill as any).mockImplementation((pid: number) => {
      if (pid === 88888) throw new Error('ESRCH');
      return true;
    });

    const lock = new ProcessLock(tempDir);
    const owner = lock.acquire('index');
    expect(owner).toBeNull();
    const data = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
    expect(data.pid).toBe(process.pid);
  });

  it('should release lock correctly', () => {
    const lock = new ProcessLock(tempDir);
    lock.acquire('index');
    expect(fs.existsSync(lockPath)).toBe(true);
    lock.release();
    expect(fs.existsSync(lockPath)).toBe(false);
  });

  describe('acquireLock wrapper', () => {
    it('should exit process if lock is held', async () => {
      const lockDir = path.dirname(lockPath);
      fs.mkdirSync(lockDir, { recursive: true });
      fs.writeFileSync(lockPath, JSON.stringify({
        pid: 12345,
        command: 'index',
        startedAt: new Date().toISOString()
      }));

      (process.kill as any).mockImplementation((pid: number) => pid === 12345);
      
      await expect(acquireLock('index', tempDir)).rejects.toThrow('process.exit');
      expect(process.exit).toHaveBeenCalledWith(1);
    });

    it('should return release function if lock is acquired', async () => {
      const release = await acquireLock('index', tempDir);
      expect(typeof release).toBe('function');
      expect(fs.existsSync(lockPath)).toBe(true);
      release();
      expect(fs.existsSync(lockPath)).toBe(false);
    });
  });
});
