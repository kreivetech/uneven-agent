import { jest, describe, it, expect, beforeAll } from '@jest/globals';

let FileScanner: any;
let ContentExtractor: any;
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
    
    const scannerMod = await import('../../src/application/orchestration/engine/file/file-scanner.js');
    FileScanner = scannerMod.FileScanner;

    const extractorMod = await import('../../src/application/orchestration/engine/file/content-extractor.js');
    ContentExtractor = extractorMod.ContentExtractor;
  });

  describe('FileScanner (Symlink Loop Protection)', () => {
    it('should detect circular symlinks using realpath tracking', async () => {
      mockedFs.realpath.mockImplementation(async (p: string) => {
        if (p === '/root/dir1') return '/abs/path/x';
        if (p === '/root/dir1/link') return '/abs/path/x';
        return p;
      });

      mockedFs.readdir.mockImplementation(async (p: string) => {
        if (p === '/root/dir1') {
          return [{ 
            name: 'link', 
            isDirectory: () => false, 
            isSymbolicLink: () => true 
          }];
        }
        return [];
      });

      // Correctly mock stat through mockImplementation instead of assignment
      mockedFs.stat.mockImplementation(async (p: string) => ({
        isDirectory: () => p === '/root/dir1/link'
      }));

      const scanner = new FileScanner();
      const visited = new Set<string>();
      const files = await scanner.scan('/root/dir1', visited);

      expect(files).toHaveLength(0);
      expect(visited.has('/abs/path/x')).toBe(true);
    });

    it('should respect MAX_DEPTH to prevent extreme recursion', async () => {
      mockedFs.realpath.mockImplementation(async (p: string) => p);
      mockedFs.readdir.mockImplementation(async (_p: string) => {
        return [{ name: 'sub', isDirectory: () => true, isSymbolicLink: () => false }];
      });

      const scanner = new FileScanner();
      // Using a depth that triggers the limit (10 is the default in FileScanner)
      const files = await scanner.scan('/root', new Set(), 11);
      expect(files).toHaveLength(0);
    });
  });

  describe('Binary Detection', () => {
    it('should identify buffer with null byte as binary', () => {
      const safe = Buffer.from('Hello World');
      const unsafe = Buffer.from([0x48, 0x65, 0x00, 0x6C, 0x6C, 0x6F]);
      
      expect(ContentExtractor.isBinary(safe)).toBe(false);
      expect(ContentExtractor.isBinary(unsafe)).toBe(true);
    });
  });
});
