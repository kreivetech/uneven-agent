import { describe, it, expect } from '@jest/globals'
import { NextJSStrategy } from '../src/application/development/fix/strategies/frameworks/nextjs.js'
import { NestJSStrategy } from '../src/application/development/fix/strategies/frameworks/nestjs.js'
import { FastAPIStrategy } from '../src/application/development/fix/strategies/frameworks/fastapi.js'
import { SolidityStrategy } from '../src/application/development/fix/strategies/solidity.js'
import { StrategyRegistry } from '../src/application/development/fix/strategy-registry.js'
import type { ParsedError } from '../src/interfaces/index.js'

describe('Framework Strategies', () => {
  describe('NextJSStrategy', () => {
    it('should handle Next.js client component hook errors', () => {
      const error: ParsedError = {
        type: 'compiler',
        severity: 'error',
        file: 'src/components/Home.tsx',
        line: 4,
        column: 1,
        message: 'useState only works in a Client Component. Add the "use client" directive.',
        code: 'NEXT_JS_CLIENT_ERROR',
        context: ["import { useState } from 'react'", "export default function Home() {", "  const [x] = useState(0)"],
        fullOutput: '',
      }

      expect(NextJSStrategy.canHandle(error)).toBe(true)
      const suggestion = NextJSStrategy.suggest(error)
      expect(suggestion).not.toBeNull()
      expect(suggestion?.explanation).toContain('use client')
      expect(suggestion?.confidence).toBe(0.95)
      expect(suggestion?.afterCode).toContain('"use client";')
    })

    it('should handle Next.js 15 page paramsPromise warning', () => {
      const error: ParsedError = {
        type: 'compiler',
        severity: 'error',
        file: 'src/app/posts/[id]/page.tsx',
        line: 2,
        column: 1,
        message: 'property does not exist on type Promise for params',
        code: 'TS2339',
        context: ['function Page({ params }) {', '  return <div>{params.id}</div>', '}'],
        fullOutput: '',
      }

      expect(NextJSStrategy.canHandle(error)).toBe(true)
      const suggestion = NextJSStrategy.suggest(error)
      expect(suggestion).not.toBeNull()
      expect(suggestion?.confidence).toBe(0.4)
    })
  })

  describe('NestJSStrategy', () => {
    it('should handle NestJS circular dependency errors', () => {
      const error: ParsedError = {
        type: 'compiler',
        severity: 'error',
        file: 'src/modules/user.service.ts',
        line: 10,
        column: 5,
        message: 'Nest cannot resolve dependency. Circular dependency detected.',
        code: 'NEST_CIRCULAR',
        context: ['@Injectable()', 'export class UserService {', '  constructor(private auth: AuthService) {}', '}'],
        fullOutput: '',
      }

      expect(NestJSStrategy.canHandle(error)).toBe(true)
      const suggestion = NestJSStrategy.suggest(error)
      expect(suggestion).not.toBeNull()
      expect(suggestion?.explanation).toContain('Circular dependency')
      expect(suggestion?.confidence).toBe(0.85)
    })

    it('should handle NestJS missing @Injectable decorator', () => {
      const error: ParsedError = {
        type: 'compiler',
        severity: 'error',
        file: 'src/modules/auth.service.ts',
        line: 2,
        column: 1,
        message: 'auth.service is not a valid provider. Injectable decorator missing.',
        code: 'NEST_INJECTABLE',
        context: ['export class AuthService {}'],
        fullOutput: '',
      }

      expect(NestJSStrategy.canHandle(error)).toBe(true)
      const suggestion = NestJSStrategy.suggest(error)
      expect(suggestion).not.toBeNull()
      expect(suggestion?.confidence).toBe(0.85)
    })
  })

  describe('FastAPIStrategy', () => {
    it('should handle FastAPI route parameter mismatch', () => {
      const error: ParsedError = {
        type: 'compiler',
        severity: 'error',
        file: 'main.py',
        line: 12,
        column: 1,
        message: "Path parameter 'user_id' not defined in function signature",
        code: 'FASTAPI_PARAM_MISMATCH',
        context: ['@app.get("/users/{user_id}")', 'def get_user():', '    pass'],
        fullOutput: '',
      }

      expect(FastAPIStrategy.canHandle(error)).toBe(true)
      const suggestion = FastAPIStrategy.suggest(error)
      expect(suggestion).not.toBeNull()
      expect(suggestion?.confidence).toBe(0.85)
      expect(suggestion?.explanation).toContain('user_id')
    })
  })

  describe('SolidityStrategy', () => {
    it('should handle missing SPDX license identifier', () => {
      const error: ParsedError = {
        type: 'compiler',
        severity: 'warning',
        file: 'contracts/Token.sol',
        line: 1,
        column: 1,
        message: 'SPDX license identifier not provided in source file. Before publishing...',
        code: 'SOLC_SPDX_WARNING',
        context: ['contract Token {', '    string public name = "Token";', '}'],
        fullOutput: '',
      }

      expect(SolidityStrategy.canHandle(error)).toBe(true)
      const suggestion = SolidityStrategy.suggest(error)
      expect(suggestion).not.toBeNull()
      expect(suggestion?.confidence).toBe(0.95)
      expect(suggestion?.explanation).toContain('SPDX license')
      expect(suggestion?.afterCode).toContain('SPDX-License-Identifier')
    })
  })

  describe('StrategyRegistry Integration', () => {
    it('should route NestJS error to NestJSStrategy first', () => {
      const error: ParsedError = {
        type: 'compiler',
        severity: 'error',
        file: 'src/modules/user.service.ts',
        line: 10,
        column: 5,
        message: 'Nest cannot resolve dependency. Circular dependency detected.',
        code: 'NEST_CIRCULAR',
        context: ['@Injectable()', 'export class UserService {', '  constructor(private auth: AuthService) {}', '}'],
        fullOutput: '',
      }

      const suggestion = StrategyRegistry.findHeuristicFix(error)
      expect(suggestion).not.toBeNull()
      expect(suggestion?.explanation).toContain('NestJS')
    })

    it('should route Solidity error to SolidityStrategy', () => {
      const error: ParsedError = {
        type: 'compiler',
        severity: 'warning',
        file: 'contracts/Store.sol',
        line: 1,
        column: 1,
        message: 'SPDX license identifier not provided in source file.',
        code: 'SOLC_SPDX_WARNING',
        context: ['contract Store {}'],
        fullOutput: '',
      }

      const suggestion = StrategyRegistry.findHeuristicFix(error)
      expect(suggestion).not.toBeNull()
      expect(suggestion?.explanation).toContain('Solidity')
    })
  })
})
