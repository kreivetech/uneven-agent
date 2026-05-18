import { describe, it, expect } from '@jest/globals'
import { NuxtJSStrategy } from '../src/application/development/fix/strategies/frameworks/nuxt.js'
import { ExpressJSStrategy } from '../src/application/development/fix/strategies/frameworks/express.js'
import { ActixWebStrategy } from '../src/application/development/fix/strategies/frameworks/actixweb.js'
import { DjangoStrategy } from '../src/application/development/fix/strategies/frameworks/django.js'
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

  describe('NuxtJSStrategy', () => {
    it('should handle Nuxt SSR hydration mismatch errors', () => {
      const error: ParsedError = {
        type: 'compiler',
        severity: 'error',
        file: 'pages/index.vue',
        line: 5,
        column: 1,
        message: 'Hydration node mismatch: server rendered div but client rendered span',
        code: 'NUXT_HYDRATION_MISMATCH',
        context: ['<div>', '  <span>Hello</span>', '</div>'],
        fullOutput: '',
      }

      expect(NuxtJSStrategy.canHandle(error)).toBe(true)
      const suggestion = NuxtJSStrategy.suggest(error)
      expect(suggestion).not.toBeNull()
      expect(suggestion?.confidence).toBe(0.85)
      expect(suggestion?.explanation).toContain('SSR Hydration mismatch')
      expect(suggestion?.afterCode).toContain('<ClientOnly>')
    })

    it('should handle Nuxt auto-import missing errors', () => {
      const error: ParsedError = {
        type: 'compiler',
        severity: 'error',
        file: 'components/Header.vue',
        line: 12,
        column: 5,
        message: "cannot find name 'useRuntimeConfig'",
        code: 'TS2304',
        context: ['const config = useRuntimeConfig()'],
        fullOutput: '',
      }

      expect(NuxtJSStrategy.canHandle(error)).toBe(true)
      const suggestion = NuxtJSStrategy.suggest(error)
      expect(suggestion).not.toBeNull()
      expect(suggestion?.confidence).toBe(0.85)
      expect(suggestion?.afterCode).toContain("import { useRuntimeConfig } from '#app'")
    })
  })

  describe('ExpressJSStrategy', () => {
    it('should handle Express headers already sent errors', () => {
      const error: ParsedError = {
        type: 'compiler',
        severity: 'error',
        file: 'src/controllers/user.ts',
        line: 20,
        column: 3,
        message: 'Cannot set headers after they are sent to the client',
        code: 'ERR_HTTP_HEADERS_SENT',
        context: ['res.json(user)', 'res.send("done")'],
        fullOutput: '',
      }

      expect(ExpressJSStrategy.canHandle(error)).toBe(true)
      const suggestion = ExpressJSStrategy.suggest(error)
      expect(suggestion).not.toBeNull()
      expect(suggestion?.confidence).toBe(0.85)
      expect(suggestion?.afterCode).toContain('return res.json(user)')
    })

    it('should handle Express incorrect error middleware signature errors', () => {
      const error: ParsedError = {
        type: 'compiler',
        severity: 'error',
        file: 'src/app.ts',
        line: 45,
        column: 1,
        message: 'Express: Incorrect error middleware signature',
        code: 'EXPRESS_ERR_MIDDLEWARE',
        context: ['(req, res) => {', '  res.status(500).send("Error")', '}'],
        fullOutput: '',
      }

      expect(ExpressJSStrategy.canHandle(error)).toBe(true)
      const suggestion = ExpressJSStrategy.suggest(error)
      expect(suggestion).not.toBeNull()
      expect(suggestion?.confidence).toBe(0.90)
      expect(suggestion?.afterCode).toContain('(err: any, req: any, res: any, next: any)')
    })
  })

  describe('ActixWebStrategy', () => {
    it('should handle Actix-web Responder trait bound not satisfied errors', () => {
      const error: ParsedError = {
        type: 'compiler',
        severity: 'error',
        file: 'src/main.rs',
        line: 15,
        column: 5,
        message: 'the trait bound `Responder` is not implemented for `User`',
        code: 'E0277',
        context: ['User { id: 1 }'],
        fullOutput: '',
      }

      expect(ActixWebStrategy.canHandle(error)).toBe(true)
      const suggestion = ActixWebStrategy.suggest(error)
      expect(suggestion).not.toBeNull()
      expect(suggestion?.confidence).toBe(0.80)
      expect(suggestion?.explanation).toContain('Responder trait')
      expect(suggestion?.afterCode).toContain('impl Responder')
    })

    it('should handle Actix-web extractor signature mismatch errors', () => {
      const error: ParsedError = {
        type: 'compiler',
        severity: 'error',
        file: 'src/routes.rs',
        line: 8,
        column: 1,
        message: 'extractor error web::Json',
        code: 'ACTIX_EXTRACTOR_ERROR',
        context: ['payload: Payload'],
        fullOutput: '',
      }

      expect(ActixWebStrategy.canHandle(error)).toBe(true)
      const suggestion = ActixWebStrategy.suggest(error)
      expect(suggestion).not.toBeNull()
      expect(suggestion?.confidence).toBe(0.80)
      expect(suggestion?.afterCode).toContain('web::Path')
    })
  })

  describe('DjangoStrategy', () => {
    it('should handle Django NoReverseMatch errors', () => {
      const error: ParsedError = {
        type: 'compiler',
        severity: 'error',
        file: 'views.py',
        line: 30,
        column: 5,
        message: "NoReverseMatch: Reverse for 'user-detail' with arguments '()' and keyword arguments '{}' not found.",
        code: 'DJANGO_NO_REVERSE_MATCH',
        context: ["reverse('user-detail')"],
        fullOutput: '',
      }

      expect(DjangoStrategy.canHandle(error)).toBe(true)
      const suggestion = DjangoStrategy.suggest(error)
      expect(suggestion).not.toBeNull()
      expect(suggestion?.confidence).toBe(0.80)
      expect(suggestion?.explanation).toContain('Reverse URL matching failed')
      expect(suggestion?.afterCode).toContain("reverse('user-detail', args=[id])")
    })

    it('should handle Django CSRF verification errors', () => {
      const error: ParsedError = {
        type: 'compiler',
        severity: 'error',
        file: 'views.py',
        line: 12,
        column: 1,
        message: 'Forbidden (CSRF cookie not set.): /api/v1/users/',
        code: 'DJANGO_CSRF_ERROR',
        context: ['def create_user(request):'],
        fullOutput: '',
      }

      expect(DjangoStrategy.canHandle(error)).toBe(true)
      const suggestion = DjangoStrategy.suggest(error)
      expect(suggestion).not.toBeNull()
      expect(suggestion?.confidence).toBe(0.85)
      expect(suggestion?.afterCode).toContain('@csrf_exempt')
    })
  })

  describe('StrategyRegistry Integration', () => {
    it('should route NuxtJS error to NuxtJSStrategy first', () => {
      const error: ParsedError = {
        type: 'compiler',
        severity: 'error',
        file: 'pages/about.vue',
        line: 10,
        column: 1,
        message: 'Hydration node mismatch',
        code: 'NUXT_HYDRATION_MISMATCH',
        context: ['<div>'],
        fullOutput: '',
      }

      const suggestion = StrategyRegistry.findHeuristicFix(error)
      expect(suggestion).not.toBeNull()
      expect(suggestion?.explanation).toContain('Nuxt')
    })

    it('should route ExpressJS error to ExpressJSStrategy first', () => {
      const error: ParsedError = {
        type: 'compiler',
        severity: 'error',
        file: 'src/app.ts',
        line: 10,
        column: 1,
        message: 'Cannot set headers after they are sent',
        code: 'ERR_HTTP_HEADERS_SENT',
        context: ['res.send()'],
        fullOutput: '',
      }

      const suggestion = StrategyRegistry.findHeuristicFix(error)
      expect(suggestion).not.toBeNull()
      expect(suggestion?.explanation).toContain('Express')
    })

    it('should route ActixWeb error to ActixWebStrategy first', () => {
      const error: ParsedError = {
        type: 'compiler',
        severity: 'error',
        file: 'src/main.rs',
        line: 10,
        column: 1,
        message: 'the trait bound `Responder` is not implemented',
        code: 'E0277',
        context: ['()'],
        fullOutput: '',
      }

      const suggestion = StrategyRegistry.findHeuristicFix(error)
      expect(suggestion).not.toBeNull()
      expect(suggestion?.explanation).toContain('Actix-web')
    })

    it('should route Django error to DjangoStrategy first', () => {
      const error: ParsedError = {
        type: 'compiler',
        severity: 'error',
        file: 'views.py',
        line: 10,
        column: 1,
        message: 'NoReverseMatch: Reverse for index not found',
        code: 'DJANGO_NO_REVERSE_MATCH',
        context: ['reverse("index")'],
        fullOutput: '',
      }

      const suggestion = StrategyRegistry.findHeuristicFix(error)
      expect(suggestion).not.toBeNull()
      expect(suggestion?.explanation).toContain('Django')
    })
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
