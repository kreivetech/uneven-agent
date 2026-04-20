import { jest, describe, it, expect, beforeAll } from '@jest/globals';

let getFilesRecursive: any;
let bufferIsBinary: any;
let mockedFs: any;

describe('Domain Safety Guards', () => {

  beforeAll(async () => {
    // Register the mock before dynamic import
    (jest as any).unstable_mockModule('fs/promises', () => ({
       realpath: jest.fn(),
       readdir:  jest.fn(),
       stat:     jest.fn(),
       lstat:    jest.fn(),
    }));

    mockedFs = await import('fs/promises');
    const mod = await import('../../src/application/orchestration/engine/file-reader.js');
    getFilesRecursive = mod.getFilesRecursive;
    bufferIsBinary = mod.bufferIsBinary;
  });

  describe('getFilesRecursive (Symlink Loop Protection)', () => {
    it('should detect circular symlinks using realpath tracking', async () => {
      mockedFs.realpath.mockImplementation(async (p: string) => {
        if (p === '/root/dir1') return '/abs/path/x';
        if (p === '/root/dir1/link') return '/abs/path/x';
        return p;
      });

      mockedFs.readdir.mockImplementation(async (p: string) => {
        if (p === '/root/dir1') {
          return [{ name: 'link', isDirectory: () => true, isSymbolicLink: () => true }];
        }
        return [];
      });

      const visited = new Set<string>();
      const files = await getFilesRecursive('/root/dir1', visited);

      expect(files).toHaveLength(0);
      expect(visited.has('/abs/path/x')).toBe(true);
    });

    it('should respect maxDepth to prevent extreme recursion', async () => {
      mockedFs.realpath.mockImplementation(async (p: string) => p);
      mockedFs.readdir.mockImplementation(async (_p: string) => {
        return [{ name: 'sub', isDirectory: () => true, isSymbolicLink: () => false }];
      });

      const files = await getFilesRecursive('/root', new Set(), 0, 5);
      expect(files).toBeDefined();
    });
  });

  describe('Binary Detection', () => {
    it('should identify buffer with null byte as binary', () => {
      const safe = Buffer.from('Hello World');
      const unsafe = Buffer.from([0x48, 0x65, 0x00, 0x6C, 0x6C, 0x6F]);
      
      expect(bufferIsBinary(safe)).toBe(false);
      expect(bufferIsBinary(unsafe)).toBe(true);
    });
  });
});
