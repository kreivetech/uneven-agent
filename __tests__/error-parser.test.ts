import { ErrorParser } from '../src/infrastructure/index.js'

describe('ErrorParser', () => {
  describe('TypeScript errors', () => {
    it('parses TS2339 property does not exist', () => {
      const out = `src/core/engine.ts(42,5): error TS2339: Property 'foo' does not exist on type 'Bar'`
      const errors = ErrorParser.parse(out)
      expect(errors).toHaveLength(1)
      expect(errors[0].code).toBe('TS2339')
      expect(errors[0].file).toBe('src/core/engine.ts')
      expect(errors[0].line).toBe(42)
      expect(errors[0].column).toBe(5)
      expect(errors[0].type).toBe('compiler')
    })

    it('parses multiple TS errors', () => {
      const out = [
        `src/a.ts(1,1): error TS2322: Type 'string' is not assignable`,
        `src/b.ts(10,3): error TS2345: Argument of type 'number'`,
      ].join('\n')
      const errors = ErrorParser.parse(out)
      expect(errors.length).toBeGreaterThanOrEqual(2)
    })
  })

  describe('Go errors', () => {
    it('parses undefined variable', () => {
      const out = `./main.go:10:5: undefined: myFunc`
      const errors = ErrorParser.parse(out)
      expect(errors[0].code).toBe('GO_UNDEF')
      expect(errors[0].file).toBe('./main.go')
      expect(errors[0].line).toBe(10)
    })

    it('parses syntax error', () => {
      const out = `./main.go:15:1: syntax error: unexpected }`
      const errors = ErrorParser.parse(out)
      expect(errors[0].code).toBe('GO_SYNTAX')
    })
  })

  describe('Java errors', () => {
    it('parses javac cannot find symbol', () => {
      const out = `Main.java:10: error: cannot find symbol`
      const errors = ErrorParser.parse(out)
      expect(errors[0].code).toBe('JAVA_UNDEF')
      expect(errors[0].file).toBe('Main.java')
    })

    it('parses NullPointerException with stack trace', () => {
      const out = [
        `Exception in thread "main" java.lang.NullPointerException`,
        `    at Main.main(Main.java:42)`,
      ].join('\n')
      const errors = ErrorParser.parse(out)
      const npe = errors.find((e: any) => e.code === 'NullPointerException')
      expect(npe).toBeDefined()
      expect(npe!.line).toBe(42)
    })
  })

  describe('PHP errors', () => {
    it('parses fatal error', () => {
      const out = `PHP Fatal error:  Call to undefined function foo() in /app/app.php on line 10`
      const errors = ErrorParser.parse(out)
      expect(errors[0].code).toBe('PHP_UNDEF_FUNC')
      expect(errors[0].severity).toBe('error')
    })

    it('parses parse error', () => {
      const out = `PHP Parse error:  syntax error, unexpected '}' in /app/app.php on line 20`
      const errors = ErrorParser.parse(out)
      expect(errors[0].code).toBe('PHP_SYNTAX')
      expect(errors[0].type).toBe('compiler')
    })

    it('parses undefined variable warning', () => {
      const out = `PHP Warning:  Undefined variable $name in /app/app.php on line 5`
      const errors = ErrorParser.parse(out)
      expect(errors[0].code).toBe('PHP_UNDEF_VAR')
      expect(errors[0].severity).toBe('warning')
    })
  })

  describe('Ruby errors', () => {
    it('parses NameError', () => {
      const out = `/app/app.rb:10:in \`greet': undefined local variable or method \`name' (NameError)`
      const errors = ErrorParser.parse(out)
      expect(errors[0].code).toBe('NameError')
      expect(errors[0].type).toBe('runtime')
    })

    it('parses syntax error', () => {
      const out = `/app/app.rb:20: syntax error, unexpected end-of-input`
      const errors = ErrorParser.parse(out)
      expect(errors[0].code).toBe('SyntaxError')
      expect(errors[0].type).toBe('compiler')
    })

    it('parses NoMethodError on nil', () => {
      const out = `/app/app.rb:5:in \`send_msg': undefined method \`send' for nil (NoMethodError)`
      const errors = ErrorParser.parse(out)
      expect(errors[0].code).toBe('NoMethodError')
    })
  })

  describe('Python errors', () => {
    it('parses file/line/error format', () => {
      // Real Python traceback: File frame → executing code line → exception.
      // The parser reads lines[i+2] (skipping the code line at i+1) for the
      // exception class, so all three lines are required.
      const out = [
        `  File "script.py", line 10, in <module>`,
        `    x = undefined_var`,
        `NameError: name 'x' is not defined`,
      ].join('\n')
      const errors = ErrorParser.parse(out)
      expect(errors.length).toBeGreaterThanOrEqual(1)
      const pyErr = errors.find((e: any) => e.file === 'script.py')
      expect(pyErr).toBeDefined()
      expect(pyErr!.line).toBe(10)
    })
  })

  describe('Node.js errors', () => {
    it('parses TypeError with stack trace', () => {
      const out = [
        `TypeError: Cannot read properties of undefined (reading 'id')`,
        `    at getUser (/app/src/user.js:25:10)`,
        `    at process.processTicksAndRejections (node:internal/process/task_queues:95:5)`,
      ].join('\n')
      const errors = ErrorParser.parse(out)
      const err = errors.find((e: any) => e.code === 'TypeError')
      expect(err).toBeDefined()
      expect(err!.type).toBe('runtime')
      expect(err!.severity).toBe('error')
      expect(err!.file).toContain('user.js')
      expect(err!.line).toBe(25)
    })

    it('parses RangeError', () => {
      const out = [
        `RangeError: Maximum call stack size exceeded`,
        `    at recurse (/app/src/loop.js:5:3)`,
      ].join('\n')
      const errors = ErrorParser.parse(out)
      expect(errors.find((e: any) => e.code === 'RangeError')).toBeDefined()
    })

    it('parses error with parenthesised absolute path frame', () => {
      const out = [
        `TypeError: bad thing`,
        `    at myFn (/app/src/index.js:10:5)`,
        `    at process.processTicksAndRejections (node:internal/process/task_queues:95:5)`,
      ].join('\n')
      const errors = ErrorParser.parse(out)
      const err = errors.find((e: any) => e.code === 'TypeError')
      expect(err?.file).toContain('/app/src/index.js')
      expect(err?.line).toBe(10)
    })

    it('returns empty for plain text without stack', () => {
      const out = `no errors here, just a regular log line`
      const errors = ErrorParser.parse(out)
      expect(errors.find((e: any) => e.code === 'TypeError')).toBeUndefined()
    })
  })

  describe('Web bundler errors', () => {
    it('parses Vite [vite] error with File: annotation', () => {
      const out = [
        `[vite] error: Failed to transform`,
        `  File: src/App.tsx:12:3`,
      ].join('\n')
      const errors = ErrorParser.parse(out)
      const err = errors.find((e: any) => e.code === 'TSX_ERR')
      expect(err).toBeDefined()
      expect(err!.file).toContain('App.tsx')
      expect(err!.line).toBe(12)
    })

    it('parses Webpack Syntax error with parentheses format', () => {
      const out = `Syntax error: src/index.js (10:5)`
      const errors = ErrorParser.parse(out)
      const err = errors.find((e: any) => e.code === 'JS_ERR')
      expect(err).toBeDefined()
      expect(err!.line).toBe(10)
    })

    it('parses esbuild [ERROR] with file reference on next line', () => {
      const out = [
        `✘ [ERROR] Cannot resolve "missing-module"`,
        `    src/main.ts:5:20:`,
      ].join('\n')
      const errors = ErrorParser.parse(out)
      const err = errors.find((e: any) => e.code === 'TS_ERR')
      expect(err).toBeDefined()
      expect(err!.file).toContain('main.ts')
    })
  })

  describe('COBOL errors', () => {
    it('parses COBOL compiler error', () => {
      const out = `program.cbl:42: error: UNDEFINED-NAME 'FOO-FIELD'`
      const errors = ErrorParser.parse(out)
      const err = errors.find((e: any) => e.code === 'COBOL_ERR')
      expect(err).toBeDefined()
      expect(err!.file).toBe('program.cbl')
      expect(err!.line).toBe(42)
      expect(err!.type).toBe('compiler')
    })

    it('parses COBOL warning', () => {
      const out = `module.cob:10: warning: implicit numeric conversion`
      const errors = ErrorParser.parse(out)
      const err = errors.find((e: any) => e.code === 'COBOL_ERR')
      expect(err?.severity).toBe('warning')
    })
  })

  describe('Assembly errors', () => {
    it('parses NASM error', () => {
      const out = `main.asm:15: error: symbol 'start' undefined`
      const errors = ErrorParser.parse(out)
      const err = errors.find((e: any) => e.code === 'ASM_ERR')
      expect(err).toBeDefined()
      expect(err!.file).toBe('main.asm')
      expect(err!.line).toBe(15)
    })

    it('parses .s assembly error', () => {
      const out = `boot.s:8: fatal: unrecognized opcode`
      const errors = ErrorParser.parse(out)
      expect(errors.find((e: any) => e.code === 'ASM_ERR')).toBeDefined()
    })
  })

  describe('Generic errors', () => {
    it('parses ERROR: prefix', () => {
      const out = `ERROR: could not connect to database`
      const errors = ErrorParser.parse(out)
      const err = errors.find((e: any) => e.code === 'ERROR')
      expect(err).toBeDefined()
      expect(err!.severity).toBe('error')
      expect(err!.message).toContain('could not connect')
    })

    it('parses FATAL: prefix', () => {
      const out = `FATAL: out of memory`
      const errors = ErrorParser.parse(out)
      expect(errors.find((e: any) => e.code === 'FATAL')).toBeDefined()
    })

    it('parses WARN: prefix as warning severity', () => {
      const out = `WARN: deprecated API usage`
      const errors = ErrorParser.parse(out)
      const err = errors.find((e: any) => e.code === 'WARN')
      expect(err?.severity).toBe('warning')
    })
  })
})
