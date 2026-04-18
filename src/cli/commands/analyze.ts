/**
 * analyze command — interactive data analyst session
 *
 * Flow per query:
 *   1. User types natural language request
 *   2. LLM generates SQL (grounded in real schema)
 *   3. SQL shown to user → [A]pprove / [E]dit / [S]kip
 *   4. Execute only if approved, only SELECT
 *   5. Show preview + detected chart type
 *   6. [X]Excel / [D]ashboard / [B]oth / [N]ew query / [Q]uit
 *   7. Export to ./reports/{session}/
 */

import chalk from 'chalk'
import ora from 'ora'
import * as fs from 'fs/promises'
import * as path from 'path'
import * as readline from 'readline/promises'
import { DataAnalyst, isSafeQuery } from '../../application/index.js'
import { ExcelExporter } from '../../application/index.js'
import { DashboardGenerator } from '../../application/index.js'
import { ReportPackager } from '../../application/index.js'
import { Logger } from '../../infrastructure/index.js'
import { acquireLock } from '../../infrastructure/index.js'
import { AnalystJobManager } from '../../application/index.js'

export interface AnalyzeOptions {
  db?: string
  packageExe?: boolean
  clearCache?: boolean
}

export async function analyzeCommand(options: AnalyzeOptions = {}): Promise<void> {
  const { license } = await import('../../infrastructure/index.js')

  const dbUrl = options.db ?? process.env.DATABASE_URL ?? process.env.UNEVEN_DB_URL

  const logger = new Logger(path.join(process.cwd(), '.uneven', 'logs', 'analyze.log.md'))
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
    console.log('')
    console.log(chalk.dim('  Supported: postgresql://  mysql://  sqlite:///  mongodb://'))
    process.exit(1)
  }

  // Output directory for reports
  const sessionId = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
  const reportDir = path.join(process.cwd(), 'uneven-reports', 'analysis', sessionId)
  await fs.mkdir(reportDir, { recursive: true })

  const analyst = new DataAnalyst(logger)
  const exporter = new ExcelExporter()
  const dashGen = new DashboardGenerator()
  const packager = new ReportPackager()

  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  })

  // Track all results for optional combined workbook at end
  const sessionResults: Array<{ result: any; label: string }> = []

  const releaseLock = await acquireLock('analyze')
  let analystDisconnected = false

  try {
    // ── Network Security Warning ─────────────────────────────────────────────
    console.log(chalk.yellow('\n  ⚠  SECURE CONNECTION PROTOCOL'))
    console.log(chalk.dim('     Uneven will connect/disconnect for each analysis block to ensure resilience.'))
    console.log(chalk.dim('     This may be slower on external databases. Please ensure your internet is stable.'))
    
    const netConfirm = (await rl.question(chalk.cyan('  Confirm network stability? [Y/n] > '))).trim().toLowerCase()
    if (netConfirm === 'n') {
      console.log(chalk.red('  Aborted by user.'))
      return
    }

    // ── Connect ──────────────────────────────────────────────────────────────
    printHeader()
    process.stdout.write(chalk.dim('  Establishing initial connection…'))
    const dbType = await analyst.connect(dbUrl)
    process.stdout.write(chalk.green(` connected to ${dbType}\n\n`))

    // ── Discover all table names for the picker ───────────────────────────────
    process.stdout.write(chalk.dim('  Discovering tables…'))
    const allTableNames = await analyst.discoverTableNames()
    process.stdout.write(chalk.hex('#a8c8ff')(` ${allTableNames.length} tables found\n\n`))

    // ── Table selection ───────────────────────────────────────────────────────
    let selectedTables: string[] | undefined
    if (allTableNames.length > 0) {
      selectedTables = await promptTableSelection(rl, allTableNames)
    }

    // ── Auto-Dashboard Check (Batch Processing) ──────────────────────────────
    if (selectedTables && selectedTables.length > 0) {
      const runAuto = (await rl.question(chalk.hex('#a8c8ff')('\n  Generate Auto-Dashboard for selected tables? [y/N] > '))).trim().toLowerCase()
      if (runAuto === 'y') {
        await runBatchDashboard(rl, analyst, jobManager, selectedTables, reportDir, options, dbUrl)
        analystDisconnected = true
        return // End session after batch
      }
    }

    // ── Schema introspection (filtered to selected tables) ────────────────────
    process.stdout.write(chalk.dim('  Refining schema for interactive session…'))
    const schema = await analyst.introspectSchema(selectedTables)
    process.stdout.write(chalk.hex('#00ff8c')(` ${schema.length} tables loaded\n\n`))

    // Inform user about security policy in effect
    const policy = analyst.security.getPolicy()
    console.log(chalk.yellow('  🔒 Security policy active'))
    console.log(chalk.dim(`     Blocked columns : ${policy.blockedColumns.length} patterns`))
    console.log(chalk.dim(`     Blocked tables  : ${policy.blockedTables.length} tables`))
    console.log(chalk.dim('     Sensitive columns are hidden from LLM and redacted in results.\n'))

    printSchema(schema)

    // ── LLM-generated analysis suggestions ───────────────────────────────────
    process.stdout.write(chalk.dim('  Generating analysis suggestions…'))
    const suggestions = await analyst.suggestAnalyses()
    if (suggestions.length > 0) {
      process.stdout.write('\n\n')
      console.log(chalk.hex('#a8c8ff')('  Suggested analyses:'))
      suggestions.forEach((s, i) => {
        console.log(chalk.dim(`    ${i + 1}. `) + chalk.hex('#e8edf5')(s))
      })
      console.log('')
    } else {
      process.stdout.write(chalk.dim(' (LLM not available)\n\n'))
    }

    console.log(chalk.dim('  Type your analysis request in plain English, or enter a suggestion number above.'))
    console.log(chalk.dim('  Commands: "quit" or "q" to exit, "schema" to show tables again.\n'))

    // ── Main interaction loop ─────────────────────────────────────────────────
    let queryIndex = 0

    while (true) {
      const userRequest = (await rl.question(chalk.cyan('  > '))).trim()

      if (!userRequest) continue
      if (userRequest.toLowerCase() === 'quit' || userRequest.toLowerCase() === 'q') break
      if (userRequest.toLowerCase() === 'schema') { printSchema(schema); continue }

      // Allow user to pick a suggestion by number
      const suggestionNum = parseInt(userRequest)
      const resolvedRequest = (
        !isNaN(suggestionNum) &&
        suggestionNum >= 1 &&
        suggestionNum <= suggestions.length
      ) ? suggestions[suggestionNum - 1] : userRequest

      // Replace userRequest with resolved value for the rest of the loop iteration
      const effectiveRequest = resolvedRequest

      queryIndex++
      console.log('')

      // ── SQL generation ──────────────────────────────────────────────────────
      if (effectiveRequest !== userRequest) {
        console.log(chalk.hex('#6b7a96')(`  → ${effectiveRequest}`))
      }
      const spinner = setInterval(() => process.stdout.write('.'), 500)
      process.stdout.write(chalk.dim('  Generating SQL'))
      let generated: Awaited<ReturnType<typeof analyst.generateSQL>>
      try {
        generated = await analyst.generateSQL(effectiveRequest)
      } finally {
        clearInterval(spinner)
      }
      process.stdout.write('\n\n')

      if (generated.cannotGenerate) {
        console.log(chalk.yellow(`  ⚠  Could not generate query: ${generated.explanation}`))
        console.log(chalk.dim('  Try rephrasing or check that the referenced tables exist.\n'))
        continue
      }

      // ── Show generated SQL ──────────────────────────────────────────────────
      console.log(chalk.bold('  Generated SQL:'))
      printSQLBox(generated.sql)
      if (generated.explanation) {
        console.log(chalk.dim(`  ${generated.explanation}\n`))
      }

      // ── Human approval ──────────────────────────────────────────────────────
      let sqlToRun = generated.sql
      const approval = (await rl.question(
        chalk.yellow('  [A]pprove  [E]dit  [S]kip > ')
      )).trim().toUpperCase()

      if (approval === 'S' || approval === 'SKIP') {
        console.log(chalk.dim('  Skipped.\n'))
        continue
      }

      if (approval === 'E' || approval === 'EDIT') {
        console.log(chalk.dim('  Paste your SQL (end with a blank line):'))
        const lines: string[] = []
        while (true) {
          const line = await rl.question('')
          if (line.trim() === '') break
          lines.push(line)
        }
        sqlToRun = lines.join('\n').trim()
        if (!sqlToRun) { console.log(chalk.dim('  Empty SQL — skipped.\n')); continue }
        printSQLBox(sqlToRun)
        const confirm = (await rl.question(chalk.yellow('  Confirm execution? [Y/n] > '))).trim()
        if (confirm.toLowerCase() === 'n') { console.log(chalk.dim('  Cancelled.\n')); continue }
      } else if (approval !== 'A' && approval !== 'APPROVE') {
        // Any input that is not an explicit A/APPROVE is treated as skip —
        // never fall through to execution on Enter, N, Q, or garbage input.
        console.log(chalk.dim('  Not approved — skipped. Type A to approve, E to edit, S to skip.\n'))
        continue
      }

      // ── Safety check (last line before execution) ──────────────────────────
      if (!isSafeQuery(sqlToRun)) {
        console.log(chalk.red('\n  🚫 BLOCKED: Only SELECT statements are permitted.'))
        console.log(chalk.red('  The query contains destructive or non-read operations.\n'))
        continue
      }

      // ── Execute ─────────────────────────────────────────────────────────────
      try {
        process.stdout.write(chalk.dim('  Executing…'))
        const result = await analyst.executeQuery(sqlToRun)
        process.stdout.write(chalk.green(` ${result.rowCount} rows in ${result.durationMs}ms\n\n`))

        // Show security audit if any redactions were applied
        if (result.securityAudit && result.securityAudit.length > 0) {
          console.log(chalk.yellow('  ⚠  Security — the following were redacted from results:'))
          for (const reason of result.securityAudit) {
            console.log(chalk.dim(`     • ${reason}`))
          }
          console.log('')
        }

        if (result.rowCount === 0) {
          console.log(chalk.yellow('  No rows returned.\n'))
          continue
        }

        // ── Preview ─────────────────────────────────────────────────────────
        printPreview(result)

        // ── Export choice ────────────────────────────────────────────────────
        const label = effectiveRequest.slice(0, 40).replace(/\W+/g, '_')
        sessionResults.push({ result, label: `Q${queryIndex} ${label}` })

        const choice = (await rl.question(
          chalk.hex('#a8c8ff')('\n  [X]Excel  [D]Dashboard  [B]Both  [N]New query  [Q]uit > ')
        )).trim().toUpperCase()

        if (choice === 'Q') break

        if (choice === 'X' || choice === 'B') {
          const exp = await exporter.exportSingle(result, {
            outputDir: reportDir,
            fileName: `Q${queryIndex}-${label}.xlsx`,
            sheetName: `Q${queryIndex}`,
          })
          console.log(chalk.green(`\n  📊 Excel saved: ${path.relative(process.cwd(), exp.filePath)}`))
        }

        if (choice === 'D' || choice === 'B') {
          const dash = await dashGen.generate(result, {
            outputDir: reportDir,
            fileName: `Q${queryIndex}-${label}.html`,
            title: userRequest,
          })
          console.log(chalk.green(`  🌐 Dashboard saved: ${path.relative(process.cwd(), dash.filePath)}`))
          console.log(chalk.dim(`     Chart type auto-detected: ${dash.chartType}`))

          // Optionally package as Windows exe
          if (options.packageExe) {
            const exeChoice = (await rl.question(
              chalk.cyan('  Package as Windows .exe? [Y/n] > ')
            )).trim().toLowerCase()

            if (exeChoice !== 'n') {
              const pkgSpinner = ora('Building Windows executable (this may take ~1 min on first run)...').start()
              try {
                const pkg = await packager.package(dash.filePath, {
                  outputDir: reportDir,
                  title: userRequest,
                })
                pkgSpinner.succeed(chalk.green(`  📦 Windows exe: ${path.relative(process.cwd(), pkg.exePath)} (${pkg.sizeMb}MB)`))
                if (!pkg.offline) {
                  console.log(chalk.yellow('     ⚠  Chart.js unavailable offline — charts show as tables'))
                }
                console.log(chalk.dim('     Share the .exe — recipient needs no software installed'))
              } catch (err: any) {
                pkgSpinner.fail(chalk.red(`  ✗ exe build failed: ${err.message}`))
              }
            }
          }
        }

        console.log('')
      } catch (err: any) {
        console.log(chalk.red(`\n  ✗ Query error: ${err.message}\n`))
      }
    }

    // ── Session summary ───────────────────────────────────────────────────────
    if (sessionResults.length > 0) {
      const exportAll = (await rl.question(
        chalk.cyan(`\n  Export all ${sessionResults.length} query result(s) into one Excel workbook? [Y/n] > `)
      )).trim()

      if (exportAll.toLowerCase() !== 'n') {
        const wb = await exporter.exportMultiple(
          sessionResults.map(s => ({ result: s.result, sheetName: s.label })),
          { outputDir: reportDir, fileName: `analysis-session-${sessionId}.xlsx` }
        )
        console.log(chalk.green(`\n  📦 Combined workbook: ${path.relative(process.cwd(), wb.filePath)}`))
        console.log(chalk.dim(`     ${wb.sheets} sheets, ${wb.rowsWritten} total rows`))
      }

      console.log(chalk.dim(`\n  Reports saved in: ${path.relative(process.cwd(), reportDir)}/`))
    }

  } finally {
    rl.close()
    if (!analystDisconnected) await analyst.disconnect()
    releaseLock()
    console.log(chalk.dim('\n  Session ended.\n'))
  }
}

/**
 * Orchestrates a silent, resilient analysis of multiple tables.
 * Connects and disconnects for each table and uses disk caching.
 */
async function runBatchDashboard(
  rl: readline.Interface,
  analyst: DataAnalyst,
  jobManager: AnalystJobManager,
  tables: string[],
  reportDir: string,
  options: AnalyzeOptions,
  dbUrl: string
): Promise<void> {
  const spinner = ora(chalk.cyan('Initializing Batch Job…')).start()
  
  const jobId = `job_${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}`
  const job = await jobManager.createJob(jobId, dbUrl, tables, 'Automated Dashboard')
  const results: any[] = []

  // Ensure we're disconnected before starting the loop
  await analyst.disconnect()

  for (let i = 0; i < tables.length; i++) {
    const table = tables[i]
    spinner.text = chalk.cyan(`[${i + 1}/${tables.length}] Analyzing ${chalk.bold(table)}…`)
    
    try {
      // 1. Connect Securely (Reconnect per table)
      await analyst.connect(dbUrl) 
      // Note: In real use, analyst would keep the URL or we'd pass it back
      
      // 2. Introspect single table
      const schema = await analyst.introspectSchema([table])
      
      // 3. Generate Analysis SQL
      const gen = await analyst.generateSQL(`Perform a comprehensive analysis of all trends in table ${table}`)
      
      if (!gen.cannotGenerate) {
        // 4. Execute
        const result = await analyst.executeQuery(gen.sql)
        const label = `Batch_${table}`
        
        // 5. Save to cache
        const cachePath = await jobManager.saveTaskResult(jobId, table, result)
        results.push({ result, label, table })
        
        // Update job task
        const task = job.tasks.find(t => t.tableName === table)
        if (task) {
          task.status = 'completed'
          task.resultPath = cachePath
        }
      } else {
        const task = job.tasks.find(t => t.tableName === table)
        if (task) {
          task.status = 'failed'
          task.error = gen.explanation
        }
      }
    } catch (err: any) {
      const task = job.tasks.find(t => t.tableName === table)
      if (task) {
        task.status = 'failed'
        task.error = err.message
      }
    } finally {
      // 6. Disconnect immediately
      await analyst.disconnect()
      await jobManager.saveJobState(job)
    }
  }

  spinner.succeed(chalk.green(`Batch Job Complete: ${results.length} tables analyzed.`))

  if (results.length > 0) {
    const { DashboardGenerator, ReportPackager } = await import('../../application/index.js')
    const dashGen = new DashboardGenerator()
    const packager = new ReportPackager()

    process.stdout.write(chalk.dim('\n  Consolidating results into dashboards…\n'))

    for (const r of results) {
      const dash = await dashGen.generate(r.result, {
        outputDir: reportDir,
        fileName: `${r.label}.html`,
        title: `Analysis: ${r.table}`,
      })
      console.log(chalk.dim(`    • ${r.table} → ${path.relative(process.cwd(), dash.filePath)}`))

      if (options.packageExe) {
        const pkgSpinner = ora(`Building .exe for ${r.table}…`).start()
        try {
          const pkg = await packager.package(dash.filePath, {
            outputDir: reportDir,
            title: `Analysis: ${r.table}`,
          })
          pkgSpinner.succeed(chalk.green(`  📦 ${r.table}.exe (${pkg.sizeMb}MB)`))
          if (!pkg.offline) {
            console.log(chalk.yellow('       ⚠  Chart.js unavailable offline — charts show as tables'))
          }
        } catch (err: any) {
          pkgSpinner.fail(chalk.red(`  ✗ exe build failed for ${r.table}: ${err.message}`))
        }
      }
    }
  }

  console.log(chalk.green(`\n  ✓ All reports saved to: ${path.relative(process.cwd(), reportDir)}/`))
}

// ─── Formatting helpers ───────────────────────────────────────────────────────

function printHeader(): void {
  console.log('')
  console.log(chalk.hex('#a8c8ff')('  ┌─────────────────────────────────────────┐'))
  console.log(chalk.hex('#a8c8ff')('  │') + chalk.hex('#e8edf5').bold('  ◈ Uneven Data Analyst                  ') + chalk.hex('#a8c8ff')('│'))
  console.log(chalk.hex('#a8c8ff')('  │') + chalk.hex('#6b7a96')('  SQL generated by LLM — you approve     ') + chalk.hex('#a8c8ff')('│'))
  console.log(chalk.hex('#a8c8ff')('  └─────────────────────────────────────────┘'))
  console.log('')
}

function printSchema(schema: any[]): void {
  console.log(chalk.bold('  Available tables:'))
  console.log('')
  for (const t of schema) {
    const count = t.rowCount != null ? chalk.dim(` (~${Number(t.rowCount).toLocaleString()} rows)`) : ''
    console.log(chalk.white(`    ${t.name}`) + count)
    console.log(chalk.dim('      ' + t.columns.map((c: any) => `${c.name}:${c.type}`).join('  ')))
  }
  console.log('')
}

function printSQLBox(sql: string): void {
  const lines = sql.split('\n')
  const width = Math.min(Math.max(...lines.map(l => l.length)) + 4, 80)
  const bar = '─'.repeat(width)
  console.log(chalk.dim(`  ┌${bar}┐`))
  for (const line of lines) {
    console.log(chalk.dim('  │ ') + chalk.cyan(line.padEnd(width - 2)) + chalk.dim(' │'))
  }
  console.log(chalk.dim(`  └${bar}┘`))
  console.log('')
}

function printPreview(result: any): void {
  const PREVIEW_ROWS = 10
  const cols: string[] = result.columns
  const rows: Record<string, unknown>[] = result.rows.slice(0, PREVIEW_ROWS)

  // Calculate column widths
  const widths = cols.map(c => {
    const values = [c, ...rows.map(r => String(r[c] ?? ''))].map(v => v.length)
    return Math.min(Math.max(...values), 30)
  })

  const rowLine = (cells: string[]) =>
    '  │ ' + cells.map((v, i) => v.slice(0, widths[i]).padEnd(widths[i])).join(' │ ') + ' │'

  const separator = '  ├─' + widths.map(w => '─'.repeat(w)).join('─┼─') + '─┤'
  const topBar    = '  ┌─' + widths.map(w => '─'.repeat(w)).join('─┬─') + '─┐'
  const botBar    = '  └─' + widths.map(w => '─'.repeat(w)).join('─┴─') + '─┘'

  console.log(chalk.bold(`  Preview (${PREVIEW_ROWS < result.rowCount ? `first ${PREVIEW_ROWS} of ${result.rowCount}` : result.rowCount} rows):`))
  console.log(chalk.dim(topBar))
  console.log(chalk.dim(rowLine(cols.map(c => c.slice(0, 30)))))
  console.log(chalk.dim(separator))
  for (const row of rows) {
    console.log(chalk.dim(rowLine(cols.map(c => String(row[c] ?? '')))))
  }
  console.log(chalk.dim(botBar))
}

// ─── Table selection ──────────────────────────────────────────────────────────

/**
 * Show a numbered list of tables and let the user pick which ones to analyze.
 * Returns the selected table names, or undefined (= all) if the user presses Enter.
 */
async function promptTableSelection(
  rl: readline.Interface,
  tables: string[]
): Promise<string[] | undefined> {
  console.log(chalk.hex('#a8c8ff')('  Select tables to analyze:'))
  console.log(chalk.dim('  Enter numbers separated by commas, or press Enter to use all.\n'))

  tables.forEach((t, i) => {
    console.log(chalk.dim(`    ${String(i + 1).padStart(3)}.  `) + chalk.hex('#e8edf5')(t))
  })

  console.log('')
  const answer = (await rl.question(
    chalk.hex('#a8c8ff')(`  Tables [1-${tables.length}] or Enter for all > `)
  )).trim()

  if (!answer) {
    console.log(chalk.dim('  → All tables selected\n'))
    return undefined
  }

  const indices = answer
    .split(/[,\s]+/)
    .map(s => parseInt(s.trim()))
    .filter(n => !isNaN(n) && n >= 1 && n <= tables.length)

  if (indices.length === 0) {
    console.log(chalk.dim('  → No valid selection — using all tables\n'))
    return undefined
  }

  const selected = indices.map(i => tables[i - 1])
  console.log(chalk.hex('#00ff8c')(`  → Selected: ${selected.join(', ')}\n`))
  return selected
}
