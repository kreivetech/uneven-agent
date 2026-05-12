import { describe, it, expect, beforeAll, afterAll, beforeEach } from '@jest/globals';
import * as fs from 'fs/promises';
import * as path from 'path';
import * as os from 'os';
import { SessionManager } from '../../src/domain/entities/session/manager.js';
import { deepMerge } from '../../src/domain/entities/session/utils.js';

describe('Session Utilities', () => {
  it('should deep merge objects', () => {
    const target = { a: 1, b: { c: 2, d: 3 } };
    const source = { b: { c: 4 }, e: 5 };
    const result = deepMerge(target, source);
    expect(result).toEqual({ a: 1, b: { c: 4, d: 3 }, e: 5 });
  });

  it('should overwrite arrays instead of merging them (intended behavior)', () => {
    const target = { list: [1, 2] };
    const source = { list: [3] };
    const result = deepMerge(target, source);
    expect(result.list).toEqual([3]);
  });
});

describe('SessionManager', () => {
  let tmpRoot: string;
  let manager: SessionManager;

  beforeAll(async () => {
    tmpRoot = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'uneven-session-test-')));
  });

  afterAll(async () => {
    await fs.rm(tmpRoot, { recursive: true, force: true });
  });

  beforeEach(() => {
    manager = new SessionManager(tmpRoot);
  });

  it('should create a default session if none exists', async () => {
    const session = await manager.create({ mode: 'development' });
    expect(session.mode).toBe('development');
    expect(session.sessionId).toBeDefined();
    
    const sessionFile = path.join(tmpRoot, '.uneven/session.json');
    const exists = await fs.access(sessionFile).then(() => true).catch(() => false);
    expect(exists).toBe(true);
  });

  it('should patch an existing session', async () => {
    await manager.create({ mode: 'development' });
    const updated = await manager.patch({ mode: 'production', autoFix: false });
    
    expect(updated.mode).toBe('production');
    expect(updated.autoFix).toBe(false);
    
    const read = manager.read();
    expect(read?.mode).toBe('production');
  });

  it('should manage pending diffs', async () => {
    await manager.create({});
    const diff: any = { 
      id: 'd1', 
      file: 'f1.js', 
      errorCode: 'E1', 
      errorMessage: 'Err',
      errorLine: 1,
      explanation: '...',
      suggestedFix: '...',
      beforeCode: 'a', 
      afterCode: 'b', 
      confidence: 0.9,
      expectedChecksum: 'abc',
      status: 'pending', 
      createdAt: new Date().toISOString() 
    };
    
    await manager.addPendingDiff(diff);
    expect(manager.getPendingDiffs()).toHaveLength(1);

    await manager.resolveDiff('d1', 'approved');
    expect(manager.getPendingDiffs()[0].status).toBe('approved');

    await manager.clearResolvedDiffs();
    expect(manager.getPendingDiffs()).toHaveLength(0);
  });

  it('should compute staleness correctly', async () => {
    await manager.create({});
    // Default state is unknown
    expect(manager.computeStaleness()).toBe('unknown');

    // Mark as fresh
    await manager.markIndexed({ dirs: ['src'] });
    expect(manager.computeStaleness()).toBe('fresh');
  });

  it('should handle atomic writes with tmp files', async () => {
    await manager.create({ mode: 'development' });
    // We can't easily "see" the tmp file during write because it's too fast,
    // but we can verify the session is correct after multiple concurrent patches
    // thanks to the internal enqueue mechanism.
    const promises = Array.from({ length: 10 }).map((_, i) => 
      manager.patch({ brain: { model: `model-${i}`, provider: 'test' } })
    );
    
    await Promise.all(promises);
    const final = manager.read();
    // Due to the queue, the last model will be one of the 10, likely model-9
    expect(final?.brain.model).toMatch(/model-\d/);
  });

  it('should handle aggressive atomic write locks, handle isolation, and race conditions', async () => {
    await manager.create({});
    
    // 1. Acquire a lock
    const lockId = await manager.acquireLock('agent-alpha');
    expect(lockId).toBeDefined();
    expect(manager.read()?.writeLock.active).toBe(true);
    expect(manager.read()?.writeLock.lockedBy).toBe('agent-alpha');

    // 2. Attempting to acquire again immediately should fail with timeout/locked error after spinning
    await expect(manager.acquireLock('agent-beta')).rejects.toThrow(/Could not acquire Uneven write lock/);

    // 3. Emergency lock release simulation
    await manager.emergencyReleaseLock();
    expect(manager.read()?.writeLock.active).toBe(false);

    // 4. Verify withLock auto-release and atomic closure
    const res = await manager.withLock('agent-gamma', async () => {
      expect(manager.read()?.writeLock.lockedBy).toBe('agent-gamma');
      return 'success';
    });
    expect(res).toBe('success');
    expect(manager.read()?.writeLock.active).toBe(false);
    
    await manager.end();
  }, 15000);
});

