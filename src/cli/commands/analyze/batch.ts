import chalk from 'chalk'
import ora from 'ora'
import * as path from 'path'
import { DataAnalyst, AnalystJobManager, DashboardGenerator, ReportPackager } from '../../../application/index.js'
import type { QueryResult } from '../../../interfaces/index.js'
import { AnalyzeOptions } from './types.js'
import { sanitizeEngineError } from '../../../infrastructure/utils/llm-error.js'

type BatchResult = { result: QueryResult; label: string; table: string }

export async function runBatchDashboard(
  analyst: DataAnalyst,
  jobManager: AnalystJobManager,
  tables: string[],
  reportDir: string,
  options: AnalyzeOptions,
  dbUrl: string
): Promise<void> {
  const spinner = ora(chalk.cyan('Initializing Batch Job…')).start()

  const jobId = `job_${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}`
  const job   = await jobManager.createJob(jobId, dbUrl, tables, 'Automated Dashboard')
  const results: BatchResult[] = []

  await analyst.disconnect()

  for (let i = 0; i < tables.length; i++) {
    const table = tables[i]
    const task  = job.tasks.find(t => t.tableName === table)
    spinner.text = chalk.cyan(`[${i + 1}/${tables.length}] Analyzing ${chalk.bold(table)}…`)

    try {
      await analyst.connect(dbUrl)
      const gen = await analyst.generateSQL(`Perform a comprehensive analysis of all trends in table ${table}`)

      if (!gen.cannotGenerate) {
        const result    = await analyst.executeQuery(gen.sql)
        const cachePath = await jobManager.saveTaskResult(jobId, table, result)
        results.push({ result, label: `Batch_${table}`, table })
        if (task) { task.status = 'completed'; task.resultPath = cachePath }
      } else {
        if (task) { task.status = 'failed'; task.error = gen.explanation }
      }
    } catch (err: unknown) {
      if (task) { task.status = 'failed'; task.error = sanitizeEngineError(err) }
    } finally {
      await analyst.disconnect()
      await jobManager.saveJobState(job)
    }
  }

  spinner.succeed(chalk.green(`Batch Job Complete: ${results.length} tables analyzed.`))

  if (results.length === 0) {
    console.log(chalk.green(`\n  ✓ All reports saved to: ${path.relative(process.cwd(), reportDir)}/`))
    return
  }

  const dashGen  = new DashboardGenerator()
  const packager = new ReportPackager()

  console.log(chalk.dim('\n  Consolidating results into dashboards…'))

  for (const r of results) {
    const dash = await dashGen.generate(r.result, {
      outputDir: reportDir,
      fileName:  `${r.label}.html`,
      title:     `Analysis: ${r.table}`,
    })
    console.log(chalk.dim(`    • ${r.table} → ${path.relative(process.cwd(), dash.filePath)}`))

    if (options.packageExe) {
      const pkgSpinner = ora(`Building .exe for ${r.table}…`).start()
      try {
        const pkg = await packager.package(dash.filePath, {
          outputDir: reportDir,
          title:     `Analysis: ${r.table}`,
        })
        pkgSpinner.succeed(chalk.green(`  📦 ${r.table}.exe (${pkg.sizeMb}MB)`))
      } catch (err: unknown) {
        pkgSpinner.fail(chalk.red(`  ✗ exe build failed for ${r.table}: ${sanitizeEngineError(err)}`))
      }
    }
  }

  console.log(chalk.green(`\n  ✓ All reports saved to: ${path.relative(process.cwd(), reportDir)}/`))
}
