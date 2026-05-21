/**
 * POST /message  { "text": "..." }  → RemoteShellResult
 * GET  /health                      → { status, version }
 *
 * Auth (optional):  Authorization: Bearer <secret>
 * Session context:  x-session-id header (one session per caller, e.g. per Discord channel)
 */

import http              from 'http'
import https             from 'https'
import { spawn }         from 'child_process'
import { readFileSync }  from 'fs'
import { join, dirname } from 'path'
import { fileURLToPath } from 'url'
import { classify, type BrainTurn } from '../../cli/shell/brain-classifier.js'
import { sanitizeEngineError } from '../../infrastructure/utils/llm-error.js'
import { SecurityGuard }       from '../../infrastructure/security/guard.js'
import { Logger }              from '../../infrastructure/io/logger/index.js'
import type { RemoteShellConfig }   from '../../../types/index.js'

const MAX_REQUEST_BODY = 64 * 1024  // 64 KB

const __dirname = dirname(fileURLToPath(import.meta.url))
const pkg       = JSON.parse(readFileSync(join(__dirname, '../../../package.json'), 'utf-8'))

// ─── Session history ──────────────────────────────────────────────────────────
// Each caller session (keyed by x-session-id) gets its own rolling history
// so the brain has conversation context between messages.

const SESSION_TTL_MS = 30 * 60_000  // 30 min idle expiry
const MAX_HISTORY    = 6               // last 6 turns (3 exchanges)

interface Session {
  history:  BrainTurn[]
  lastUsed: number
}

const sessions = new Map<string, Session>()

function getHistory(id: string): BrainTurn[] {
  const now = Date.now()
  for (const [k, v] of sessions) {
    if (now - v.lastUsed > SESSION_TTL_MS) sessions.delete(k)
  }
  if (!sessions.has(id)) sessions.set(id, { history: [], lastUsed: now })
  const s = sessions.get(id)!
  s.lastUsed = now
  return s.history
}

function appendHistory(id: string, role: 'user' | 'assistant', content: string): void {
  const s = sessions.get(id)
  if (!s) return
  s.history.push({ role, content })
  if (s.history.length > MAX_HISTORY) s.history.shift()
}

// ─── Child-process helpers ────────────────────────────────────────────────────

function spawnCapture(args: string[]): Promise<{ output: string; code: number }> {
  return new Promise(resolve => {
    const isBunCompiled = process.argv[1]?.startsWith('/$bunfs/')
    const child  = spawn(process.execPath, isBunCompiled ? args : [process.argv[1]!, ...args], {
      stdio: ['ignore', 'pipe', 'pipe'],
      env:   process.env,
    })
    const chunks: Buffer[] = []
    child.stdout?.on('data', (c: Buffer) => chunks.push(c))
    child.stderr?.on('data', (c: Buffer) => chunks.push(c))
    child.on('close', code  => resolve({ output: Buffer.concat(chunks).toString('utf-8').trim(), code: code ?? 0 }))
    child.on('error', ()    => resolve({ output: '', code: 1 }))
  })
}

function spawnDetached(args: string[]): void {
  const isBunCompiled = process.argv[1]?.startsWith('/$bunfs/')
  const child = spawn(process.execPath, isBunCompiled ? args : [process.argv[1]!, ...args], {
    stdio:    'ignore',
    env:      process.env,
    detached: true,
  })
  child.unref()
}

// ─── Intent execution ─────────────────────────────────────────────────────────

export interface RemoteShellResult {
  action:  string
  message: string
  output:  string
  status:  'ok' | 'error' | 'async'
}

async function executeIntent(text: string, sessionId: string): Promise<RemoteShellResult> {
  const history           = getHistory(sessionId)
  const { intent, message } = await classify(text, history)

  appendHistory(sessionId, 'user', text)
  if (message) appendHistory(sessionId, 'assistant', message)

  switch (intent.action) {

    case 'index': {
      const { output, code } = await spawnCapture(['index'])
      return { action: 'index', message: message || 'Indexing complete.', output, status: code === 0 ? 'ok' : 'error' }
    }

    case 'scan': {
      const { output, code } = await spawnCapture(['scan'])
      return { action: 'scan', message: message || 'Scan complete.', output, status: code === 0 ? 'ok' : 'error' }
    }

    case 'explain': {
      const file = intent.args.file as string | undefined
      if (!file) return { action: 'explain', message: 'Which file should I explain? e.g. "explain src/app.ts"', output: '', status: 'ok' }
      const { output, code } = await spawnCapture(['explain', file])
      return { action: 'explain', message: message || `Explained ${file}.`, output, status: code === 0 ? 'ok' : 'error' }
    }

    case 'review': {
      const args = ['review']
      if (intent.args.commit) args.push('--commit', intent.args.commit as string)
      if (intent.args.from)   args.push('--from',   intent.args.from   as string)
      if (intent.args.staged) args.push('--staged')
      const { output, code } = await spawnCapture(args)
      return { action: 'review', message: message || 'Review complete.', output, status: code === 0 ? 'ok' : 'error' }
    }

    case 'docs': {
      const file = intent.args.file as string | undefined
      if (!file) return { action: 'docs', message: 'Which file should I document? e.g. "docs src/app.ts"', output: '', status: 'ok' }
      const { output, code } = await spawnCapture(['docs', file])
      return { action: 'docs', message: message || `Documentation for ${file} generated.`, output, status: code === 0 ? 'ok' : 'error' }
    }

    case 'ask': {
      const question        = intent.args.question as string
      const { output, code } = await spawnCapture(['ask', question])
      return { action: 'ask', message: message || '', output, status: code === 0 ? 'ok' : 'error' }
    }

    case 'log': {
      const { output, code } = await spawnCapture(['log'])
      return { action: 'log', message: message || 'Activity log:', output, status: code === 0 ? 'ok' : 'error' }
    }

    case 'undo': {
      const { output, code } = await spawnCapture(['undo'])
      return { action: 'undo', message: message || 'Last fix reverted.', output, status: code === 0 ? 'ok' : 'error' }
    }

    case 'watch': {
      spawnDetached(['watch'])
      return { action: 'watch', message: message || 'Terminal watcher started in the background.', output: '', status: 'async' }
    }

    case 'askf': {
      const task = intent.args.task as string
      spawnDetached(['askf', task])
      return { action: 'askf', message: message || `Task started: "${task}". Working on it in the background.`, output: '', status: 'async' }
    }

    case 'help':
      return {
        action:  'help',
        message: 'Available: index · scan · watch · explain <file> · review · docs <file> · ask <question> · askf <task> · log · undo',
        output:  '',
        status:  'ok',
      }

    case 'exit':
      return { action: 'exit', message: 'To stop the server, kill the uneven-ai remote-shell process.', output: '', status: 'ok' }

    default:
      return {
        action:  'unknown',
        message: message || "I didn't understand that. Try asking about your project or say 'help'.",
        output:  '',
        status:  'ok',
      }
  }
}

// ─── HTTP handler ─────────────────────────────────────────────────────────────

function writeJson(res: http.ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body)
  res.writeHead(status, {
    'Content-Type':   'application/json',
    'Content-Length': Buffer.byteLength(payload),
  })
  res.end(payload)
}

async function handle(
  req:    http.IncomingMessage,
  res:    http.ServerResponse,
  config: RemoteShellConfig,
  logger: Logger
): Promise<void> {
  const ip = req.socket.remoteAddress || 'unknown'

  // ─── Brute Force Protection ──────────────────────────────────────────────
  if (SecurityGuard.isIpLocked(ip)) {
    logger.warn(`[SECURITY] Blocked request from locked IP: ${ip} (Brute-force protection)`)
    writeJson(res, 423, { error: 'Locked', code: 'UE-02000004', message: 'Too many auth failures. Locked for 5 min.' })
    return
  }

  // ─── CORS ──────────────────────────────────────────────────────────────────
  const origin = req.headers['origin']
  if (origin && config.cors?.allowedOrigins) {
    if (!config.cors.allowedOrigins.includes(origin)) {
      logger.warn(`[SECURITY] CORS violation: Origin ${origin} not allowed.`)
      writeJson(res, 403, { error: 'Forbidden', code: 'UE-02000006', message: 'CORS policy violation.' })
      return
    }
    res.setHeader('Access-Control-Allow-Origin', origin)
  }

  // ─── Auth ──────────────────────────────────────────────────────────────────
  if (config.secret) {
    const provided = (req.headers['authorization'] ?? '').replace('Bearer ', '')
    if (!SecurityGuard.validateSecret(provided, config.secret)) {
      SecurityGuard.recordAuthFailure(ip)
      logger.warn(`[SECURITY] Authentication failure from IP: ${ip}`)
      writeJson(res, 401, { error: 'Unauthorized' })
      return
    }
  }

  // ─── Health ────────────────────────────────────────────────────────────────
  if (req.method === 'GET' && req.url === '/health') {
    writeJson(res, 200, { status: 'ok', version: pkg.version })
    return
  }

  // ─── Message ───────────────────────────────────────────────────────────────
  if (req.method === 'POST' && req.url === '/message') {
    const sessionId = (req.headers['x-session-id'] as string | undefined) ?? 'default'

    // ─── Rate Limiting ───────────────────────────────────────────────────────
    if (!SecurityGuard.checkRateLimit(sessionId, config.rateLimit)) {
      logger.warn(`[SECURITY] Rate limit exceeded for session: ${sessionId}`)
      writeJson(res, 429, { error: 'Too Many Requests', code: 'UE-02000003' })
      return
    }

    let body = ''
    for await (const chunk of req) {
      body += chunk
      if (body.length > MAX_REQUEST_BODY) {
        writeJson(res, 413, { error: 'Request body too large' })
        req.destroy()
        return
      }
    }

    let text: string
    try {
      const parsed = JSON.parse(body) as Record<string, unknown>
      text = typeof parsed['text'] === 'string' ? parsed['text'].trim() : ''
    } catch {
      writeJson(res, 400, { error: 'Invalid JSON body' })
      return
    }

    if (!text) {
      writeJson(res, 400, { error: 'Field "text" is required and must be a non-empty string' })
      return
    }

    const result = await executeIntent(text, sessionId)
    writeJson(res, 200, result)
    return
  }

  writeJson(res, 404, { error: 'Not found. Use POST /message or GET /health.' })
}

// ─── Server factory ───────────────────────────────────────────────────────────

export interface RemoteShellServer {
  close(): Promise<void>
}

export async function startRemoteShellServer(
  config: RemoteShellConfig,
): Promise<RemoteShellServer> {
  const logger = new Logger()
  
  const handler = (req: http.IncomingMessage, res: http.ServerResponse) => {
    handle(req, res, config, logger).catch(err => {
      writeJson(res, 500, { error: 'Internal error', detail: sanitizeEngineError(err) })
    })
  }

  const server = config.https
    ? https.createServer(
        {
          cert: readFileSync(config.https.cert, 'utf-8'),
          key:  readFileSync(config.https.key,  'utf-8'),
        },
        handler as any,
      )
    : http.createServer(handler)

  await new Promise<void>((resolve, reject) => {
    server.listen(config.port, resolve)
    server.on('error', reject)
  })

  return {
    close: () => new Promise<void>((resolve, reject) =>
      server.close(err => (err ? reject(err) : resolve()))
    ),
  }
}
