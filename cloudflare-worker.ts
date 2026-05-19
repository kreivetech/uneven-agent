/**
 * Cloudflare Worker — Uneven AI Global Distribution & Proxy
 * 
 * Intercepts requests on edge to offload Oracle Cloud server completely:
 * 1. GET /api/version -> Returns latest version tag from private GitHub Releases repository.
 * 2. GET /api/download -> Proxies opaque binaries/native modules transparently using GH_PAT.
 * 3. POST /license/verify -> Edge caching layer for license checks to prevent DB connection spikes.
 */

// Ambient interface definitions for local TypeScript compiler (Cloudflare worker environment)
declare global {
  interface KVNamespace {
    get(key: string, type: 'json'): Promise<any>
    put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>
  }
  interface ExecutionContext {
    waitUntil(promise: Promise<any>): void
  }
  interface CacheStorage {
    default: Cache
  }
}

export interface Env {
  // Required secret: GitHub Personal Access Token with read access to private releases repo
  GH_PAT: string
  // Optional KV Namespace for distributed edge caching of license verifications
  LICENSE_KV?: KVNamespace
  // Original Oracle Cloud API upstream URL
  UPSTREAM_API: string
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url)
    const pathname = url.pathname

    // Enable basic CORS for command line tools and web dashboard
    const corsHeaders = {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    }

    if (request.method === 'OPTIONS') {
      return new Response(null, { headers: corsHeaders })
    }

    // ─── 1. GET /api/version ──────────────────────────────────────────────────
    if ((pathname === '/api/version' || pathname === '/version') && request.method === 'GET') {
      try {
        // Use Cloudflare Cache API to cache latest release tag for 5 minutes
        const cache = caches.default
        const cacheKey = new Request('https://api.github.com/repos/kreivesler/uneven-releases/releases/latest', {
          headers: {
            'Authorization': `Bearer ${env.GH_PAT}`,
            'User-Agent': 'Uneven-AI-Distribution-Worker',
            'Accept': 'application/vnd.github.v3+json',
          }
        })

        let ghRes = await cache.match(cacheKey)
        if (!ghRes) {
          ghRes = await fetch(cacheKey)
          if (ghRes.ok) {
            // Clone response to put in cache with custom TTL
            const resToCache = new Response(ghRes.clone().body, ghRes)
            resToCache.headers.set('Cache-Control', 's-maxage=300')
            ctx.waitUntil(cache.put(cacheKey, resToCache))
          }
        }

        if (!ghRes.ok) {
          return Response.json({ version: '1.10.4' }, { headers: corsHeaders })
        }

        const data = await ghRes.json() as { tag_name?: string }
        const version = data.tag_name ? data.tag_name.replace(/^v/, '') : '1.10.4'

        return Response.json({ version }, { 
          headers: { ...corsHeaders, 'Cache-Control': 'public, max-age=300' } 
        })
      } catch (err) {
        return Response.json({ version: '1.10.4' }, { headers: corsHeaders })
      }
    }

    // ─── 2. GET /api/download ─────────────────────────────────────────────────
    if ((pathname === '/api/download' || pathname === '/download') && request.method === 'GET') {
      const target = url.searchParams.get('target') || 'linux-x64'
      const assetType = url.searchParams.get('asset') || 'bin'

      // Map target and assetType to exact asset file names
      let expectedAssetName = ''
      if (assetType === 'bin') {
        if (target === 'win32-x64') expectedAssetName = 'uneven-ai-windows-x64.exe'
        else expectedAssetName = `uneven-ai-${target}`
      } else {
        // Node native runtime module
        expectedAssetName = `uneven-core-${target}.uneven`;
      }

      try {
        // First fetch latest release assets metadata
        const ghMetaRes = await fetch('https://api.github.com/repos/kreivesler/uneven-releases/releases/latest', {
          headers: {
            'Authorization': `Bearer ${env.GH_PAT}`,
            'User-Agent': 'Uneven-AI-Distribution-Worker',
            'Accept': 'application/vnd.github.v3+json',
          }
        })

        if (!ghMetaRes.ok) {
          return new Response(`Release metadata lookup failed: ${ghMetaRes.status}`, { status: ghMetaRes.status, headers: corsHeaders })
        }

        const releaseMeta = await ghMetaRes.json() as { assets?: Array<{ name: string; url: string }> }
        const matchedAsset = releaseMeta.assets?.find(a => a.name === expectedAssetName)

        if (!matchedAsset) {
          return new Response(`Asset ${expectedAssetName} not found in latest release.`, { status: 404, headers: corsHeaders })
        }

        // Fetch binary blob stream from GitHub API (redirects to AWS S3 opaque URL)
        const assetRes = await fetch(matchedAsset.url, {
          headers: {
            'Authorization': `Bearer ${env.GH_PAT}`,
            'User-Agent': 'Uneven-AI-Distribution-Worker',
            'Accept': 'application/octet-stream',
          },
          // Cloudflare Workers follow up to 20 manual/automatic redirects natively
          redirect: 'follow', 
        })

        // Return secure direct response stream to the client
        const headers = new Headers(assetRes.headers)
        Object.entries(corsHeaders).forEach(([k, v]) => headers.set(k, v))
        // Force attachment headers for standalone binary downloads if requested directly from browser
        headers.set('Content-Disposition', `attachment; filename="${expectedAssetName}"`)

        return new Response(assetRes.body, {
          status: assetRes.status,
          headers,
        })
      } catch (err: any) {
        return new Response(`Internal Proxy Download Error: ${err.message}`, { status: 500, headers: corsHeaders })
      }
    }

    // ─── 3. POST /license/verify (Edge Caching Layer) ─────────────────────────
    if (pathname.endsWith('/license/verify') && request.method === 'POST') {
      try {
        // Clone request to read body cleanly
        const reqClone = request.clone()
        const body = await reqClone.json() as { key?: string; machineId?: string }
        const cacheKeyString = `license:${body.key}:${body.machineId}`

        // If KV cache configured, lookup valid entry instantly on edge
        if (env.LICENSE_KV && body.key && body.machineId) {
          const cachedStatus = await env.LICENSE_KV.get(cacheKeyString, 'json')
          if (cachedStatus) {
            return Response.json(cachedStatus, { headers: corsHeaders })
          }
        }

        // Forward request upstream to Oracle Cloud backend
        const upstreamUrl = `${env.UPSTREAM_API ? env.UPSTREAM_API.replace(/\/$/, '') : 'https://api.uneven.dev'}${pathname}`
        const upstreamRes = await fetch(upstreamUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            // Forward real client IP if upstream needs rate limiting or audit
            'CF-Connecting-IP': request.headers.get('CF-Connecting-IP') || '',
          },
          body: JSON.stringify(body),
        })

        if (upstreamRes.ok && env.LICENSE_KV && body.key && body.machineId) {
          const resClone = upstreamRes.clone()
          const resData = await resClone.json() as { valid?: boolean }
          // Cache verified response in KV for 1 hour to suppress database load
          if (resData && typeof resData.valid === 'boolean') {
            ctx.waitUntil(env.LICENSE_KV.put(cacheKeyString, JSON.stringify(resData), { expirationTtl: 3600 }))
          }
        }

        const finalHeaders = new Headers(upstreamRes.headers)
        Object.entries(corsHeaders).forEach(([k, v]) => finalHeaders.set(k, v))
        return new Response(upstreamRes.body, { status: upstreamRes.status, headers: finalHeaders })
      } catch (err) {
        // Let client failover to grace period gracefully if upstream API is completely down
        return new Response('Upstream timeout', { status: 504, headers: corsHeaders })
      }
    }

    // Default fallback: pass through all other requests directly to Upstream API
    const defaultUpstreamUrl = `${env.UPSTREAM_API ? env.UPSTREAM_API.replace(/\/$/, '') : 'https://api.uneven.dev'}${pathname}${url.search}`
    return fetch(new Request(defaultUpstreamUrl, request))
  }
}
