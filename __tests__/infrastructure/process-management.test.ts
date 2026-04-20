import { jest, describe, it, expect, beforeEach, afterEach } from '@jest/globals';
import { ProcessWatcher } from '../../src/infrastructure/io/process-watcher.js';
import { SessionLockManager } from '../../src/domain/entities/session/lock-manager.js';
import { Logger } from '../../src/infrastructure/index.js';
import { spawnSync, execSync } from 'child_process';
import * as fs from 'fs';

// Mock Logger
const mockLogger = {
  info: jest.fn(),
  debug: jest.fn(),
  error: jest.fn(),
  warning: jest.fn(async () => {}),
} as unknown as Logger;

describe('Process Management (Integration)', () => {
  
  describe('ProcessWatcher (PGID Cleanup)', () => {
    it('should kill the entire process group in Linux', async () => {
      // We spawn a shell that spawns a sleep process.
      // The sleep process should be in the same PGID.
      const watcher = new ProcessWatcher({
        command: 'sh -c "sleep 100"'
      }, mockLogger);

      await watcher.start();
      
      const pid = (watcher as any).process.pid;
      expect(pid).toBeDefined();

      // Find the child sleep process PID
      let childrenPids: string[] = [];
      try {
        const pgrep = execSync(`pgrep -P ${pid}`).toString().trim();
        childrenPids = pgrep.split('\n');
      } catch (e) {
        // pgrep fails if no children found, that's okay for simple commands
      }

      // Stop the watcher (this should kill by PGID)
      await watcher.stop();

      // Allow some time for OS to cleanup
      await new Promise(r => setTimeout(r, 500));

      // Verify master is dead
      expect(() => process.kill(pid, 0)).toThrow();

      // Verify children are dead
      for (const cpid of childrenPids) {
        expect(() => process.kill(parseInt(cpid), 0)).toThrow();
      }
    });
  });

  describe('SessionLockManager (Stale Recovery)', () => {
    it('should recover lock if the owner process is dead', async () => {
      // Find a PID that is definitely not running. 
      // Most Linux systems have a max pid around 32768 or 4194304.
      // We can also just spawn a short-lived process and use its PID.
      const tempProc = spawnSync('ls');
      const defunctPid = tempProc.pid; // This pid is now dead.

      let sessionState: any = {
        writeLock: {
          active: true,
          lockedBy: 'dead-agent',
          lockedAt: new Date(Date.now() - 1000).toISOString(),
          pid: defunctPid,
          lockId: 'old-id'
        }
      };

      const readFn = () => sessionState;
      const patchFn = jest.fn(async (updates: any) => {
        sessionState = { ...sessionState, ...updates };
        return sessionState;
      });

      const manager = new SessionLockManager(readFn, patchFn);

      // Attempting to acquire lock should detect the dead PID and force release
      const newLockId = await manager.acquireLock('new-agent');

      expect(newLockId).toBeDefined();
      expect(sessionState.writeLock.lockedBy).toBe('new-agent');
      expect(patchFn).toHaveBeenCalledWith(expect.objectContaining({
        writeLock: expect.objectContaining({ active: false })
      }));
    });
  });
});
