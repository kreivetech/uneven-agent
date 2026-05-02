import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';
import * as realFsPromises from 'fs/promises';
import { existsSync, mkdirSync, writeFileSync, rmSync } from 'fs';
import * as path from 'path';
import * as os from 'os';

// Transparent mock for fs/promises
jest.unstable_mockModule('fs/promises', () => {
  const actual = jest.requireActual('fs/promises') as any;
  const mock: any = {};
  for (const key of Object.keys(actual)) {
    if (typeof actual[key] === 'function') {
      mock[key] = jest.fn(actual[key].bind(actual));
    } else {
      mock[key] = actual[key];
    }
  }
  return mock;
});

const { migrateLegacyStructure } = await import('../../src/infrastructure/utils/migration.js');
const fs = await import('fs/promises') as any;

describe('migration utility', () => {
  let tempRoot: string;

  beforeEach(() => {
    tempRoot = path.join(os.tmpdir(), `uneven-mig-${Date.now()}-${Math.random().toString(36).slice(2)}`);
    mkdirSync(tempRoot, { recursive: true });
    jest.spyOn(console, 'log').mockImplementation(() => {});
  });

  afterEach(async () => {
    if (existsSync(tempRoot)) {
      rmSync(tempRoot, { recursive: true, force: true });
    }
    jest.restoreAllMocks();
    jest.clearAllMocks();
  });

  it('should migrate models/ to .uneven/models/', async () => {
    const oldModels = path.join(tempRoot, 'models');
    mkdirSync(oldModels, { recursive: true });
    writeFileSync(path.join(oldModels, 'model.bin'), 'data');

    await migrateLegacyStructure(tempRoot);

    expect(existsSync(path.join(tempRoot, '.uneven', 'models', 'model.bin'))).toBe(true);
    expect(existsSync(oldModels)).toBe(false);
  });

  it('should remove legacy .timoro/ folder', async () => {
    const timoroDir = path.join(tempRoot, '.timoro');
    mkdirSync(timoroDir, { recursive: true });
    writeFileSync(path.join(timoroDir, 'config.json'), '{}');

    await migrateLegacyStructure(tempRoot);

    expect(existsSync(timoroDir)).toBe(false);
  });

  it('should clean up empty debug/warn folders', async () => {
    const debugDir = path.join(tempRoot, 'debug');
    mkdirSync(debugDir, { recursive: true });

    await migrateLegacyStructure(tempRoot);

    expect(existsSync(debugDir)).toBe(false);
  });

  it('should move log files from debug/ to .uneven/logs/debug/', async () => {
    const debugDir = path.join(tempRoot, 'debug');
    mkdirSync(debugDir, { recursive: true });
    writeFileSync(path.join(debugDir, 'test.log'), 'log content');

    await migrateLegacyStructure(tempRoot);

    expect(existsSync(path.join(tempRoot, '.uneven', 'logs', 'debug', 'test.log'))).toBe(true);
    expect(existsSync(debugDir)).toBe(false);
  });

  it('should not remove debug folder if some files fail to move', async () => {
    const debugDir = path.join(tempRoot, 'debug');
    mkdirSync(debugDir, { recursive: true });
    writeFileSync(path.join(debugDir, 'locked.log'), 'log content');

    // Mock rename to fail ONLY for this test
    (fs.rename as any).mockRejectedValueOnce(new Error('Locked'));

    await migrateLegacyStructure(tempRoot);

    expect(existsSync(debugDir)).toBe(true);
  });
});
