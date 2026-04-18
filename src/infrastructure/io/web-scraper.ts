/**
 * Web scraper for Uneven - Phase 2
 *
 * Fetches web content and converts to clean text/markdown
 */

import { Logger } from './logger/index.js'

export interface WebDocument {
  id: string
  url: string
  content: string
  title: string
  metadata: Record<string, string>
}

/** Max parallel fetch requests to avoid hitting OS fd limits and server rate limits. */
const FETCH_CONCURRENCY = 10

export class WebScraper {
  private logger: Logger
  private userAgent = 'Uneven Bot 1.0 (+https://github.com/uneven-agent/uneven-llm)'
  /** Lazily-initialized undici fetch + Agent singleton — reuses the connection pool. */
  private _undiciCache: { fetchFn: any; agent: any } | null = null

  constructor(logger: Logger) {
    this.logger = logger
  }

  /**
   * Fetch and parse a web page
   */
  async fetchUrl(url: string): Promise<WebDocument> {
    this.logger.debug(`Web: Fetching ${url}`)

    try {
      // Validate URL and scheme — only http/https are fetchable
      const parsed = new URL(url)
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        throw new Error(
          `Unsupported URL scheme "${parsed.protocol}" — only http:// and https:// can be fetched. ` +
          `Database URLs (${parsed.protocol}//) belong in the "db" config section, not "urls".`
        )
      }

      // Fetch content
      const response = await this.fetch(url)

      if (!response.ok) {
        throw new Error(`HTTP ${response.status}: ${response.statusText}`)
      }

      const contentType = response.headers.get('content-type') || ''
      const html = await response.text()

      // Extract title and content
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
      throw new Error(`Web scrape failed for ${url}: ${message}`)
    }
  }

  /**
   * Fetch multiple URLs with bounded concurrency.
   *
   * Requests are processed in chunks of FETCH_CONCURRENCY to prevent hitting
   * OS file-descriptor limits and triggering server-side rate limiting.
   * Individual failures are logged and skipped so a single bad URL does not
   * abort the rest.
   */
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
          this.logger.warning(`Web: Error fetching ${chunk[j]}: ${result.reason}`)
        }
      }
    }

    this.logger.info(`Web: Successfully fetched ${docs.length}/${urls.length} URLs`)
    return docs
  }

  /**
   * Fetch wrapper with retry logic.
   *
   * connectTimeout: TCP handshake deadline
   * bodyTimeout:    time allowed to receive the full response body after headers
   *                 (prevents slow-loris style hangs where the server sends 1 byte/s)
   * headersTimeout: time allowed to receive response headers after the request is sent
   */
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

  /**
   * Lazily imports undici and creates a shared Agent with connection pooling.
   * Subsequent calls reuse the same instance — one pool for the lifetime of
   * this WebScraper, eliminating per-request TCP setup overhead.
   */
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

/**
 * Extract title from HTML
 */
function extractTitle(html: string): string {
  try {
    const match = html.match(/<title[^>]*>([^<]+)<\/title>/i)
    if (match) {
      return match[1].trim().substring(0, 200)
    }

    // Fallback to first h1
    const h1Match = html.match(/<h1[^>]*>([^<]+)<\/h1>/i)
    if (h1Match) {
      return h1Match[1].trim().substring(0, 200)
    }
  } catch {
    // Ignore errors
  }

  return 'Untitled'
}

/**
 * Extract main content from HTML
 */
function extractContent(html: string, contentType: string): string {
  try {
    // Handle JSON
    if (contentType.includes('application/json')) {
      try {
        const json = JSON.parse(html)
        return JSON.stringify(json, null, 2)
      } catch {
        return html
      }
    }

    // Remove scripts and styles
    let text = html
      .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, '')
      .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, '')
      .replace(/<nav[^>]*>[\s\S]*?<\/nav>/gi, '')
      .replace(/<footer[^>]*>[\s\S]*?<\/footer>/gi, '')

    // Extract from main content areas
    const mainMatch = text.match(/<main[^>]*>([\s\S]*?)<\/main>/i)
    if (mainMatch) {
      text = mainMatch[1]
    } else {
      const articleMatch = text.match(/<article[^>]*>([\s\S]*?)<\/article>/i)
      if (articleMatch) {
        text = articleMatch[1]
      }
    }

    // Convert HTML entities and tags to text
    text = text
      // Headings with newlines
      .replace(/<h[1-6][^>]*>([\s\S]*?)<\/h[1-6]>/gi, '\n## $1\n')
      // Paragraphs
      .replace(/<p[^>]*>([\s\S]*?)<\/p>/gi, '\n$1\n')
      // Line breaks
      .replace(/<br\s*\/?>/gi, '\n')
      // Links - keep URL
      .replace(/<a[^>]*href=["']([^"']*?)["'][^>]*>([\s\S]*?)<\/a>/gi, '$2 ($1)')
      // Lists
      .replace(/<li[^>]*>([\s\S]*?)<\/li>/gi, '- $1\n')
      // Remove other HTML tags
      .replace(/<[^>]+>/g, '')
      // Decode HTML entities
      .replace(/&nbsp;/g, ' ')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&amp;/g, '&')
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      // Clean whitespace
      .replace(/\n\n\n+/g, '\n\n')
      .trim()

    return text.substring(0, 50000) // Limit to 50k chars
  } catch {
    return html.substring(0, 10000)
  }
}

/**
 * Convert URL to a stable, collision-resistant document ID using FNV-1a (32-bit).
 *
 * The previous implementation summed charCodes modulo 100_000, producing only
 * ~17-bit effective entropy and frequent collisions for similar URLs. FNV-1a
 * gives a full 32-bit output with much better avalanche behaviour.
 */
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

/** FNV-1a 32-bit hash — fast, low-collision, consistent across runtimes. */
function fnv1a32(str: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i)
    h = (Math.imul(h, 0x01000193) >>> 0)
  }
  return h >>> 0
}
