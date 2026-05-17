import { Command } from 'commander'

export function registerSetupCommands(program: Command): void {
  program
    .command('init')
    .description('Set up Uneven in the current project')
    .action(async () => {
      const { initCommand } = await import('../commands/init/index.js')
      await initCommand()
    })

  program
    .command('info')
    .description('Show system diagnostics (version, GPU status, hardware acceleration)')
    .action(async () => {
      const { infoAction } = await import('../commands/info.js')
      await infoAction()
    })

  program
    .command('start')
    .description('Start the full Uneven agent (terminal watcher + security)')
    .action(async () => {
      const { startCommand } = await import('../commands/start.js')
      await startCommand()
    })

  program
    .command('watch [commands...]')
    .description('Watch processes for errors and fix them automatically')
    .option('--ignore <pattern>', 'Suppress errors matching pattern', 
      (val: string, prev: string[]) => [...prev, val], [] as string[])
    .option('--provider <name>', 'AI provider')
    .option('--model <name>', 'AI model name')
    .action(async (commands: string[], options) => {
      const { watchCommand } = await import('../commands/watch.js')
      await watchCommand(commands, { 
        provider: options.provider, 
        model: options.model, 
        ignorePatterns: options.ignore 
      })
    })

  program
    .command('index')
    .description('Index project files into Uneven\'s memory')
    .option('-d, --dir <path>', 'Directory to index')
    .option('--full', 'Force full re-index')
    .option('--dry-run', 'Preview without indexing')
    .option('--skip-large', 'Skip large files')
    .option('--max-file-size <mb>', 'Size limit in MB', parseFloat)
    .action(async (options) => {
      const { indexCommand } = await import('../commands/index.js')
      await indexCommand({
        dir: options.dir,
        full: options.full,
        dryRun: options.dryRun,
        skipLarge: options.skipLarge,
        maxFileSizeMb: options.maxFileSize,
      })
    })

  program
    .command('chat')
    .description('Interactive conversation with Uneven')
    .option('--provider <name>', 'AI provider')
    .option('--model <name>', 'AI model name')
    .action(async (options) => {
      const { chatCommand } = await import('../commands/chat.js')
      await chatCommand({ provider: options.provider, model: options.model })
    })

  program
    .command('ask <question>')
    .description('Ask anything about your project')
    .option('--provider <name>', 'AI provider')
    .option('--model <name>', 'AI model name')
    .action(async (question, options) => {
      const { askCommand } = await import('../commands/ask.js')
      await askCommand(question, { provider: options.provider, model: options.model })
    })

  program
    .command('docs <file> [symbol]')
    .description('Generate API documentation')
    .option('--format <fmt>', 'md (default) or jsdoc', 'md')
    .option('--out <path>', 'Save output to this file')
    .option('--provider <name>', 'AI provider')
    .option('--model <name>', 'AI model name')
    .action(async (file: string, symbol: string | undefined, options) => {
      const { docsCommand } = await import('../commands/docs.js')
      await docsCommand(file, symbol ?? '', {
        format: options.format,
        out: options.out,
        provider: options.provider,
        model: options.model,
      })
    })

  program
    .command('explain <file> [focus]')
    .description('Explain a source file')
    .option('--provider <name>', 'AI provider')
    .option('--model <name>', 'AI model name')
    .option('--no-guardian', 'Disable resource limits for large files')
    .action(async (file: string, focus: string | undefined, options) => {
      const { explainCommand } = await import('../commands/explain.js')
      await explainCommand(file, focus ?? '', { 
        provider: options.provider, 
        model: options.model,
        noGuardian: options.noGuardian 
      })
    })

  program
    .command('autofix')
    .description('Start the proactive file-watching service (independent of terminal)')
    .option('--off', 'Stop the proactive service')
    .option('--provider <name>', 'AI provider')
    .option('--model <name>', 'AI model name')
    .action(async (options) => {
      const { autofixCommand } = await import('../commands/autofix.js')
      await autofixCommand(options)
    })


  program
    .command('askf <task>')
    .description('Create or edit files based on a task')
    .option('--provider <name>', 'AI provider')
    .option('--model <name>', 'AI model name')
    .action(async (question, options) => {
      const { askfCommand } = await import('../commands/askf.js')
      await askfCommand(question, { provider: options.provider, model: options.model })
    })

  program
    .command('analyze')
    .description('Database analysis and BI dashboard generation')
    .option('--db <url>', 'Database URL')
    .option('--prompt <query>', 'Non-interactive analysis request')
    .option('--report [format]', 'Generate report (excel, html, both)', 'html')
    .option('--theme <name>', 'Dashboard theme (dark, light)', 'dark')
    .option('--package-exe', 'Bundle dashboards as portable .exe')
    .option('--clear-cache', 'Clear analysis cache')
    .option('--provider <name>', 'AI provider')
    .option('--model <name>', 'AI model name')
    .action(async (options) => {
      const { analyzeCommand } = await import('../commands/analyze/index.js')
      await analyzeCommand({ 
        db: options.db, 
        prompt: options.prompt, 
        packageExe: options.packageExe,
        clearCache: options.clearCache,
        theme: options.theme as any,
        report: options.report,
        provider: options.provider,
        model: options.model
      })
    })

  program
    .command('review')
    .description('AI code review over a git diff')
    .option('--from <ref>', 'Review ref range')
    .option('--commit <hash>', 'Review specific commit')
    .option('--staged', 'Review staged only')
    .option('-r, --report', 'Save review as Markdown')
    .option('--context <text>', 'Extra context')
    .option('--provider <name>', 'AI provider')
    .option('--model <name>', 'AI model name')
    .action(async (options) => {
      const { reviewCommand } = await import('../commands/review.js')
      await reviewCommand({
        from: options.from,
        commit: options.commit,
        staged: options.staged,
        report: options.report,
        context: options.context,
        provider: options.provider,
        model: options.model,
      })
    })
}
