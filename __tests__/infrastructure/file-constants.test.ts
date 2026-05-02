import { describe, it, expect } from '@jest/globals';
import { IGNORED_DIRS, SUPPORTED_EXTENSIONS, IGNORED_EXTENSIONS } from '../../src/infrastructure/utils/file-constants.js';

describe('File Constants', () => {
  it('should ignore common dependency and build folders', () => {
    expect(IGNORED_DIRS.has('node_modules')).toBe(true);
    expect(IGNORED_DIRS.has('.uneven')).toBe(true);
    expect(IGNORED_DIRS.has('.git')).toBe(true);
  });

  it('should support a wide range of code extensions', () => {
    expect(SUPPORTED_EXTENSIONS.has('.ts')).toBe(true);
    expect(SUPPORTED_EXTENSIONS.has('.py')).toBe(true);
    expect(SUPPORTED_EXTENSIONS.has('.rs')).toBe(true);
    expect(SUPPORTED_EXTENSIONS.has('.sql')).toBe(true);
  });

  it('should ignore sensitive file extensions', () => {
    expect(IGNORED_EXTENSIONS.has('.env')).toBe(true);
    expect(IGNORED_EXTENSIONS.has('.pem')).toBe(true);
  });

  it('should have all extensions starting with a dot', () => {
    for (const ext of SUPPORTED_EXTENSIONS) {
      if (ext.startsWith('.')) continue;
      // Exception for special files like Dockerfile
      if (ext.toLowerCase().includes('dockerfile')) continue;
      if (ext === '.env.example') continue;
      
      throw new Error(`Extension ${ext} should start with a dot`);
    }
  });
});
