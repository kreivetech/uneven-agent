/**
 * Remote Shell command
 *
 * Starts the local HTTP/HTTPS server that accepts natural-language messages
 * from external tools (Discord bots, Slack bots, custom scripts) and executes
 * them through the same pipeline as the interactive shell.
 *
 * Usage:  uneven-ai remote-shell
 * Config: remoteShell: { port, secret?, https?: { cert, key } }
 */

import chalk from 'chalk'
import { loadConfig }              from '../../infrastructure/index.js'
import { startRemoteShellServer }  from '../../application/remote-shell/server.js'

const A = (s: string) => chalk.hex('#a8c8ff')(s)
const D = (s: string) => chalk.hex('#6b7a96')(s)
const G = (s: string) => chalk.hex('#00ff8c')(s)

export async function remoteShellCommand(): Promise<void> {
  try {
    const { findProjectRoot } = await import('../../infrastructure/index.js')
    const root = await findProjectRoot()
    const config = await loadConfig(undefined, root)

    if (!config.remoteShell) {
      console.error(chalk.red('\n  ✗ remoteShell is not configured in uneven.config.ts\n'))
      console.log(D('  Add a remoteShell section to your config:\n'))
      console.log(A('  remoteShell: {'))
      console.log(A("    port:   4242,"))
      console.log(A("    secret: 'your-secret-token',  // optional — send as Authorization: Bearer <secret>"))
      console.log(A('    https: {                      // optional — omit for plain HTTP'))
      console.log(A("      cert: './certs/cert.pem',"))
      console.log(A("      key:  './certs/key.pem',"))
      console.log(A('    },'))
      console.log(A('  }'))
      console.log('')
      process.exit(1)
    }

    const { port, secret, https: tlsConfig } = config.remoteShell
    const protocol = tlsConfig ? 'https' : 'http'

    console.log('')
    console.log(A('  ┌─────────────────────────────────────────────────┐'))
    console.log(A('  │') + chalk.hex('#e8edf5')('  ◈  UNEVEN REMOTE SHELL') + ' '.repeat(26) + A('│'))
    console.log(A('  │') + D('  Listening for messages from external tools      ') + A('│'))
    console.log(A('  └─────────────────────────────────────────────────┘'))
    console.log('')
    console.log(G('  ✓ ') + D(`Server running on ${protocol}://localhost:${port}`))
    console.log('')
    console.log(D('  Endpoints:'))
    console.log(`  ${A('POST /message')}    ${D('{ "text": "index my project" }')}`)
    console.log(`  ${A('GET  /health')}     ${D('→ { "status": "ok", "version": "..." }')}`)
    console.log('')

    if (secret) {
      console.log(D('  Auth required:'))
      console.log(`  ${D('Authorization: Bearer')} ${A('<secret>')}`)
      console.log('')
    }

    console.log(D('  Session history:'))
    console.log(`  ${D('x-session-id:')} ${A('<channel-id>')}    ${D('(optional — keeps context per caller)')}`)
    console.log('')
    console.log(D('  Press Ctrl+C to stop.\n'))

    const server = await startRemoteShellServer(config.remoteShell)

    process.on('SIGINT', async () => {
      console.log(D('\n  Stopping remote shell server…'))
      await server.close()
      console.log(G('  ✓ Server stopped.\n'))
      process.exit(0)
    })

    // Keep the process alive — the HTTP server's event loop does the rest.
    await new Promise(() => {})

  } catch (error) {
    console.error(chalk.red(`\n  ✗ ${error instanceof Error ? error.message : String(error)}\n`))
    process.exit(1)
  }
}
