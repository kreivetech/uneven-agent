/**
 * Uneven CLI Theme
 *
 * All colors derived from uneven.dev design tokens:
 *   --black:        #06080c   background
 *   --crystal:      #e8edf5   primary text
 *   --accent:       #a8c8ff   ice blue (primary accent)
 *   --accent-bright:#d0e8ff   hover/highlight
 *   --rust:         #ff6b35   warnings / destructive
 *   --green:        #00ff8c   success
 */

import chalk from 'chalk'

// ─── Core palette ─────────────────────────────────────────────────────────────

export const t = {
  accent:   (s: string) => chalk.hex('#a8c8ff')(s),
  bright:   (s: string) => chalk.hex('#d0e8ff')(s),
  crystal:  (s: string) => chalk.hex('#e8edf5')(s),
  dim:      (s: string) => chalk.hex('#6b7a96')(s),
  green:    (s: string) => chalk.hex('#00ff8c')(s),
  rust:     (s: string) => chalk.hex('#ff6b35')(s),
  bold:     (s: string) => chalk.bold.hex('#e8edf5')(s),
  accentBold: (s: string) => chalk.bold.hex('#a8c8ff')(s),
}

// ─── Structural elements ──────────────────────────────────────────────────────

const W = 52  // box inner width

function pad(str: string, total: number): string {
  return str + ' '.repeat(Math.max(0, total - str.length))
}

export const box = {
  /** Full-width branded header box */
  header(version: string): void {
    const line1 = `◈  U N E V E N   A I   ${version}`
    const line2 = `autonomous development agent`
    console.log()
    console.log(t.accent(`  ╭${'─'.repeat(W)}╮`))
    console.log(t.accent('  │') + ' '.repeat(W) + t.accent('│'))
    console.log(t.accent('  │  ') + t.bright(pad(line1, W - 4)) + t.accent('  │'))
    console.log(t.accent('  │  ') + t.dim(pad(line2, W - 4))    + t.accent('  │'))
    console.log(t.accent('  │') + ' '.repeat(W) + t.accent('│'))
    console.log(t.accent(`  ╰${'─'.repeat(W)}╯`))
    console.log()
  },

  /** Section divider */
  divider(): void {
    console.log(t.dim(`  ${'─'.repeat(W)}`))
  },

  /** Compact status box for results */
  status(lines: Array<{ icon: string; label: string; value?: string }>): void {
    console.log(t.accent(`  ╭${'─'.repeat(W)}╮`))
    for (const { icon, label, value } of lines) {
      const left = `${icon}  ${label}`
      const right = value ?? ''
      const gap = W - 4 - left.length - right.length
      const row = left + ' '.repeat(Math.max(1, gap)) + right
      console.log(t.accent('  │  ') + pad(row, W - 4) + t.accent('  │'))
    }
    console.log(t.accent(`  ╰${'─'.repeat(W)}╯`))
  },
}

// ─── Section label ─────────────────────────────────────────────────────────────

export function section(title: string): void {
  console.log()
  console.log(t.accentBold(`  ◈  ${title}`))
  console.log()
}

// ─── Shorthand output lines ────────────────────────────────────────────────────

export const ok    = (msg: string) => console.log(t.green('  ✓  ') + t.crystal(msg))
export const fail  = (msg: string) => console.log(t.rust('  ✗  ')  + t.crystal(msg))
export const warn  = (msg: string) => console.log(t.rust('  ⚠  ')  + t.crystal(msg))
export const info  = (msg: string) => console.log(t.accent('  ›  ') + t.dim(msg))
export const hint  = (msg: string) => console.log(t.dim(`     ${msg}`))
export const blank = ()            => console.log()

// ─── Command badge ─────────────────────────────────────────────────────────────

export function cmdLine(cmd: string, desc: string): void {
  const padded = cmd.padEnd(24)
  console.log('     ' + t.accent(padded) + t.dim(desc))
}

// ─── Provider display labels ───────────────────────────────────────────────────

export const PROVIDER_LABELS: Record<string, string> = {
  local:  'Snatchy (Local Agent)',
  ollama: 'Ollama (local server)',
  claude: 'Claude — Anthropic',
  openai: 'GPT — OpenAI',
  gemini: 'Gemini — Google',
}
