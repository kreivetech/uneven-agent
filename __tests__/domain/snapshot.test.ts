import { describe, it, expect, beforeAll, afterAll, beforeEach } from '@jest/globals';
import * as fs from 'fs/promises';
import * as path from 'path';
import * as os from 'os';
import { SnapshotManager } from '../../src/domain/entities/snapshot.js';

describe('SnapshotManager', () => {
  let tmpRoot: string;
  let manager: SnapshotManager;

  beforeAll(async () => {
    tmpRoot = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'uneven-snapshot-test-')));
  });

  afterAll(async () => {
    await fs.rm(tmpRoot, { recursive: true, force: true });
  });

  beforeEach(() => {
    manager = new SnapshotManager(tmpRoot);
  });

  it('should take a snapshot of a file', async () => {
    const testFile = path.join(tmpRoot, 'hello.txt');
    const content = 'hello world';
    await fs.writeFile(testFile, content);

    const snapshot = await manager.take(testFile, 'initial save');

    expect(snapshot.reason).toBe('initial save');
    expect(snapshot.size).toBe(content.length);
    expect(await fs.readFile(snapshot.backupPath, 'utf-8')).toBe(content);

    const list = await manager.list(testFile);
    expect(list).toHaveLength(1);
    expect(list[0].id).toBe(snapshot.id);
  });

  it('should restore a file from snapshot', async () => {
    const testFile = path.join(tmpRoot, 'restore-me.txt');
    await fs.writeFile(testFile, 'v1');
    const snap = await manager.take(testFile, 'version 1');

    await fs.writeFile(testFile, 'v2'); // corrupt/change it
    await manager.restore(snap.id);

    expect(await fs.readFile(testFile, 'utf-8')).toBe('v1');
  });

  it('should restore the latest snapshot for a file', async () => {
    const testFile = path.join(tmpRoot, 'latest.txt');
    await fs.writeFile(testFile, 'v1');
    await manager.take(testFile, 'v1');
    
    await fs.writeFile(testFile, 'v2');
    await manager.take(testFile, 'v2');

    await fs.writeFile(testFile, 'corrupted');
    await manager.restoreLatest(testFile);

    expect(await fs.readFile(testFile, 'utf-8')).toBe('v2');
  });

  it('should prune old snapshots when limit is reached', async () => {
    const testFile = path.join(tmpRoot, 'prune.txt');
    await fs.writeFile(testFile, 'content');

    // Default max is 50, but we can't easily change it without modifying manifest.
    // However, the manager reads maxSnapshots from manifest if it exists.
    // We'll simulate a manifest with a low limit.
    const manifestPath = path.join(tmpRoot, '.uneven/snapshots/manifest.json');
    await fs.mkdir(path.dirname(manifestPath), { recursive: true });
    await fs.writeFile(manifestPath, JSON.stringify({ snapshots: [], maxSnapshots: 2 }));

    // Re-instantiate to pick up new manifest or just rely on take() reading it
    await manager.take(testFile, 's1');
    await new Promise(r => setTimeout(r, 10));
    await manager.take(testFile, 's2');
    await new Promise(r => setTimeout(r, 10));
    await manager.take(testFile, 's3'); // should trigger prune of s1

    const list = await manager.list();
    expect(list).toHaveLength(2);
    expect(list.map(s => s.reason)).not.toContain('s1');
    expect(list.map(s => s.reason)).toContain('s2');
    expect(list.map(s => s.reason)).toContain('s3');
  });

  it('should fail restore if checksum mismatch', async () => {
    const testFile = path.join(tmpRoot, 'checksum.txt');
    await fs.writeFile(testFile, 'valid');
    const snap = await manager.take(testFile, 'snap');

    // Tamper with the backup file
    await fs.writeFile(snap.backupPath, 'tampered');

    await expect(manager.restore(snap.id)).rejects.toThrow('checksum mismatch');
  });

  it('should fail restore if target path is outside project root', async () => {
    const testFile = path.join(tmpRoot, 'safe.txt');
    await fs.writeFile(testFile, 'content');
    const snap = await manager.take(testFile, 'snap');

    // Manually modify originalPath in manifest to point outside tmpRoot
    const manifestPath = path.join(tmpRoot, '.uneven/snapshots/manifest.json');
    const manifest = JSON.parse(await fs.readFile(manifestPath, 'utf-8'));
    const sIdx = manifest.snapshots.findIndex((s: any) => s.id === snap.id);
    manifest.snapshots[sIdx].originalPath = '/etc/passwd';
    await fs.writeFile(manifestPath, JSON.stringify(manifest));

    await expect(manager.restore(snap.id)).rejects.toThrow('outside project root');
  });
});
