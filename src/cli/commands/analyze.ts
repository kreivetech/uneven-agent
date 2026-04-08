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
import { DataAnalyst, isSafeQuery } from '../../core/data-analyst.js'
import { ExcelExporter } from '../../core/excel-exporter.js'
import { DashboardGenerator } from '../../core/dashboard-generator.js'
import { ReportPackager } from '../../core/report-packager.js'
import { Logger } from '../../core/logger/index.js'

export interface AnalyzeOptions {
  db?: string
  packageExe?: boolean
}

export async function analyzeCommand(options: AnalyzeOptions = {}): Promise<void> {
  const { requirePro } = await import('../../core/license/gate.js')
  await requirePro()

  const dbUrl = options.db ?? process.env.DATABASE_URL ?? process.env.TIMORO_DB_URL

  if (!dbUrl) {
    console.log(chalk.red('\n  ✗ No database URL provided.'))
    console.log(chalk.dim('  Use: timoro analyze --db <url>'))
    console.log(chalk.dim('  Or:  export DATABASE_URL=<url>'))
    console.log('')
    console.log(chalk.dim('  Supported: postgresql://  mysql://  sqlite:///  mongodb://'))
    process.exit(1)
  }

  // Output directory for reports
  const sessionId = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
  const reportDir = path.join(process.cwd(), 'reports', sessionId)
  await fs.mkdir(reportDir, { recursive: true })

  const logger = new Logger(path.join(process.cwd(), '.timoro', 'analyze.log.md'))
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

  try {
    // ── Connect ──────────────────────────────────────────────────────────────
    printHeader()
    process.stdout.write(chalk.dim('  Connecting…'))
    const dbType = await analyst.connect(dbUrl)
    process.stdout.write(chalk.green(` connected to ${dbType}\n\n`))

    // ── Schema introspection ──────────────────────────────────────────────────
    process.stdout.write(chalk.dim('  Loading schema…'))
    const schema = await analyst.introspectSchema()
    process.stdout.write(chalk.green(` ${schema.length} tables found\n\n`))

    // Inform user about security policy in effect
    const policy = analyst.security.getPolicy()
    console.log(chalk.yellow('  🔒 Security policy active'))
    console.log(chalk.dim(`     Blocked columns : ${policy.blockedColumns.length} patterns`))
    console.log(chalk.dim(`     Blocked tables  : ${policy.blockedTables.length} tables`))
    console.log(chalk.dim('     Sensitive columns are hidden from LLM and redacted in results.\n'))

    printSchema(schema)

    console.log(chalk.dim('  Type your analysis request in plain English.'))
    console.log(chalk.dim('  Commands: "quit" or "q" to exit, "schema" to show tables again.\n'))

    // ── Main interaction loop ─────────────────────────────────────────────────
    let queryIndex = 0

    while (true) {
      const userRequest = (await rl.question(chalk.cyan('  > '))).trim()

      if (!userRequest) continue
      if (userRequest.toLowerCase() === 'quit' || userRequest.toLowerCase() === 'q') break
      if (userRequest.toLowerCase() === 'schema') { printSchema(schema); continue }

      queryIndex++
      console.log('')

      // ── SQL generation ──────────────────────────────────────────────────────
      const spinner = setInterval(() => process.stdout.write('.'), 500)
      process.stdout.write(chalk.dim('  Generating SQL'))
      const generated = await analyst.generateSQL(userRequest)
      clearInterval(spinner)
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
        const label = userRequest.slice(0, 40).replace(/\W+/g, '_')
        sessionResults.push({ result, label: `Q${queryIndex} ${label}` })

        const choice = (await rl.question(
          chalk.cyan('\n  [X]Excel  [D]Dashboard  [B]Both  [N]New query  [Q]uit > ')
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
    await analyst.disconnect()
    console.log(chalk.dim('\n  Session ended.\n'))
  }
}

// ─── Formatting helpers ───────────────────────────────────────────────────────

function printHeader(): void {
  console.log('')
  console.log(chalk.bold.blue('  ┌─────────────────────────────────────────┐'))
  console.log(chalk.bold.blue('  │  Timoro Data Analyst                     │'))
  console.log(chalk.bold.blue('  │  SQL generated by local LLM — you approve│'))
  console.log(chalk.bold.blue('  └─────────────────────────────────────────┘'))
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
