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

export function pad(str: string, total: number): string {
  const len = [...str].length
  return str + ' '.repeat(Math.max(0, total - len))
}

export function center(str: string, total: number): string {
  const len = [...str].length
  const left = Math.floor((total - len) / 2)
  const right = total - len - left
  return ' '.repeat(Math.max(0, left)) + str + ' '.repeat(Math.max(0, right))
}

export const box = {
  /** Full-width branded header box */
  header(version: string): void {
    const line1 = `◈  𝗨 𝗡 𝗘 𝗩 𝗘 𝗡   𝗔 𝗜   ${version}  ◈`
    const line2 = `autonomous development agent`
    console.log()
    console.log(t.accent(`  ╭${'─'.repeat(W)}╮`))
    console.log(t.accent('  │') + ' '.repeat(W) + t.accent('│'))
    console.log(t.accent('  │  ') + t.bright(center(line1, W - 4)) + t.accent('  │'))
    console.log(t.accent('  │  ') + t.dim(center(line2, W - 4))    + t.accent('  │'))
    console.log(t.accent('  │') + ' '.repeat(W) + t.accent('│'))
    console.log(t.accent(`  ╰${'─'.repeat(W)}╯`))
    console.log()
  },

  /** Generic info box with rounded corners and centered lines */
  info(title: string, lines: string[]): void {
    console.log(t.accent(`  ╭${'─'.repeat(W)}╮`))
    console.log(t.accent('  │') + ' '.repeat(W) + t.accent('│'))
    console.log(t.accent('  │  ') + t.bright(center(title, W - 4)) + t.accent('  │'))
    for (const line of lines) {
      console.log(t.accent('  │  ') + t.dim(center(line, W - 4)) + t.accent('  │'))
    }
    console.log(t.accent('  │') + ' '.repeat(W) + t.accent('│'))
    console.log(t.accent(`  ╰${'─'.repeat(W)}╯`))
  },

  /** Full branded welcome box with Agent and Brain info */
  welcome(version: string, brain: string): void {
    const line1 = `◈  U N E V E N   A I   v${version}`
    const line2 = `Agent: Snatchy (Senior Engineer)`
    const line3 = `Brain: ${brain}`

    console.log(t.accent(`  ╭${'─'.repeat(W)}╮`))
    console.log(t.accent('  │') + ' '.repeat(W) + t.accent('│'))
    console.log(t.accent('  │  ') + t.bright(pad(line1, W - 4)) + t.accent('  │'))
    console.log(t.accent('  │  ') + t.dim(pad(line2, W - 4))    + t.accent('  │'))
    console.log(t.accent('  │  ') + t.dim(pad(line3, W - 4))    + t.accent('  │'))
    console.log(t.accent('  │') + ' '.repeat(W) + t.accent('│'))
    console.log(t.accent(`  ╰${'─'.repeat(W)}╯`))
  },

  /** Section divider */
  divider(): void {
    console.log(t.dim(`  ${'─'.repeat(W)}`))
  },

  /** Compact status box for results */
  status(lines: Array<{ icon: string; label: string; value?: string }>): void {
    console.log(t.accent(`  ╭${'─'.repeat(W)}╮`))
    for (const { icon, label, value } of lines) {
      if (value) {
        const left = `${icon}  ${label}`
        const gap = W - 4 - left.length - value.length
        const row = left + ' '.repeat(Math.max(1, gap)) + value
        console.log(t.accent('  │  ') + pad(row, W - 4) + t.accent('  │'))
      } else {
        const content = `${icon}  ${label}`
        console.log(t.accent('  │  ') + center(content, W - 4) + t.accent('  │'))
      }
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
  claude:   'Claude — Anthropic',
  openai:   'GPT — OpenAI',
  gemini:   'Gemini — Google',
  deepseek: 'DeepSeek',
  mistral:  'Mistral AI',
  groq:     'Groq (LPU)',
}
