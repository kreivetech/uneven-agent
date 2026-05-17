import chalk from 'chalk'

export function printHelp(version: string): void {
  const A = (s: string) => chalk.hex('#a8c8ff')(s)   // ice blue  — accent
  const B = (s: string) => chalk.hex('#e8edf5')(s)   // near-white — bright
  const D = (s: string) => chalk.hex('#6b7a96')(s)   // muted grey — dim
  const G = (s: string) => chalk.hex('#00ff8c')(s)   // neon green — success
  const O = (s: string) => chalk.hex('#ff6b35')(s)   // orange     — warning/pro
  const T = (s: string) => chalk.hex('#b58cff')(s)   // lavender   — team

  const w = (cmd: string, desc: string): string =>
    `  ${A(cmd.padEnd(34))}${D(desc)}`

  console.log('')
  console.log(A('  ┌─────────────────────────────────────────────────┐'))
  console.log(A('  │') + B('  ◈  U N E V E N') + D(`  v${version}`) + ' '.repeat(Math.max(0, 28 - version.length)) + A('│'))
  console.log(A('  │') + D('  Autonomous local development agent             ') + A('│'))
  console.log(A('  └─────────────────────────────────────────────────┘'))
  console.log('')

  console.log(B('  What is Uneven?'))
  console.log('')
  console.log(D('  Uneven sits inside your project and works as an invisible co-developer.'))
  console.log(D('  It reads your code, watches your terminal, catches errors as they happen,'))
  console.log(D('  suggests (and optionally applies) fixes, answers questions about your'))
  console.log(D('  project in plain English, scans for security issues, and helps you explore'))
  console.log(D('  your database — all running locally on your machine, no data sent out.'))
  console.log('')

  console.log(B('  Quick start — three commands to get going:'))
  console.log('')
  console.log(`  ${G('1.')} ${A('uneven-ai init')}   ${D('→ creates uneven.config.ts in your project')}`)
  console.log(`  ${G('2.')} ${A('uneven-ai index')}  ${D('→ Uneven reads and learns your codebase')}`)
  console.log(`  ${G('3.')} ${A('uneven-ai watch')}  ${D('→ Uneven runs your dev server and fixes errors live')}`)
  console.log('')

  section('Setup & Utilities (Free)')
  console.log(w('init', 'Create config file and choose AI brain'))
  console.log(w('info', 'Show system diagnostics and GPU status'))
  console.log(w('update', 'Update Uneven AI to the latest stable release'))
  console.log(w('license activate <key>', 'Activate a Pro/Team license key'))
  console.log(w('license status', 'Show current license details and active tier'))
  console.log(w('license deactivate', 'Remove active license from this machine'))

  section('Free Plan Commands')
  console.log(w('watch [commands...]', 'Watch dev server processes & auto-fix errors'))
  console.log(D('    --ignore <pattern>             Suppress errors matching glob pattern'))
  console.log(D('    --provider, --model <name>     Override AI configuration for this session'))
  console.log(w('index', 'Build/learn project codebase, database, and docs'))
  console.log(D('    -d, --dir <path>               Target directory to index (default: project root)'))
  console.log(D('    --dry-run                      Preview files to be indexed without committing'))
  console.log(D('    --full                         Force full re-index bypassing cached snapshots'))
  console.log(D('    --skip-large                   Automatically skip files exceeding limit'))
  console.log(D('    --max-file-size <mb>           Specify maximum indexable file size (default: 2MB)'))
  console.log(w('chat', 'Interactive multi-turn workspace terminal conversation'))
  console.log(w('ask "<question>"', 'Ask plain English questions about your code'))
  console.log(w('docs <file> [symbol]', 'Generate Markdown or JSDoc documentation for code symbols'))
  console.log(D('    --format md|jsdoc              Choose output format (default: md)'))
  console.log(D('    --out <path>                   Save generated documentation to specific file'))
  console.log(w('scan', 'Detect secrets, malicious patterns & compromised npm packages'))
  console.log(D('    -d, --dir <path>               Target directory to scan (default: ./src)'))
  console.log(D('    -r, --report                   Generate interactive HTML and Markdown report'))
  console.log(D('    --json                         Output scan findings in raw JSON format'))
  console.log(w('test', 'Detect test runner & run tests (Jest, Vitest, Pytest, etc.)'))
  console.log(D('    -f, --file <path>              Run only test files associated with this file'))
  console.log(w('diff', 'Review and apply/reject pending AI fix suggestions'))
  console.log(D('    --apply, --reject <id>         Process a specific suggestion by its ID prefix'))
  console.log(D('    --clear                        Clear all currently resolved suggestions'))
  console.log(w('undo', 'Revert the last AI-applied code modification in git history'))
  console.log(D('    -c, --commit <hash>            Revert a specific AI fix commit by its hash'))
  console.log(D('    -l, --list                     Display a history of recent Uneven fix commits'))
  console.log(w('restore', 'Restore a single file to a previous point in time'))
  console.log(D('    -f, --file <path>              Path to the file to restore'))
  console.log(D('    -i, --id <id>                  Restore file to a specific snapshot ID'))
  console.log(D('    -l, --list                     List all available snapshot states for this project'))
  console.log(w('log', 'Show the global activity and intervention log'))
  console.log(w('reset', 'Clear Uneven local HNSW memory index and start fresh'))

  section('Pro Plan Commands  ' + O('◈ Pro'))
  console.log(w('autofix', 'Proactive background file-save analyzer & auto-fixer'))
  console.log(D('    --off                          Gracefully stop the proactive background service'))
  console.log(D('    --provider, --model <name>     Override brain model for background processes'))
  console.log(w('explain <file> [focus]', 'Explain a source file or answer file-specific questions'))
  console.log(D('    --no-guardian                  Disable file safety/token limits for massive files'))
  console.log(w('askf "<task>"', 'Instruct Uneven to surgically write, edit or create files'))
  console.log(w('analyze', 'Natural-language BI: query database and build live dashboards'))
  console.log(D('    --db <url>                     Override target connection URL for DB introspection'))
  console.log(D('    --prompt <query>               Run a single non-interactive query directly'))
  console.log(D('    --report md|html|both          Choose report file formats (default: html)'))
  console.log(D('    --theme light|dark             Set dashboard interface theme (default: dark)'))
  console.log(D('    --package-exe                  Bundle dashboards as portable Windows executables'))
  console.log(D('    --clear-cache                  Purge introspection and analysis schema cache'))
  console.log(w('ci', 'Execute full CI pipeline (typecheck → security scan → tests)'))
  console.log(D('    --skip-security, --skip-tests  Exclude security scan or unit test steps'))
  console.log(D('    --strict-security              Fail CI if any medium severity leak is detected'))
  console.log(D('    -o, --output <path>            Write structured JSON build summary to file'))
  console.log(D('    --github                       Enable GitHub Actions inline annotation format'))
  console.log(w('review', 'Run automated code review on current git diff or commit'))
  console.log(D('    --from <ref>                   Compare current HEAD against git branch/ref'))
  console.log(D('    --commit <hash>                Review a specific past commit'))
  console.log(D('    --staged                       Perform code review on staged changes only'))
  console.log(D('    -r, --report                   Export full review summary to Markdown'))
  console.log(D('    --context <text>               Provide additional prompt guidelines for review'))

  section('Team Plan Commands  ' + T('◈ Team'))
  console.log(w('pentest', 'Perform automated static/active pentesting over code & db'))
  console.log(D('    -m static|active               Static vulnerability scanning or active testing (default: static)'))
  console.log(D('    -r md|html|both                Choose penetration report formats'))
  console.log(D('    --declare-scope                Safely restrict/declare target APIs before testing'))
  console.log(w('remote-shell', 'Expose secure local HTTP/HTTPS endpoint for bot integrations'))
  console.log(D('    (Requires config.remoteShell settings in uneven.config.ts)'))
  console.log(w('webhook notifications', 'Integrate real-time Slack, Discord or generic webhooks'))
  console.log(D('    (Triggered on error detections. Requires config.notifications in watch mode)'))

  section('Global Options')
  console.log(w('-v, --version', 'Show version'))
  console.log(w('-h, --help', 'Show this help'))
  console.log('')

  console.log(D('  Run') + ' ' + A('uneven-ai <command> --help') + D(' for full options of any command.'))
  console.log(D('  Docs: ') + A('https://uneven.dev/docs'))
  console.log('')
  console.log(D('  ◈  Tip: run ') + A('uneven-ai') + D(' without arguments to enter the natural-language interactive mode.'))
  console.log('')

  process.exit(0)
}

export function section(title: string): void {
  const D = (s: string) => chalk.hex('#6b7a96')(s)
  const A = (s: string) => chalk.hex('#a8c8ff')(s)
  console.log('')
  console.log(D('  ── ') + A(title) + ' ' + D('─'.repeat(Math.max(0, 44 - title.length))))
}
