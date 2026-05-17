import { describe, it, expect } from '@jest/globals'
import { NextJSStrategy } from '../src/application/development/fix/strategies/frameworks/nextjs.js'
import { NestJSStrategy } from '../src/application/development/fix/strategies/frameworks/nestjs.js'
import { FastAPIStrategy } from '../src/application/development/fix/strategies/frameworks/fastapi.js'
import { LaravelStrategy } from '../src/application/development/fix/strategies/frameworks/laravel.js'
import { SpringBootStrategy } from '../src/application/development/fix/strategies/frameworks/springboot.js'
import { RailsStrategy } from '../src/application/development/fix/strategies/frameworks/rails.js'
import { GinStrategy } from '../src/application/development/fix/strategies/frameworks/gin.js'
import { AxumStrategy } from '../src/application/development/fix/strategies/frameworks/axum.js'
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

  describe('LaravelStrategy', () => {
    it('should handle Laravel mass assignment exception', () => {
      const error: ParsedError = {
        type: 'compiler',
        severity: 'error',
        file: 'app/Http/Controllers/UserController.php',
        line: 15,
        column: 1,
        message: 'Add [email] to fillable property to allow mass assignment on User Model.',
        code: 'LARAVEL_MASS_ASSIGNMENT',
        context: ['User::create($request->all());'],
        fullOutput: '',
      }

      expect(LaravelStrategy.canHandle(error)).toBe(true)
      const suggestion = LaravelStrategy.suggest(error)
      expect(suggestion).not.toBeNull()
      expect(suggestion?.confidence).toBe(0.9)
      expect(suggestion?.explanation).toContain('Mass assignment')
      expect(suggestion?.afterCode).toContain("protected $fillable = [\n    'email',\n];")
    })

    it('should handle Laravel CSRF token mismatch', () => {
      const error: ParsedError = {
        type: 'compiler',
        severity: 'error',
        file: 'app/Http/Controllers/FormController.php',
        line: 2,
        column: 1,
        message: 'TokenMismatchException in VerifyCsrfToken.php. CSRF token mismatch.',
        code: 'LARAVEL_CSRF_ERROR',
        context: ['<form method="POST" action="/submit">'],
        fullOutput: '',
      }

      expect(LaravelStrategy.canHandle(error)).toBe(true)
      const suggestion = LaravelStrategy.suggest(error)
      expect(suggestion).not.toBeNull()
      expect(suggestion?.confidence).toBe(0.85)
      expect(suggestion?.afterCode).toContain('@csrf')
    })
  })

  describe('SpringBootStrategy', () => {
    it('should handle Spring Boot missing bean stereotype', () => {
      const error: ParsedError = {
        type: 'compiler',
        severity: 'error',
        file: 'src/main/java/com/app/controller/UserController.java',
        line: 8,
        column: 5,
        message: 'NoSuchBeanDefinitionException: No qualifying bean of type com.app.service.UserService available',
        code: 'SPRING_NO_SUCH_BEAN',
        context: ['@Autowired', 'private UserService userService;'],
        fullOutput: '',
      }

      expect(SpringBootStrategy.canHandle(error)).toBe(true)
      const suggestion = SpringBootStrategy.suggest(error)
      expect(suggestion).not.toBeNull()
      expect(suggestion?.confidence).toBe(0.85)
      expect(suggestion?.explanation).toContain('Application Context')
      expect(suggestion?.afterCode).toContain('@Service')
    })
  })

  describe('RailsStrategy', () => {
    it('should handle Rails ParameterMissing strong parameter error', () => {
      const error: ParsedError = {
        type: 'compiler',
        severity: 'error',
        file: 'app/controllers/users_controller.rb',
        line: 12,
        column: 5,
        message: 'ActionController::ParameterMissing: param is missing or the value is empty: user',
        code: 'RAILS_PARAM_MISSING',
        context: ['params.require(:user).permit(:name, :email)'],
        fullOutput: '',
      }

      expect(RailsStrategy.canHandle(error)).toBe(true)
      const suggestion = RailsStrategy.suggest(error)
      expect(suggestion).not.toBeNull()
      expect(suggestion?.confidence).toBe(0.85)
      expect(suggestion?.explanation).toContain('Strong Parameters')
    })
  })

  describe('GinStrategy', () => {
    it('should handle Gin ShouldBindJSON non-pointer error', () => {
      const error: ParsedError = {
        type: 'compiler',
        severity: 'error',
        file: 'handlers/user.go',
        line: 10,
        column: 5,
        message: 'ShouldBindJSON requires a pointer to bind request body.',
        code: 'GIN_BIND_NON_POINTER',
        context: ['if err := c.ShouldBindJSON(req); err != nil {'],
        fullOutput: '',
      }

      expect(GinStrategy.canHandle(error)).toBe(true)
      const suggestion = GinStrategy.suggest(error)
      expect(suggestion).not.toBeNull()
      expect(suggestion?.confidence).toBe(0.85)
      expect(suggestion?.explanation).toContain('pointer to write')
      expect(suggestion?.afterCode).toContain('&req')
    })
  })

  describe('AxumStrategy', () => {
    it('should handle Axum extractor ordering constraint', () => {
      const error: ParsedError = {
        type: 'compiler',
        severity: 'error',
        file: 'src/routes.rs',
        line: 12,
        column: 1,
        message: 'State extractor cannot be used after request body extractor in axum.',
        code: 'AXUM_EXTRACTOR_ORDER',
        context: ['async fn handler(Json(payload): Json<Payload>, State(state): State<AppState>)'],
        fullOutput: '',
      }

      expect(AxumStrategy.canHandle(error)).toBe(true)
      const suggestion = AxumStrategy.suggest(error)
      expect(suggestion).not.toBeNull()
      expect(suggestion?.confidence).toBe(0.85)
      expect(suggestion?.explanation).toContain('incorrect order')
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

    it('should route Laravel error to LaravelStrategy', () => {
      const error: ParsedError = {
        type: 'compiler',
        severity: 'error',
        file: 'app/Http/Controllers/UserController.php',
        line: 10,
        column: 1,
        message: 'MassAssignmentException: Add [name] to fillable property to allow mass assignment',
        code: 'LARAVEL_MASS_ASSIGNMENT',
        context: ['User::create(...)'],
        fullOutput: '',
      }

      const suggestion = StrategyRegistry.findHeuristicFix(error)
      expect(suggestion).not.toBeNull()
      expect(suggestion?.explanation).toContain('Laravel')
    })

    it('should route Spring Boot error to SpringBootStrategy', () => {
      const error: ParsedError = {
        type: 'compiler',
        severity: 'error',
        file: 'src/main/java/com/app/Application.java',
        line: 10,
        column: 1,
        message: 'NoSuchBeanDefinitionException: No qualifying bean of type UserService available',
        code: 'SPRING_NO_SUCH_BEAN',
        context: ['@Autowired UserService service;'],
        fullOutput: '',
      }

      const suggestion = StrategyRegistry.findHeuristicFix(error)
      expect(suggestion).not.toBeNull()
      expect(suggestion?.explanation).toContain('Spring Boot')
    })
  })
})
