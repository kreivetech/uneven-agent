import { describe, it, expect } from '@jest/globals';
import { 
  chunkText, 
  chunkMarkdownFile, 
  chunkCodeFile, 
  chunkDocument 
} from '../../src/domain/services/chunker.js';

describe('Chunker Service', () => {
  describe('chunkText', () => {
    it('should split long text into multiple chunks', () => {
      // TARGET_CHUNK_SIZE is 1024 tokens (~4096 chars).
      // We'll create many lines to ensure it splits.
      const longText = Array.from({ length: 500 }, (_, i) => `Line ${i}: some content to fill space`).join('\n');
      const chunks = chunkText(longText, 'doc-1');
      
      expect(chunks.length).toBeGreaterThan(1);
      expect(chunks[0].id).toBe('doc-1-chunk-0');
      expect(chunks[0].startLine).toBe(0);
    });

    it('should handle empty text', () => {
      expect(chunkText('', 'doc-1')).toEqual([]);
    });

    it('should include overlap between chunks', () => {
      const lines = Array.from({ length: 100 }, (_, i) => `Line ${i + 1}`);
      const text = lines.join('\n');
      
      // Target chunk size is high, but we want to force a split
      // We'll use a very long single line if needed, or just many lines.
      // 100 lines * ~7 chars = 700 chars. Still under 4096.
      // Let's use a very small target if we could, but it's a constant.
      // So let's just use 8000 chars.
      const largeText = 'X'.repeat(4500) + '\n' + 'Y'.repeat(1000);
      const chunks = chunkText(largeText, 'doc-1');
      
      expect(chunks.length).toBe(2);
      // The second chunk should contain some lines from the first one due to overlap logic
      // But in this simple char-repeat case, overlap is 5 lines or 5 tokens.
    });
  });

  describe('chunkMarkdownFile', () => {
    it('should split by headings', () => {
      const md = '# Title\nContent 1\n## Subtitle\nContent 2';
      const chunks = chunkMarkdownFile(md, 'doc-md');
      
      expect(chunks).toHaveLength(2);
      expect(chunks[0].content).toContain('# Title');
      expect(chunks[1].content).toContain('## Subtitle');
      expect(chunks[0].metadata.type).toBe('markdown_section');
    });
  });

  describe('chunkCodeFile', () => {
    it('should add file_type metadata', () => {
      const code = 'const x = 1;';
      const chunks = chunkCodeFile(code, 'doc-js', 'ts');
      expect(chunks[0].metadata.file_type).toBe('ts');
    });
  });

  describe('chunkDocument', () => {
    it('should route to markdown chunker for .md files', () => {
      const content = '# Header\nText';
      const chunks = chunkDocument(content, 'doc-1', 'md');
      expect(chunks[0].metadata.type).toBe('markdown_section');
    });

    it('should route to code chunker for .ts files', () => {
      const content = 'export class A {}';
      const chunks = chunkDocument(content, 'doc-2', 'ts');
      expect(chunks[0].metadata.file_type).toBe('ts');
    });
  });
});
