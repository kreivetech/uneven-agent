import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';
import { SessionLockManager } from '../../src/domain/entities/session/lock-manager.js';

describe('SessionLockManager', () => {
  let lockManager: SessionLockManager;
  let mockSession: any;
  let readFn: jest.Mock<() => any>;
  let patchFn: jest.Mock<(updates: any) => Promise<any>>;

  beforeEach(() => {
    mockSession = {
      writeLock: {
        active: false,
        lockedBy: null,
        lockedAt: null,
        lockId: null,
        pid: null,
        timeoutMs: 1000,
        debounceMs: 10,
      }
    };

    readFn = jest.fn(() => mockSession);
    patchFn = jest.fn(async (updates: any) => {
      mockSession = { ...mockSession, ...updates };
      if (updates.writeLock) {
        mockSession.writeLock = { ...mockSession.writeLock, ...updates.writeLock };
      }
      return mockSession;
    });

    lockManager = new SessionLockManager(readFn, patchFn);
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('should acquire lock when free', async () => {
    const lockId = await lockManager.acquireLock('test-agent');
    expect(lockId).toBeDefined();
    expect(mockSession.writeLock.active).toBe(true);
    expect(mockSession.writeLock.lockedBy).toBe('test-agent');
  });

  it('should release lock correctly', async () => {
    const lockId = await lockManager.acquireLock('test-agent');
    await lockManager.releaseLock(lockId);
    expect(mockSession.writeLock.active).toBe(false);
    expect(mockSession.writeLock.lockedBy).toBeNull();
  });

  it('should timeout and release lock automatically', async () => {
    await lockManager.acquireLock('test-agent');
    expect(mockSession.writeLock.active).toBe(true);

    // Fast-forward time
    jest.advanceTimersByTime(300000); // Default timeout is usually 5 min (300000ms)
    
    // Wait for the async forceReleaseLock to complete
    await Promise.resolve(); 
    
    expect(mockSession.writeLock.active).toBe(false);
  });

  it('should fail to acquire if already locked and alive', async () => {
    mockSession.writeLock = {
      active: true,
      lockedBy: 'other-agent',
      lockedAt: new Date().toISOString(),
      pid: process.pid, // Current process is alive
      lockId: 'other-id'
    };

    // We expect it to time out waiting for the lock
    const promise = lockManager.acquireLock('test-agent');
    
    // Fast forward to exceed LOCK_MAX_WAIT_MS (10s)
    jest.advanceTimersByTime(11000);
    
    await expect(promise).rejects.toThrow('Could not acquire Uneven write lock');
  });

  it('should recover if locked by dead PID', async () => {
    mockSession.writeLock = {
      active: true,
      lockedBy: 'ghost-agent',
      lockedAt: new Date().toISOString(),
      pid: 999999, // Likely dead
      lockId: 'ghost-id'
    };

    const lockId = await lockManager.acquireLock('test-agent');
    expect(lockId).toBeDefined();
    expect(mockSession.writeLock.lockedBy).toBe('test-agent');
  });

  it('should execute task with withLock helper', async () => {
    const task = jest.fn(async () => 'result');
    const result = await lockManager.withLock('test-agent', task);
    
    expect(result).toBe('result');
    expect(task).toHaveBeenCalled();
    expect(mockSession.writeLock.active).toBe(false); // Released
  });
});
