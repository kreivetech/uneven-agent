import { Logger } from './logger/index.js'

export interface WebDocument {
  id: string
  url: string
  content: string
  title: string
  metadata: Record<string, string>
}

const FETCH_CONCURRENCY = 10 // avoids OS fd exhaustion and server-side rate limiting

export class WebScraper {
  private logger: Logger
  private userAgent = 'Uneven Bot 1.0 (+https://github.com/uneven-agent/uneven-llm)'
  // Lazily-initialized undici Agent — connection pool is reused for the scraper's lifetime.
  private _undiciCache: { fetchFn: any; agent: any } | null = null

  constructor(logger: Logger) {
    this.logger = logger
  }

  async fetchUrl(url: string): Promise<WebDocument> {
    this.logger.debug(`Web: Fetching ${url}`)

    try {
      const parsed = new URL(url)
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        throw new Error(
          `[UE-06000002] Unsupported URL scheme "${parsed.protocol}" — only http:// and https:// can be fetched. ` +
          `Database URLs (${parsed.protocol}//) belong in the "db" config section, not "urls".`
        )
      }

      const response = await this.fetch(url)

      if (!response.ok) {
        throw new Error(`[UE-06000003] HTTP ${response.status}: ${response.statusText}`)
      }

      const contentType = response.headers.get('content-type') || ''
      const html = await response.text()

      const title = extractTitle(html)
      const content = extractContent(html, contentType)

      const doc: WebDocument = {
        id: urlToId(url),
        url,
        content,
        title,
        metadata: {
          source: 'web',
          url,
          content_type: contentType,
          fetched_at: new Date().toISOString(),
          doc_type: 'web',
        },
      }

      this.logger.debug(`Web: Fetched ${url} (${content.length} chars)`)
      return doc
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      throw new Error(`[UE-06000001] Web scrape failed for ${url}: ${message}`)
    }
  }

  // Bounded concurrency (FETCH_CONCURRENCY) — avoids OS fd exhaustion and rate limits.
  // Individual failures are logged and skipped so a single bad URL does not abort the rest.
  async fetchMultiple(urls: string[]): Promise<WebDocument[]> {
    this.logger.info(`Web: Fetching ${urls.length} URLs`)

    const docs: WebDocument[] = []

    for (let i = 0; i < urls.length; i += FETCH_CONCURRENCY) {
      const chunk = urls.slice(i, i + FETCH_CONCURRENCY)
      const results = await Promise.allSettled(chunk.map(url => this.fetchUrl(url)))
      for (let j = 0; j < results.length; j++) {
        const result = results[j]
        if (result.status === 'fulfilled') {
          docs.push(result.value)
        } else {
          this.logger.warn(`Web: Error fetching ${chunk[j]}: ${result.reason}`)
        }
      }
    }

    this.logger.info(`Web: Successfully fetched ${docs.length}/${urls.length} URLs`)
    return docs
  }

  private async fetch(url: string, retries = 2): Promise<any> {
    try {
      const { fetchFn, agent } = await this.getUndici()

      const response = await fetchFn(url, {
        headers: { 'User-Agent': this.userAgent },
        dispatcher: agent,
      } as any)

      return response
    } catch (error) {
      if (retries > 0) {
        this.logger.debug(`Web: Retry ${url} (${retries} left)`)
        await new Promise(r => setTimeout(r, 1000))
        return this.fetch(url, retries - 1)
      }
      throw error
    }
  }

  // Lazily imports undici and creates a shared Agent.
  // connectTimeout: TCP handshake; headersTimeout: response headers deadline;
  // bodyTimeout: full body after headers — prevents slow-loris style hangs (1 byte/s).
  private async getUndici(): Promise<{ fetchFn: any; agent: any }> {
    if (!this._undiciCache) {
      const { fetch: fetchFn, Agent } = await import('undici')
      this._undiciCache = {
        fetchFn,
        agent: new Agent({
          connectTimeout:  10_000,
          headersTimeout:  15_000,
          bodyTimeout:     30_000,
        }),
      }
    }
    return this._undiciCache
  }
}

function extractTitle(html: string): string {
  try {
    const match = html.match(/<title[^>]*>([^<]+)<\/title>/i)
    if (match) {
      return match[1].trim().substring(0, 200)
    }

    const h1Match = html.match(/<h1[^>]*>([^<]+)<\/h1>/i)
    if (h1Match) {
      return h1Match[1].trim().substring(0, 200)
    }
  } catch {
    // Ignore errors
  }

  return 'Untitled'
}

function extractContent(html: string, contentType: string): string {
  try {
    if (contentType.includes('application/json')) {
      try {
        const json = JSON.parse(html)
        return JSON.stringify(json, null, 2)
      } catch {
        return html
      }
    }

    let text = html
      .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, '')
      .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, '')
      .replace(/<nav[^>]*>[\s\S]*?<\/nav>/gi, '')
      .replace(/<footer[^>]*>[\s\S]*?<\/footer>/gi, '')

    const mainMatch = text.match(/<main[^>]*>([\s\S]*?)<\/main>/i)
    if (mainMatch) {
      text = mainMatch[1]
    } else {
      const articleMatch = text.match(/<article[^>]*>([\s\S]*?)<\/article>/i)
      if (articleMatch) {
        text = articleMatch[1]
      }
    }

    text = text
      .replace(/<h[1-6][^>]*>([\s\S]*?)<\/h[1-6]>/gi, '\n## $1\n')
      .replace(/<p[^>]*>([\s\S]*?)<\/p>/gi, '\n$1\n')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<a[^>]*href=["']([^"']*?)["'][^>]*>([\s\S]*?)<\/a>/gi, '$2 ($1)')
      .replace(/<li[^>]*>([\s\S]*?)<\/li>/gi, '- $1\n')
      .replace(/<[^>]+>/g, '')
      .replace(/&nbsp;/g, ' ')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&amp;/g, '&')
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/\n\n\n+/g, '\n\n')
      .trim()

    return text.substring(0, 50000)
  } catch {
    return html.substring(0, 10000)
  }
}

// FNV-1a 32-bit hash — collision-resistant, consistent across runtimes.
function urlToId(url: string): string {
  try {
    const urlObj = new URL(url)
    const safePath = urlObj.pathname.replace(/[^a-zA-Z0-9]/g, '_')
    const hash = fnv1a32(url)
    return `web_${urlObj.hostname.replace(/\./g, '_')}_${safePath}_${hash}`.substring(0, 100)
  } catch {
    return `web_${url.replace(/[^a-zA-Z0-9]/g, '_')}`.substring(0, 100)
  }
}

function fnv1a32(str: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i)
    h = (Math.imul(h, 0x01000193) >>> 0)
  }
  return h >>> 0
}
