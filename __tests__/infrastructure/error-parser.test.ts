import { describe, it, expect } from '@jest/globals';
import { ErrorParser } from '../../src/infrastructure/utils/error-parser/index.js';

describe('ErrorParser', () => {
  describe('TypeScript Errors', () => {
    it('should parse simple TS errors', () => {
      const output = 'src/app.ts(10,5): error TS2322: Type "string" is not assignable to type "number".';
      const errors = ErrorParser.parse(output);
      
      expect(errors).toHaveLength(1);
      expect(errors[0].file).toBe('src/app.ts');
      expect(errors[0].line).toBe(10);
      expect(errors[0].code).toBe('TS2322');
    });
  });

  describe('Python Errors', () => {
    it('should parse Python tracebacks', () => {
      const output = 'File "main.py", line 42\n    def hello()\n              ^\nSyntaxError: invalid syntax';
      const errors = ErrorParser.parse(output);
      
      expect(errors.length).toBeGreaterThan(0);
      expect(errors[0].file).toBe('main.py');
      expect(errors[0].line).toBe(42);
      expect(errors[0].code).toBe('SyntaxError');
    });
  });

  describe('Node.js Errors', () => {
    it('should parse Node stack traces', () => {
      const output = 'Error: Something went wrong\n    at Object.<anonymous> (/path/to/file.js:10:15)';
      const errors = ErrorParser.parse(output);
      
      expect(errors.length).toBeGreaterThan(0);
      expect(errors[0].file).toContain('file.js');
      expect(errors[0].line).toBe(10);
      expect(errors[0].code).toBe('Error');
    });
  });

  describe('Rust Errors', () => {
    it('should parse Rust compiler errors', () => {
      const output = 'error[E0433]: failed to resolve\n --> src/main.rs:5:9';
      const errors = ErrorParser.parse(output);
      
      expect(errors.length).toBeGreaterThan(0);
      expect(errors[0].file).toBe('src/main.rs');
      expect(errors[0].line).toBe(5);
      expect(errors[0].code).toBe('E0433');
    });
  });

  describe('Generic Errors', () => {
    it('should parse generic ERROR logs', () => {
      const output = 'ERROR: Configuration failed';
      const errors = ErrorParser.parse(output);
      
      expect(errors.length).toBeGreaterThan(0);
      expect(errors[0].file).toBe('unknown'); // Generic parser doesn't guess files
      expect(errors[0].severity).toBe('error');
    });
  });
});
