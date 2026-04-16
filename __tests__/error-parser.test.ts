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
})
