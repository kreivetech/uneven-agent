import chalk from 'chalk'
import ora from 'ora'
import * as path from 'path'
import * as readline from 'readline/promises'
import { DataAnalyst, AnalystJobManager } from '../../../application/index.js'
import { AnalyzeOptions } from './types.js'

export async function runBatchDashboard(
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
      await analyst.connect(dbUrl) 
      const schema = await analyst.introspectSchema([table])
      const gen = await analyst.generateSQL(`Perform a comprehensive analysis of all trends in table ${table}`)
      
      if (!gen.cannotGenerate) {
        const result = await analyst.executeQuery(gen.sql)
        const label = `Batch_${table}`
        const cachePath = await jobManager.saveTaskResult(jobId, table, result)
        results.push({ result, label, table })
        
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
      await analyst.disconnect()
      await jobManager.saveJobState(job)
    }
  }

  spinner.succeed(chalk.green(`Batch Job Complete: ${results.length} tables analyzed.`))

  if (results.length > 0) {
    const { DashboardGenerator, ReportPackager } = await import('../../../application/index.js')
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
        } catch (err: any) {
          pkgSpinner.fail(chalk.red(`  ✗ exe build failed for ${r.table}: ${err.message}`))
        }
      }
    }
  }

  console.log(chalk.green(`\n  ✓ All reports saved to: ${path.relative(process.cwd(), reportDir)}/`))
}
