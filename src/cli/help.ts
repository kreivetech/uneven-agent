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

  section('Setup')
  console.log(w('init', 'Create the config file and choose your AI brain'))
  console.log(w('info', 'Show system diagnostics and GPU status'))
  console.log(w('update', 'Update executable to the latest stable release'))
  console.log(w('license activate <key>', 'Activate a Pro license key'))
  console.log(w('license status', 'Show which features are active'))

  section('Agent & watching')
  console.log(w('watch [commands...]', 'Run your dev server — Uneven catches and fixes errors'))
  console.log(w('autofix [--off]', 'Proactive file-save fixer (runs independent of terminal)'))
  console.log(w('start', 'Same as watch, plus runs security analysis in parallel'))

  section('Knowledge & questions')
  console.log(w('index [--dry-run]', 'Index your project files, docs and database'))
  console.log(w('chat', 'Interactive multi-turn conversation with Uneven'))
  console.log(w('ask "<question>"', 'Ask anything about the project in plain English'))
  console.log(w('explain <file> [--no-guardian]', 'Explain a source file (optional specific topic)'))
  console.log(w('docs <file> [symbol]', 'Generate API docs — Markdown or JSDoc (--format md|jsdoc)'))
  console.log(w('askf "<task>"', 'Ask Uneven to create or edit files  ' + O('◈ Pro')))

  section('Data analysis  ' + O('◈ Pro'))
  console.log(w('analyze [--db <url>]', 'Natural-language BI: query DB → Excel / HTML Dashboards'))
  console.log(w('  --theme <light|dark>', 'Set visual theme for dashboards (default: dark)'))
  console.log(w('  --package-exe', 'Bundle dashboards as portable Windows executables'))

  section('Security')
  console.log(w('pentest [-m static|active]', 'Scan code for flaws and leaks  ' + T('◈ Team (active mode)')))
  console.log(w('scan [-d <dir>]', 'Detect malicious patterns and compromised npm packages'))

  section('Dev tools')
  console.log(w('test [-f <file>]', 'Run your tests — auto-detects Jest, Vitest, Pytest…'))
  console.log(w('ci', 'Full CI pipeline: typecheck → security → tests  ' + O('◈ Pro')))
  console.log(w('review', 'AI code review over a git diff  ' + O('◈ Pro')))
  console.log(w('diff', 'Review and apply pending fix suggestions'))
  console.log(w('remote-shell', 'Expose a local HTTP/HTTPS endpoint for bots and external tools'))
  console.log(w('undo', 'Undo the last fix Uneven applied'))
  console.log(w('restore -f <file>', 'Restore a file to before Uneven changed it'))
  console.log(w('log', 'Show the activity log'))
  console.log(w('reset', 'Clear memory and start fresh'))

  section('Global options')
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
