import chalk from 'chalk'
import ora from 'ora'
import * as fs from 'fs/promises'
import * as path from 'path'
import * as readline from 'readline/promises'
import { 
  DataAnalyst, 
  isSafeQuery, 
  ExcelExporter, 
  DashboardGenerator, 
  ReportPackager, 
  AnalystJobManager 
} from '../../../application/index.js'
import { Logger, acquireLock, loadConfig, FileWatcher } from '../../../infrastructure/index.js'
import type { QueryResult } from '../../../interfaces/index.js'
import { AnalyzeOptions } from './types.js'
import { printHeader, printSchema, printSQLBox, printPreview } from './ui.js'
import { promptTableSelection } from './prompts.js'
import { runBatchDashboard } from './batch.js'
import { handleCommandError } from '../../errors.js'
import { totalTokensUsed, resetTotalTokensUsed } from '../../../application/analysis/data-analyst/query-gen.js'

export async function analyzeCommand(options: AnalyzeOptions = {}): Promise<void> {
  resetTotalTokensUsed()
  try {
    const { license, findProjectRoot } = await import('../../../infrastructure/index.js')
    const root = await findProjectRoot()
    const config = await loadConfig(undefined, root, 'analyze')
    const { initNativeEngine, isNativeAvailable } = await import('../../../infrastructure/index.js')
    
    if (isNativeAvailable()) {
      await initNativeEngine(config)
    }
    
    const dbUrl = options.db ?? config.knowledge?.db?.url ?? process.env.DATABASE_URL ?? process.env.UNEVEN_DB_URL
    
    const logPath = path.resolve(root, '.uneven/logs/analyze.log.md')
    const logger = new Logger(logPath)
    
    await license.requirePro()
    const jobManager = new AnalystJobManager(logger)

    if (options.clearCache) {
      const count = await jobManager.clearCache()
      console.log(chalk.green(`\n  ✓ Analyst cache cleared (${count} files removed)`))
      return
    }

    if (!dbUrl) {
      console.log(chalk.red('\n  ✗ No database URL provided.'))
      console.log(chalk.dim('  Use: uneven-ai analyze --db <url>'))
      console.log(chalk.dim('  Or:  export DATABASE_URL=<url>'))
      process.exit(1)
    }

    const sessionId = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
    const reportDir = path.join(process.cwd(), 'uneven-reports', 'analysis', sessionId)
    await fs.mkdir(reportDir, { recursive: true })

    if (options.provider) config.brain.provider = options.provider as any
    if (options.model) config.brain.model = options.model

    const analyst = new DataAnalyst(logger, config)
    const exporter = new ExcelExporter()
    const dashGen = new DashboardGenerator()
    const packager = new ReportPackager()
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout })
    const sessionResults: Array<{ result: QueryResult; label: string }> = []
    let releaseLock = await acquireLock('analyze', root)
    let pendingIndex = false
    const fw = new FileWatcher({ paths: [path.join(root, 'uneven.config.ts')] }, logger)
    fw.on('change', () => {
      pendingIndex = true
      console.log(chalk.yellow('\n  [Config] uneven.config.ts modificado. O index será atualizado após a consulta atual.'))
    })
    await fw.start()
    let analystDisconnected = false

    try {
      // Automated flow if prompt is provided
      if (options.prompt) {
        console.log(chalk.hex('#a8c8ff')(`\n  🚀 Automated Analysis: "${options.prompt}"`))
        const dbType = await analyst.connect(dbUrl)
        console.log(chalk.dim(`  Connected to ${dbType}`))

        await analyst.introspectSchema()
        const generated = await analyst.generateSQL(options.prompt)

        if (generated.cannotGenerate) {
          console.log(chalk.red(`\n  ✗ Could not generate query: ${generated.explanation}`))
          return
        }

        console.log(chalk.dim('  Executing generated query…'))
        const result = await analyst.executeQuery(generated.sql)

        result.metadata = {
          sql: generated.sql,
          explanation: generated.explanation,
          executiveReport: generated.executiveReport,
          visualSuggestions: generated.visualSuggestions
        }

        const label = options.prompt.slice(0, 40).replace(/\W+/g, '_')
        const reportType = options.report?.toLowerCase() || 'html'

        if (reportType === 'html' || reportType === 'both') {
          const dash = await dashGen.generate(result, { 
            outputDir: reportDir, 
            fileName: `auto-report-${label}.html`,
            theme: options.theme
          })
          console.log(chalk.green(`\n  ✓ Dashboard generated: ${path.relative(process.cwd(), dash.filePath)}`))

          if (options.packageExe) {
            const pkgSpinner = ora('Building Windows executable...').start()
            try {
              const pkg = await packager.package(dash.filePath, { outputDir: reportDir, title: options.prompt })
              pkgSpinner.succeed(chalk.green(`  📦 Windows exe: ${path.relative(process.cwd(), pkg.exePath)}`))
            } catch {
              pkgSpinner.fail(chalk.red('  ✗ Exe build failed'))
            }
          }
        }

        if (reportType === 'excel' || reportType === 'both') {
          const exp = await exporter.exportSingle(result, { 
            outputDir: reportDir, 
            fileName: `auto-report-${label}.xlsx`,
            sheetName: 'Analysis'
          })
          console.log(chalk.green(`  ✓ Excel report saved: ${path.relative(process.cwd(), exp.filePath)}`))
        }

        return
      }

      console.log(chalk.yellow('\n  ⚠  SECURE CONNECTION PROTOCOL'))
      const netConfirm = (await rl.question(chalk.cyan('  Confirm network stability? [Y/n] > '))).trim().toLowerCase()
      if (netConfirm === 'n') return

      printHeader()
      process.stdout.write(chalk.dim('  Establishing initial connection…'))
      const dbType = await analyst.connect(dbUrl)
      process.stdout.write(chalk.green(` connected to ${dbType}\n\n`))

      const allTableNames = await analyst.discoverTableNames()
      process.stdout.write(chalk.hex('#a8c8ff')(` ${allTableNames.length} tables found\n\n`))

      let selectedTables: string[] | undefined
      if (allTableNames.length > 0) {
        selectedTables = await promptTableSelection(rl, allTableNames)
      }

      if (selectedTables && selectedTables.length > 0) {
        const runAuto = (await rl.question(chalk.hex('#a8c8ff')('\n  Generate Auto-Dashboard for selected tables? [y/N] > '))).trim().toLowerCase()
        if (runAuto === 'y') {
          await runBatchDashboard(analyst, jobManager, selectedTables, reportDir, options, dbUrl)
          analystDisconnected = true
          return
        }
      }

      const schema = await analyst.introspectSchema(selectedTables)
      process.stdout.write(chalk.hex('#00ff8c')(` ${schema.length} tables loaded\n\n`))

      printSchema(schema)

      const suggestions = await analyst.suggestAnalyses()
      if (suggestions.length > 0) {
        console.log(chalk.hex('#a8c8ff')('  Suggested analyses:'))
        suggestions.forEach((s, i) => console.log(chalk.dim(`    ${i + 1}. `) + chalk.hex('#e8edf5')(s)))
        console.log('')
      }

      let queryIndex = 0
      while (true) {
        if (pendingIndex) {
          pendingIndex = false
          console.log(chalk.cyan('\n  [Config] Sincronizando novas configurações (executando index)...'))
          releaseLock()
          try {
            const { spawnSync } = await import('child_process')
            const isBunCompiled = process.argv[1]?.startsWith('/$bunfs/')
            spawnSync(process.execPath, isBunCompiled ? ['index'] : [process.argv[1], 'index'], { stdio: 'inherit', env: process.env })
          } catch (err: unknown) {
            const { sanitizeEngineError } = await import('../../../infrastructure/utils/llm-error.js')
            console.log(chalk.red(`\n  ✗ Falha ao sincronizar: ${sanitizeEngineError(err)}\n`))
          } finally {
            releaseLock = await acquireLock('analyze', root)
            console.log(chalk.dim('  Retomando sessão de análise...\n'))
          }
        }

        const userRequest = (await rl.question(chalk.cyan('  > '))).trim()
        if (!userRequest || userRequest.toLowerCase() === 'quit' || userRequest.toLowerCase() === 'q') break
        if (userRequest.toLowerCase() === 'schema') { printSchema(schema); continue }

        const suggestionNum = parseInt(userRequest)
        const effectiveRequest = (!isNaN(suggestionNum) && suggestionNum >= 1 && suggestionNum <= suggestions.length) 
          ? suggestions[suggestionNum - 1] : userRequest

        queryIndex++
        const spinner = setInterval(() => process.stdout.write('.'), 500)
        const generated = await analyst.generateSQL(effectiveRequest).finally(() => clearInterval(spinner))
        process.stdout.write('\n\n')

        if (generated.cannotGenerate) {
          console.log(chalk.yellow(`  ⚠  Could not generate query: ${generated.explanation}\n`))
          continue
        }

        console.log(chalk.bold('  Generated SQL:'))
        printSQLBox(generated.sql)

        let sqlToRun = generated.sql
        const approval = (await rl.question(chalk.yellow('  [A]pprove  [E]dit  [S]kip > '))).trim().toUpperCase()

        if (approval === 'S' || approval === 'SKIP') continue
        if (approval === 'E' || approval === 'EDIT') {
          console.log(chalk.dim('  Paste your SQL (end with a blank line):'))
          const lines: string[] = []
          while (true) {
            const line = await rl.question('')
            if (line.trim() === '') break
            lines.push(line)
          }
          sqlToRun = lines.join('\n').trim()
          if (!sqlToRun) continue
          printSQLBox(sqlToRun)
          const confirm = (await rl.question(chalk.yellow('  Confirm execution? [Y/n] > '))).trim()
          if (confirm.toLowerCase() === 'n') continue
        } else if (approval !== 'A' && approval !== 'APPROVE') continue

        if (!isSafeQuery(sqlToRun)) {
          console.log(chalk.red('\n  🚫 BLOCKED: Only SELECT statements are permitted.\n'))
          continue
        }

        try {
          process.stdout.write(chalk.dim('  Executing…'))
          const result = await analyst.executeQuery(sqlToRun)

          result.metadata = {
            sql: generated.sql,
            explanation: generated.explanation,
            executiveReport: generated.executiveReport,
            visualSuggestions: generated.visualSuggestions
          }
          process.stdout.write(chalk.green(` ${result.rowCount} rows in ${result.durationMs}ms\n\n`))
          if (result.rowCount === 0) continue

          printPreview(result)
          const label = effectiveRequest.slice(0, 40).replace(/\W+/g, '_')
          sessionResults.push({ result, label: `Q${queryIndex} ${label}` })

          const choice = (await rl.question(chalk.hex('#a8c8ff')('\n  [X]Excel  [D]Dashboard  [B]Both  [N]New query  [Q]uit > '))).trim().toUpperCase()
          if (choice === 'Q') break

          if (choice === 'X' || choice === 'B') {
            const exp = await exporter.exportSingle(result, { outputDir: reportDir, fileName: `Q${queryIndex}-${label}.xlsx`, sheetName: `Q${queryIndex}` })
            console.log(chalk.green(`\n  📊 Excel saved: ${path.relative(process.cwd(), exp.filePath)}`))
          }

          if (choice === 'D' || choice === 'B') {
            const stylePrompt = (await rl.question(chalk.hex('#a8c8ff')('\n  [Visual] Como deseja o visual do relatório? (Enter para usar o padrão) > '))).trim()
            
            let finalTheme = options.theme
            if (stylePrompt) {
              const spinner = setInterval(() => process.stdout.write('.'), 500)
              process.stdout.write(chalk.dim('  Extraindo customização visual...'))
              const customStyle = await analyst.extractVisualTheme(stylePrompt, result.columns).finally(() => clearInterval(spinner))
              process.stdout.write('\n')

              if (customStyle) {
                if (!result.metadata.visualSuggestions) {
                  result.metadata.visualSuggestions = { title: customStyle.title || 'Custom Dashboard' }
                }
                if (customStyle.title) result.metadata.visualSuggestions.title = customStyle.title
                if (customStyle.layout) result.metadata.visualSuggestions.layout = customStyle.layout
                if (customStyle.colors) result.metadata.visualSuggestions.colors = customStyle.colors

                if (customStyle.themeMode) {
                  finalTheme = customStyle.themeMode
                }
              }
            }

            const dash = await dashGen.generate(result, { 
              outputDir: reportDir, 
              fileName: `Q${queryIndex}-${label}.html`,
              theme: finalTheme
            })
            console.log(chalk.green(`  🌐 Dashboard saved: ${path.relative(process.cwd(), dash.filePath)}`))

            if (options.packageExe) {
              const pkgSpinner = ora('Building Windows executable...').start()
              try {
                const pkg = await packager.package(dash.filePath, { outputDir: reportDir, title: effectiveRequest })
                pkgSpinner.succeed(chalk.green(`  📦 Windows exe: ${path.relative(process.cwd(), pkg.exePath)} (${pkg.sizeMb}MB)`))
              } catch (err: unknown) {
                if (pkgSpinner.isSpinning) pkgSpinner.stop()
                handleCommandError(err, 'exe build failed')
              }
            }
          }
        } catch (err: unknown) {
          handleCommandError(err, 'Query failed')
        }
      }

      const exportAll = sessionResults.length > 0
        && (await rl.question(chalk.cyan('\n  Export all into one Excel workbook? [Y/n] > '))).trim().toLowerCase() !== 'n'
      if (exportAll) {
        const wb = await exporter.exportMultiple(sessionResults.map(s => ({ result: s.result, sheetName: s.label })), { outputDir: reportDir, fileName: `analysis-session-${sessionId}.xlsx` })
        console.log(chalk.green(`\n  📦 Combined workbook: ${path.relative(process.cwd(), wb.filePath)}`))
      }

    } finally {
      rl.close()
      if (!analystDisconnected) await analyst.disconnect()
      await fw.stop()
      releaseLock()
      if (totalTokensUsed > 0) {
        console.log(chalk.dim(`  [Total tokens used in analysis session: ${totalTokensUsed}]`))
      }
      console.log(chalk.dim('\n  Session ended.\n'))
    }
  } catch (error) {
    handleCommandError(error, 'Analysis failed')
  }
}
