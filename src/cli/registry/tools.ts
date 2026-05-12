import { Command } from 'commander'

export function registerToolCommands(program: Command): void {
  program
    .command('pentest')
    .description('Scan source code for security vulnerabilities')
    .option('-m, --mode <mode>', 'static or active', 'static')
    .option('-r, --report [format]', 'Generate report (md, html, both)', false)
    .option('--declare-scope', 'Declare targets before active testing')
    .option('--provider <name>', 'AI provider')
    .option('--model <name>', 'AI model name')
    .action(async (options) => {
      const { pentestCommand } = await import('../commands/pentest.js')
      await pentestCommand(options.mode, { 
        report: options.report, 
        declareScope: options.declareScope,
        provider: options.provider,
        model: options.model
      })
    })

  program
    .command('scan')
    .description('Detect malicious patterns and compromised npm packages')
    .option('-d, --dir <path>', 'Directory to scan', './src')
    .option('-r, --report', 'Generate HTML + Markdown report')
    .option('--json', 'Output findings as JSON')
    .action(async (options) => {
      const { scanCommand } = await import('../commands/scan.js')
      await scanCommand({ dir: options.dir, report: options.report, json: options.json })
    })

  program
    .command('test')
    .description('Run project\'s tests')
    .option('-f, --file <path>', 'Run only tests related to this file')
    .action(async (options: { file?: string }) => {
      const { testCommand } = await import('../commands/test-cmd.js')
      await testCommand(options)
    })

  program
    .command('undo')
    .description('Undo the last fix Uneven applied')
    .option('-c, --commit <hash>', 'Undo a specific fix by hash')
    .option('-l, --list', 'List recent Uneven fix commits')
    .action(async (options: { commit?: string; list?: boolean }) => {
      const { undoCommand } = await import('../commands/undo.js')
      await undoCommand(options)
    })

  program
    .command('restore')
    .description('Restore a file to its previous state')
    .option('-f, --file <path>', 'File to restore')
    .option('-i, --id <id>', 'Restore a specific snapshot by ID')
    .option('-l, --list', 'List available snapshots')
    .action(async (options: { file?: string; id?: string; list?: boolean }) => {
      const { restoreCommand } = await import('../commands/restore.js')
      await restoreCommand(options)
    })

  program
    .command('diff')
    .description('Review and apply pending fix suggestions')
    .option('--apply <id>', 'Apply pending diff by ID prefix')
    .option('--reject <id>', 'Reject pending diff by ID prefix')
    .option('--clear', 'Clear all resolved diffs')
    .action(async (options: { apply?: string; reject?: string; clear?: boolean }) => {
      const { diffCommand } = await import('../commands/diff.js')
      await diffCommand(options)
    })

  program
    .command('ci')
    .description('Run the full CI pipeline')
    .option('-d, --dir <path>', 'Directory to scan', './src')
    .option('--skip-security', 'Skip security scan step')
    .option('--skip-tests', 'Skip test suite step')
    .option('--strict-security', 'Fail on medium severity findings')
    .option('-o, --output <path>', 'Write JSON summary to this path')
    .option('--github', 'Emit GitHub Actions step summary')
    .action(async (options) => {
      const { ciCommand } = await import('../commands/ci.js')
      await ciCommand({
        dir: options.dir,
        skipSecurity: options.skipSecurity,
        skipTests: options.skipTests,
        strictSecurity: options.strictSecurity,
        output: options.output,
        github: options.github,
      })
    })

  program
    .command('remote-shell')
    .description('Start a local HTTP/HTTPS server')
    .action(async () => {
      const { remoteShellCommand } = await import('../commands/remote-shell.js')
      await remoteShellCommand()
    })

  program
    .command('log')
    .description('Show activity log')
    .action(async () => {
      const { logCommand } = await import('../commands/log.js')
      await logCommand()
    })

  program
    .command('reset')
    .description('Clear memory and start fresh')
    .action(async () => {
      const { resetCommand } = await import('../commands/reset.js')
      await resetCommand()
    })

  const licenseCmd = program
    .command('license')
    .description('Manage your Uneven Pro license')

  licenseCmd
    .command('activate <key>')
    .description('Activate a license key')
    .action(async (key: string) => {
      const { licenseActivateCommand } = await import('../commands/license.js')
      await licenseActivateCommand(key)
    })

  licenseCmd
    .command('status')
    .description('Show current license status')
    .action(async () => {
      const { licenseStatusCommand } = await import('../commands/license.js')
      await licenseStatusCommand()
    })

  licenseCmd
    .command('deactivate')
    .description('Remove the license')
    .action(async () => {
      const { licenseDeactivateCommand } = await import('../commands/license.js')
      await licenseDeactivateCommand()
    })

  program
    .command('update')
    .description('Update Uneven AI executable to the latest stable release')
    .action(async () => {
      const { updateCommand } = await import('../commands/update.js')
      await updateCommand()
    })
}
