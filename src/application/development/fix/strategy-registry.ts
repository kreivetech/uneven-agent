import type { FixStrategy, FixSuggestion, ParsedError } from '../../../interfaces/index.js'
import { NuxtJSStrategy } from './strategies/frameworks/nuxt.js'
import { ExpressJSStrategy } from './strategies/frameworks/express.js'
import { ActixWebStrategy } from './strategies/frameworks/actixweb.js'
import { DjangoStrategy } from './strategies/frameworks/django.js'
import { NextJSStrategy } from './strategies/frameworks/nextjs.js'
import { NestJSStrategy } from './strategies/frameworks/nestjs.js'
import { FastAPIStrategy } from './strategies/frameworks/fastapi.js'
import { LaravelStrategy } from './strategies/frameworks/laravel.js'
import { SpringBootStrategy } from './strategies/frameworks/springboot.js'
import { RailsStrategy } from './strategies/frameworks/rails.js'
import { GinStrategy } from './strategies/frameworks/gin.js'
import { AxumStrategy } from './strategies/frameworks/axum.js'
import { JavaScriptStrategy } from './strategies/javascript.js'
import { COBOLStrategy } from './strategies/cobol.js'
import { AssemblyStrategy } from './strategies/assembly.js'
import { SolidityStrategy } from './strategies/solidity.js'
import { TypeScriptStrategy } from './strategies/typescript.js'
import { RustStrategy } from './strategies/rust.js'
import { GoStrategy } from './strategies/go.js'
import { JavaStrategy } from './strategies/java.js'
import { PHPStrategy } from './strategies/php.js'
import { RubyStrategy } from './strategies/ruby.js'
import { PythonStrategy } from './strategies/python.js'
import { NodeStrategy } from './strategies/node.js'
import { MarkupStrategy } from './strategies/markup.js'
import { LegacyStrategy } from './strategies/legacy.js'
import { RuntimeStrategy } from './strategies/runtime.js'
import { LinterStrategy } from './strategies/linter.js'

/**
 * Strategy Registry — Manages the collection of heuristic fixing strategies.
 * Refactored to follow the Strategy Pattern for polymorphic error handling.
 */
export class StrategyRegistry {
  private static strategies: FixStrategy[] = [
    NuxtJSStrategy,
    ExpressJSStrategy,
    ActixWebStrategy,
    DjangoStrategy,
    NextJSStrategy,
    NestJSStrategy,
    FastAPIStrategy,
    LaravelStrategy,
    SpringBootStrategy,
    RailsStrategy,
    GinStrategy,
    AxumStrategy,
    JavaScriptStrategy,
    COBOLStrategy,
    AssemblyStrategy,
    SolidityStrategy,
    TypeScriptStrategy,
    RustStrategy,
    GoStrategy,
    JavaStrategy,
    PHPStrategy,
    RubyStrategy,
    PythonStrategy,
    NodeStrategy,
    MarkupStrategy,
    LegacyStrategy,
    RuntimeStrategy,
    LinterStrategy
  ]

  /**
   * Finds the best heuristic fix suggestion for the given error.
   * Returns the first successful match from the prioritized strategies.
   */
  static findHeuristicFix(error: ParsedError): FixSuggestion | null {
    for (const strategy of this.strategies) {
      if (strategy.canHandle(error)) {
        const suggestion = strategy.suggest(error)
        if (suggestion) return suggestion
      }
    }
    return null
  }
}
